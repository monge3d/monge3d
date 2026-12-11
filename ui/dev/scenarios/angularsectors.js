// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, frames, settled, sketchOn, typeDimension, viewportBox } from "./helpers.js";

/**
 * Angular Dimension between two lines that meet outside both: while it is placed, the sector under
 * the cursor is the one measured, the angle or its supplement, with the value and the arc following;
 * the click keeps that sector, the solved sketch stays as drawn, and a value typed afterwards turns
 * the lines about the same sector.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function angularsectors(page, shot) {
  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  /** A position in pixels from the centre of the graphics window, y upwards. */
  const screen = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, ...screen(x, y));
  const leave = async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  };

  // The lines cross at C, at 60 degrees, beyond the start of each.
  const C = [60, -80];
  const ray = (/** @type {number} */ degrees, /** @type {number} */ r) => /** @type {[number, number]} */ ([C[0] + r * Math.cos((degrees * Math.PI) / 180), C[1] + r * Math.sin((degrees * Math.PI) / 180)]);
  await button(page, "Line").click();
  await click(...ray(0, 40));
  await click(...ray(0, 240));
  await leave();
  await button(page, "Line").click();
  await click(...ray(60, 40));
  await click(...ray(60, 200));
  await leave();

  const placing = page.getByRole("button", { name: /^Dimension / });
  const valueOf = async () => Number((await placing.first().getAttribute("aria-label"))?.replace(/^Dimension /, ""));
  const pick = async () => {
    await button(page, "Angular Dimension").click();
    await click(...ray(0, 140));
    await click(...ray(60, 120));
  };

  /** Whether something other than the background is drawn within 3 pixels of each position. */
  const inked = async (/** @type {[number, number][]} */ points) => {
    const png = await page.screenshot();
    return page.evaluate(
      async ({ data, points, far }) => {
        const image = new window.Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = [image.width, image.height];
        const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
        context.drawImage(image, 0, 0);
        const scale = image.width / window.innerWidth;
        const at = (/** @type {number} */ x, /** @type {number} */ y) => context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data;
        const background = at(far[0], far[1]);
        return points.map(([x, y]) => {
          for (let dx = -3; dx <= 3; dx++) {
            for (let dy = -3; dy <= 3; dy++) {
              const pixel = at(x + dx, y + dy);
              if ([0, 1, 2].some((k) => Math.abs(pixel[k] - background[k]) > 40)) return true;
            }
          }
          return false;
        });
      },
      { data: png.toString("base64"), points, far: screen(260, 150) },
    );
  };

  /** The directions in degrees (y upwards) at which something is drawn on a circle about the crossing, one per run of ink. */
  const ring = async (/** @type {number} */ radius) => {
    const png = await page.screenshot();
    return page.evaluate(
      async ({ data, centre, radius, far }) => {
        const image = new window.Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = [image.width, image.height];
        const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
        context.drawImage(image, 0, 0);
        const scale = image.width / window.innerWidth;
        const at = (/** @type {number} */ x, /** @type {number} */ y) => context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data;
        const background = at(far[0], far[1]);
        /** @type {number[][]} */
        const runs = [];
        let previous = -100;
        for (let degrees = -90; degrees < 270; degrees += 0.5) {
          const pixel = at(centre[0] + radius * Math.cos((degrees * Math.PI) / 180), centre[1] - radius * Math.sin((degrees * Math.PI) / 180));
          if (![0, 1, 2].some((k) => Math.abs(pixel[k] - background[k]) > 40)) continue;
          if (degrees - previous > 3) runs.push([]);
          runs[runs.length - 1].push(degrees);
          previous = degrees;
        }
        return runs.map((run) => run.reduce((a, b) => a + b, 0) / run.length);
      },
      { data: png.toString("base64"), centre: screen(...C), radius, far: screen(260, 150) },
    );
  };
  /** The angle between the two lines, from where each crosses two circles about the crossing. */
  const drawnAngle = async () => {
    const [near, away] = [await ring(130), await ring(190)];
    const direction = (/** @type {number[]} */ points, /** @type {number} */ low, /** @type {number} */ high) => {
      const [a, b] = [points, away].map((angles) => angles.find((angle) => angle > low && angle < high));
      return a === undefined || b === undefined ? NaN : { a, b };
    };
    const line = (/** @type {number} */ low, /** @type {number} */ high) => {
      const found = direction(near, low, high);
      if (typeof found === "number") return NaN;
      const p = (/** @type {number} */ r, /** @type {number} */ d) => [r * Math.cos((d * Math.PI) / 180), r * Math.sin((d * Math.PI) / 180)];
      const [p1, p2] = [p(130, found.a), p(190, found.b)];
      return (Math.atan2(p2[1] - p1[1], p2[0] - p1[0]) * 180) / Math.PI;
    };
    return line(60, 100) - line(-30, 30);
  };

  // The value follows the sector under the cursor, around the whole crossing.
  await pick();
  /** @type {number[]} */
  const previewed = [];
  for (const degrees of [15, 75, 195, 255]) {
    await page.mouse.move(...screen(...ray(degrees, 100)));
    await frames(page);
    previewed.push(await valueOf());
  }
  const [angle, supplement] = previewed;
  check(Math.abs(angle - 60) < 1.5, `the sector between the lines should measure about 60 degrees, not ${angle}`);
  check(Math.abs(angle + supplement - 180) < 0.01, `the sector beside it should measure the supplement, not ${supplement}`);
  check(previewed[2] === angle && previewed[3] === supplement, `opposite sectors should measure the same angle, not ${previewed.join(", ")}`);
  await page.mouse.move(...screen(...ray(75, 100)));
  await frames(page);
  await shot("supplement-preview");

  // Placed in the sector of the angle, the arc runs between the two lines on that side only.
  await page.mouse.move(...screen(...ray(15, 100)));
  await frames(page);
  await shot("angle-preview");
  await click(...ray(15, 100));
  await page.keyboard.press("Escape");
  await settled(page);
  check(Math.abs((await valueOf()) - angle) < 0.01, "the angle placed should keep the value of its sector");
  let [onArc, offArc, onLine] = await inked([screen(...ray(45, 100)), screen(...ray(150, 100)), screen(...ray(60, 180))]);
  check(onArc && !offArc, "the arc of the angle should be drawn in its sector and nowhere else");
  check(onLine, "the second line should not move when the angle is placed");
  await shot("angle-placed");

  // Placed in the sector beside it, the dimension measures the supplement and keeps it once solved.
  await page.keyboard.press("Control+z");
  await settled(page);
  check((await placing.count()) === 0, "undo should remove the angle");
  await pick();
  await click(...ray(75, 100));
  await page.keyboard.press("Escape");
  await settled(page);
  check(Math.abs((await valueOf()) - supplement) < 0.01, `the angle placed beside it should measure the supplement, not ${await valueOf()}`);
  [onArc, offArc, onLine] = await inked([screen(...ray(150, 100)), screen(...ray(30, 100)), screen(...ray(60, 180))]);
  check(onArc && !offArc, "the arc of the supplement should be drawn in its sector and nowhere else");
  check(onLine, "the second line should not move when the supplement is placed");
  await shot("supplement-placed");

  // A value typed afterwards keeps the sector: the supplement becomes 100, so the lines meet at 80.
  await leave();
  await settled(page);
  await placing.first().dblclick();
  await typeDimension(page, "100");
  await page.keyboard.press("Escape");
  await settled(page);
  check(Math.abs((await valueOf()) - 100) < 0.01, `the supplement should now read 100, not ${await valueOf()}`);
  const drawn = await drawnAngle();
  check(Math.abs(drawn - 80) < 6, `the lines should now meet at about 80 degrees, not ${drawn}`);
  await shot("supplement-edited");
}
