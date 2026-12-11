// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectVolume, field, finishSketch, frames, more, okAndWait, orient, pick, settled, sketchOn, typeDimension, typePoint, viewportBox, volume } from "./helpers.js";

/**
 * Clicks, outwards from the centre of the view, the first place that snaps to the middle of an
 * edge, away from `apart` and from the line it makes with the centre; returns where.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 * @param {{ x: number, y: number } | null} apart
 */
async function snapMid(page, shot, apart) {
  const box = await viewportBox(page);
  const glyph = page.getByRole("status", { name: "Snap: Mid Point" });
  for (let ring = 0; ring < 30; ring++) {
    for (let i = -ring; i <= ring; i++) {
      for (let j = -ring; j <= ring; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
        const at = { x: box.cx + i * 14, y: box.cy + j * 14 };
        // Neither near it nor in line with it and the centre of the face, where the third point goes.
        if (apart && (Math.hypot(at.x - apart.x, at.y - apart.y) < 60 || Math.abs((at.x - apart.x) * (box.cy - apart.y) - (at.y - apart.y) * (box.cx - apart.x)) < 4000)) continue;
        await page.mouse.move(at.x, at.y);
        await frames(page);
        if ((await glyph.count()) === 0) continue;
        // At once, before a dwell over the top and bottom edges seen as one opens QuickPick.
        await clickAt(page, at.x, at.y);
        if (!apart) await shot("hole-snap-mid");
        return at;
      }
    }
  }
  throw new Error("no Mid Point snap glyph near the centre of the view");
}

