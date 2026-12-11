// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, field, finishSketch, frames, more, okAndWait, orient, settled, viewportBox } from "./helpers.js";

/**
 * The Specify Point step of Create Sketch snaps as any step of points: on the top face of a block,
 * the Snap Point bar shows once the origin is to be specified, and not before; the origin snapped
 * to the middle of a top edge is where the sketch is placed.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchoriginsnap(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const create = page.getByRole("dialog", { name: "Create Sketch" });
  const bar = page.getByRole("toolbar", { name: "Snap Point" });
  await navigator.getByText("The part is empty").waitFor();

  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await orient(page, "Top");
  await button(page, "Fit").click();
  await settled(page);

  const box = await viewportBox(page);
  await button(page, "Sketch").click();
  await create.waitFor();
  await clickAt(page, box.cx + 10, box.cy + 10);
  await create.getByText("Select Planar Face or Plane (1)").waitFor();
  check((await bar.count()) === 0, "the Snap Point bar shows while the plane is selected");

  await create.getByLabel("Origin Method").selectOption("point");
  await bar.waitFor();

  await bar.getByRole("button", { name: "Clear Snap Point" }).click();
  await bar.getByRole("button", { name: "Mid Point", exact: true }).click();

  const glyph = page.getByRole("status", { name: "Snap: Mid Point" });
  let snapped = false;
  for (let ring = 0; ring < 30 && !snapped; ring++) {
    for (let i = -ring; i <= ring && !snapped; i++) {
      for (let j = -ring; j <= ring && !snapped; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
        const at = { x: box.cx + i * 14, y: box.cy + j * 14 };
        await page.mouse.move(at.x, at.y);
        await frames(page);
        if ((await glyph.count()) === 0) continue;
        await shot("origin-snap-glyph");
        const mark = await glyph.boundingBox();
        await page.keyboard.down("Alt");
        await clickAt(page, mark.x + mark.width / 2, mark.y + mark.height / 2);
        await page.keyboard.up("Alt");
        await create.getByText("Specify Point (0)").waitFor();
        check((await bar.count()) === 1, "an Alt-click on an edge took the edge whole as the origin");
        await clickAt(page, at.x, at.y);
        snapped = true;
      }
    }
  }
  check(snapped, "no Mid Point snap glyph near the centre of the view");
  await create.getByText("Specify Point (1)").waitFor();
  await bar.waitFor({ state: "detached" });
  check((await glyph.count()) === 0, "the snap glyph stays after the origin is taken");
  await page.waitForTimeout(400);
  await shot("origin-snapped");

  await button(page, "OK").click();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  await button(page, "Circle").click();
  await clickAt(page, box.cx - 60, box.cy + 40);
  await clickAt(page, box.cx - 30, box.cy + 40);
  await page.keyboard.press("Escape");
  await finishSketch(page);
  await navigator.getByText("Sketch (2)", { exact: true }).click();
  await page.keyboard.press("Control+i");
  const information = page.getByLabel("Information text");
  await information.getByText(/Origin: /).first().waitFor();
  const text = await information.innerText();
  check(/Origin: (40, (0|60)|0, 30|80, 30), 20\b/.test(text), `the sketch origin is not at the middle of a top edge: ${text.match(/Origin: [^\n]*/)?.[0]}`);
  await shot("sketch-origin");
  await page.keyboard.press("Escape");
}
