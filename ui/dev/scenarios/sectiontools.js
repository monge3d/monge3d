// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, frames, hoverUntil, clickAt, more, okAndWait, settled, tab, typePoint } from "./helpers.js";

/**
 * Edit Section as View Section dialog: the plane set by a face, its origin on the centre of a
 * hole, the cap and the section curves in chosen colours, Two Parallel Planes and Box, and two
 * sections saved with the part, listed in the Sections node and clipped one after the other.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sectiontools(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const viewport = page.locator('[data-testid="viewport"]');
  const dialog = page.getByRole("dialog");
  const section = async () => (await viewport.getAttribute("data-clip-section")) ?? "";
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // A block 80 x 60 x 40 drilled through by a hole of 24 at its middle.
  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await more(page, "Cylinder");
  await field(page, "Diameter", "24");
  await field(page, "Height", "40");
  await typePoint(page, "Specify Point", ["40", "30", null], dialog);
  await dialog.getByLabel("Boolean", { exact: true }).selectOption("subtract");
  await okAndWait(page, "Cylinder (2)");
  await tab(page, "View");
  await button(page, "Trimetric").click();
  await page.keyboard.press("Control+f");
  await settled(page);

  // Edit Section: across the middle of ZC, capped in the body colour, its curves drawn.
  await button(page, "Edit Section").click();
  await dialog.getByText("Section Curve Settings").waitFor();
  await frames(page);
  check((await section()) === "one:0,0,1:40,30,20", `the section should start across the middle of ZC, it is ${await section()}`);
  check(Number(await viewport.getAttribute("data-section-curves")) > 0, "the section curves should be drawn");
  await shot("section-start");

  // Specify Plane by the front face: the plane takes its normal and lies on it; the offset moves it into the part.
  await dialog.getByRole("button", { name: "Specify Plane" }).click();
  const front = await hoverUntil(page, /^face:box:1:ymin$/, 12);
  await clickAt(page, front.x, front.y);
  check((await section()).startsWith("one:0,-1,0:"), `the front face should give the normal -YC, the section is ${await section()}`);
  await dialog.getByLabel("Section offset").fill("-30");
  await frames(page);
  check(/^one:0,-1,0:[-\d.]+,30,[-\d.]+$/.test(await section()), `the plane should be 30 into the part, it is ${await section()}`);
  await shot("section-plane-by-face");

  // Specify Origin on the centre of the hole: the section passes through its axis.
  await dialog.getByRole("button", { name: "Specify Origin" }).click();
  check((await dialog.getByRole("button", { name: "Specify Origin" }).getAttribute("aria-pressed")) === "true", "Specify Origin should wait for a point");
  const bar = page.getByRole("toolbar", { name: "Snap Point" });
  await bar.waitFor();
  await button(page, "Top").click();
  await settled(page);
  await shot("section-origin-snap-bar");
  await bar.getByRole("button", { name: "Clear Snap Point" }).click();
  await bar.getByRole("button", { name: "Arc Center" }).click();
  const rim = await hoverUntil(page, /^edge:.*cylinder/, 6);
  await clickAt(page, rim.x, rim.y);
  check(/^one:0,-1,0:40,30,(0|40)$/.test(await section()), `the origin should be the centre of the hole, the section is ${await section()}`);
  check((await bar.count()) === 0, "the Snap Point bar should go once the origin is set");
  await button(page, "Trimetric").click();
  await settled(page);
  await shot("section-origin-on-hole-centre");
  await dialog.getByRole("button", { name: "Specify Origin" }).click();
  await bar.waitFor();
  await page.keyboard.press("Escape");
  check((await bar.count()) === 0, "Escape should end the point selection");
  check((await dialog.getByRole("button", { name: "Specify Origin" }).getAttribute("aria-pressed")) !== "true", "Escape should leave Specify Origin");

  // With snapping off the click takes the model point under the cursor.
  await dialog.getByRole("button", { name: "Specify Origin" }).click();
  await bar.getByRole("button", { name: "Enable Snap Point" }).click();
  const top = await hoverUntil(page, /^face:/, 12);
  await clickAt(page, top.x, top.y);
  check(/^one:0,-1,0:[-\d.]+,[-\d.]+,[-\d.]+$/.test(await section()) && (await bar.count()) === 0, `with snapping off the origin should be the point under the cursor, the section is ${await section()}`);
  await shot("section-origin-snap-off");

  // The cap and the section curves in chosen colours, the curves wider.
  await dialog.getByLabel("Cap Color Option").selectOption("specify");
  await dialog.getByLabel("Cap Color", { exact: true }).fill("#2f6fd0");
  await dialog.getByLabel("Curve Color Option").selectOption("specify");
  await dialog.getByLabel("Curve Color", { exact: true }).fill("#e01010");
  await dialog.getByLabel("Curve width").selectOption("4");
  await frames(page);
  await shot("section-colours");
  await dialog.getByLabel("Section name").fill("Through hole");
  await dialog.getByRole("button", { name: "Save Section" }).click();
  await navigator.getByText("Through hole").waitFor();
  const throughHole = await section();

  // Two Parallel Planes: a slab at the model's extents, then thinner; Box: the slab within a box.
  await dialog.getByLabel("Section type").selectOption("two");
  await frames(page);
  check((await section()).startsWith("two:0,-1,0:"), `the section should be two planes, it is ${await section()}`);
  await dialog.getByLabel("Section thickness").fill("20");
  await dialog.getByLabel("Section offset").fill("-10");
  await frames(page);
  await shot("section-two-planes");
  await dialog.getByLabel("Section type").selectOption("box");
  await dialog.getByLabel("Box width").fill("50");
  await dialog.getByLabel("Box height").fill("24");
  await frames(page);
  check((await section()).startsWith("box:"), `the section should be a box, it is ${await section()}`);
  await shot("section-box");
  await dialog.getByLabel("Section name").fill("Box view");
  await dialog.getByRole("button", { name: "Save Section" }).click();
  await navigator.getByText("Box view").waitFor();
  await dialog.getByRole("button", { name: "OK", exact: true }).click();

  // The Sections node: the first section clipped again, then unclipped and the box clipped.
  await navigator.getByLabel("Clip Through hole").check();
  await frames(page);
  check((await section()) === throughHole, `Through hole should be clipped as saved, it is ${await section()}`);
  await shot("section-saved-reapplied");

  // Picking keeps to what the section keeps: through the cut the hole wall is under the pointer, the front face cut away nowhere.
  const wall = await hoverUntil(page, /^face:.*cylinder/, 12);
  await clickAt(page, wall.x, wall.y);
  check(/cylinder/.test((await viewport.getAttribute("data-hover")) ?? ""), "a click through the cut should take the hole wall seen there");
  let cutAwayPicked = true;
  try {
    await hoverUntil(page, /^face:box:1:ymin$/, 40);
  } catch {
    cutAwayPicked = false;
  }
  check(!cutAwayPicked, "the front face cut away by the section should not be picked");
  await page.keyboard.press("Escape");
  await navigator.getByLabel("Clip Box view").check();
  await frames(page);
  check((await section()).startsWith("box:"), `Box view should be clipped, it is ${await section()}`);
  await button(page, "Clip Section").click();
  await frames(page);
  check((await section()) === "", "Clip Section should show the part whole");
  await shot("section-unclipped");
}