/**
 * A step that takes points snaps as the Point command does and builds a point in place: the
 * positions of a Hole on a block, one snapped to the middle of a top edge from the Snap Point bar,
 * one built in the Point dialog of the step at the middle of the top face, kept in the hole and
 * listed again when it is edited. A Datum Plane through three points then takes two corners of the
 * top face and a third point built in the Point dialog, and the plane is created. Last, a disc
 * drawn on the top face is extruded along a Two Points vector whose two points are built in the
 * Point dialog, and adds the volume of the cylinder along that direction.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function pointsnapsteps(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const hole = page.getByRole("dialog", { name: "Hole" });
  const pointDialog = page.getByRole("dialog", { name: "Point" });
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

  await button(page, "Hole").click();
  await hole.waitFor();
  await bar.waitFor();
  await hole.getByLabel("Hole Direction").selectOption("vector");
  await hole.getByLabel("Specify Vector Type").selectOption("-zc");
  await hole.getByRole("button", { name: /^Specify Point/ }).first().click();
  await bar.waitFor();
  await bar.getByRole("button", { name: "Clear Snap Point" }).click();
  await bar.getByRole("button", { name: "Mid Point", exact: true }).click();

  const first = await snapMid(page, shot, null);
  await hole.getByText("Specify Point (1)").waitFor();

  // The second position, built in the Point dialog of the step: the middle of the top face.
  await hole.getByRole("button", { name: "Specify Point: Point Dialog" }).click();
  await pointDialog.waitFor();
  await pointDialog.getByLabel("Specify Point Type").selectOption("onFace");
  await pick(page, /^face:/);
  await shot("point-dialog");
  await pointDialog.getByRole("button", { name: "OK" }).click();
  await pointDialog.waitFor({ state: "detached" });
  await hole.getByText("Specify Point (2)").waitFor();
  await hole.getByText("Point (embedded)").waitFor();
  await shot("hole-two-positions");

  // A cancelled Point dialog leaves the positions as they were.
  await hole.getByRole("button", { name: "Specify Point: Point Dialog" }).click();
  await pointDialog.waitFor();
  await pointDialog.getByRole("button", { name: "Cancel" }).click();
  await pointDialog.waitFor({ state: "detached" });
  await hole.waitFor();
  await hole.getByText("Specify Point (2)").waitFor();

  await okAndWait(page, "Simple Hole (2)");
  // Half a hole of diameter 8 at the middle of a top edge, a whole one at the middle of the face, both through 20.
  await expectVolume(page, 80 * 60 * 20 - Math.PI * 16 * 20 * 1.5, 0.5);
  await shot("holes");

  await navigator.getByText("Simple Hole (2)", { exact: true }).dblclick();
  await hole.waitFor();
  await hole.getByText("Point (embedded)").waitFor();
  check((await hole.getByText("Specify Point (2)").count()) === 1, "the edited hole does not hold its two positions");
  await hole.getByRole("button", { name: "Edit Point (embedded) 2" }).click();
  await pointDialog.waitFor();
  check((await pointDialog.getByLabel("Specify Point Type").inputValue()) === "onFace", "the embedded point does not reopen as a Point on Face");
  await shot("embedded-edit");
  await pointDialog.getByRole("button", { name: "Cancel" }).click();
  await page.keyboard.press("Escape");

  await hole.waitFor({ state: "detached" });
  const plane = page.getByRole("dialog", { name: "Datum Plane" });
  await button(page, "Datum Plane").click();
  await plane.waitFor();
  await plane.getByLabel("Type", { exact: true }).selectOption("threePoints");
  await bar.waitFor();
  const second = await snapMid(page, shot, first);
  await plane.getByText("Specify Point (1)").waitFor();
  await snapMid(page, shot, second);
  await plane.getByText("Specify Point (2)").waitFor();
  await plane.getByRole("button", { name: "Specify Point: Point Dialog" }).click();
  await pointDialog.waitFor();
  await pointDialog.getByLabel("Specify Point Type").selectOption("onFace");
  await pick(page, /^face:/);
  await pointDialog.getByRole("button", { name: "OK" }).click();
  await pointDialog.waitFor({ state: "detached" });
  await plane.getByText("Specify Point (3)").waitFor();
  await plane.getByText("Point (embedded)").waitFor();
  await page.waitForTimeout(600);
  await shot("plane-three-points");
  await okAndWait(page, "Datum Plane (3)");
  await shot("plane-created");

  // A Two Points vector takes the same Point dialog for each of its two points.
  const top = await sketchOn(page, /^face:/);
  void top;
  const face = await viewportBox(page);
  await button(page, "Circle").click();
  await clickAt(page, face.cx, face.cy);
  await page.mouse.move(face.cx + 30, face.cy + 10);
  await frames(page);
  await clickAt(page, face.cx + 50, face.cy);
  await button(page, "Quick Dimension").click();
  await clickAt(page, face.cx + 50, face.cy);
  await clickAt(page, face.cx + 110, face.cy - 70);
  await typeDimension(page, "20");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await finishSketch(page);
  const before = await volume(page);
  await navigator.getByText(/^Sketch \(\d+\)$/).last().click();
  const extrude = page.getByRole("dialog", { name: "Extrude" });
  await button(page, "Extrude").click();
  await extrude.waitFor();
  await extrude.getByLabel("End Distance").fill("25");
  await extrude.getByLabel("Boolean").selectOption("unite");
  await extrude.getByLabel("Specify Vector Type").selectOption("twoPoints");
  for (const [at, count] of [[[0, 0, 0], 1], [[0, 0, 10], 2]]) {
    await extrude.getByRole("button", { name: "Specify Vector: Point Dialog" }).click();
    await pointDialog.waitFor();
    await typePoint(page, "Specify Point", at);
    await pointDialog.getByRole("button", { name: "OK" }).click();
    await pointDialog.waitFor({ state: "detached" });
    await extrude.getByText(`Specify Vector (${count})`).waitFor();
  }
  await extrude.getByText("Point (embedded)").first().waitFor();
  await page.waitForTimeout(600);
  await shot("extrude-two-embedded-points");
  await button(page, "OK").click();
  await expectVolume(page, before + Math.PI * 100 * 25, 1);
  await shot("extruded-along-embedded-points");
}
