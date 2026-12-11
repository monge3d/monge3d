// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { check, field, frames, more, okAndWait, probe, settled, viewportBox } from "./helpers.js";

/**
 * The middle button pressed on a face sets the rotation point where the sight line meets that face,
 * off the centre of the top face of a block, and the view turns about it: the point stays under the
 * cursor through the drag, and the same face is still there afterwards. Over the background a quick
 * drag sets no point.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function orbitpivot(page, shot) {
  const viewport = page.locator('[data-testid="viewport"]');
  const marker = page.getByTestId("rotation-point");
  const pivot = async () => {
    const raw = await viewport.getAttribute("data-rotation-pivot");
    return raw ? JSON.parse(raw) : null;
  };

  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "120");
  await field(page, "Width (YC)", "80");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await page.keyboard.press("Control+f");
  await settled(page);
  const { cx, cy, x: left, y: top } = await viewportBox(page);

  // A point of the top face away from its centre, found by pressing where it should be.
  let press = null;
  let face = null;
  for (const [dx, dy] of [[70, -40], [50, -60], [90, -20], [-60, -50], [30, -30], [100, -50]]) {
    const at = { x: cx + dx, y: cy + dy };
    await page.mouse.move(at.x, at.y);
    await frames(page);
    const hovered = await probe(page);
    if (!hovered?.startsWith("face:")) continue;
    await page.mouse.down({ button: "middle" });
    const found = await pivot();
    if (found && Math.abs(found.at[2] - 20) < 1e-3 && Math.abs(found.at[0] - 60) > 10) {
      [press, face] = [at, hovered];
      break;
    }
    await page.mouse.up({ button: "middle" });
  }
  check(press !== null, "pressing the middle button on the top face of the block should set the rotation point on it");
  const start = await pivot();
  const [px, py] = [press.x - left, press.y - top];
  check(Math.hypot(start.screen[0] - px, start.screen[1] - py) < 1.5, `the rotation point should lie on the sight line under the cursor, it is drawn at ${start.screen} for a press at ${px},${py}`);
  check(start.at[0] > 0 && start.at[0] < 120 && start.at[1] > 0 && start.at[1] < 80, `the rotation point should be on the top face, it is at ${start.at}`);
  await marker.waitFor({ state: "visible" });
  await shot("pressed");

  await page.mouse.move(press.x + 140, press.y + 70, { steps: 8 });
  await frames(page);
  const turned = await pivot();
  check(turned.at.every((value, k) => Math.abs(value - start.at[k]) < 1e-9), "the rotation point should not move in the model during the drag");
  check(Math.hypot(turned.screen[0] - px, turned.screen[1] - py) < 1.5, `the rotation point should stay where it was pressed on screen, it moved to ${turned.screen} from ${px},${py}`);
  await shot("turned-about-the-point");
  await page.mouse.up({ button: "middle" });
  await frames(page);
  check((await pivot()) === null, "releasing the button should end the rotation point");
  check(!(await marker.isVisible()), "the marker should go with the button");

  await page.mouse.move(press.x, press.y);
  await frames(page);
  check((await probe(page)) === face, `the face pressed should still be under the cursor after the rotation, found ${await probe(page)}`);
  await shot("same-face-under-the-cursor");

  // The background: a quick drag turns about the view centre, with no point set.
  const box = await viewportBox(page);
  const corner = { x: box.x + box.width * 0.3, y: box.y + box.height * 0.25 };
  await page.mouse.move(corner.x, corner.y);
  await frames(page);
  if ((await probe(page)) === null || !(await probe(page)).startsWith("face:")) {
    await page.mouse.down({ button: "middle" });
    check((await pivot()) === null, "a press over the background should set no rotation point at once");
    await page.mouse.move(corner.x + 60, corner.y + 20, { steps: 4 });
    check((await pivot()) === null, "a quick drag over the background should set no rotation point");
    await page.mouse.up({ button: "middle" });
  }
}
