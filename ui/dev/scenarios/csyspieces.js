// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, expectStatus, field, frames, hoverUntil, more, okAndWait, probe, screenOf, settled, typePoint } from "./helpers.js";

/**
 * The pieces of a datum coordinate system: DCS (0) and a created DCS drawn alike at their smaller
 * size, a plane of the created one designated alone under the cursor and named after its system,
 * QuickPick naming each axis and plane, a plane coloured by Edit Object Display, and DCS (0)
 * deleted from the Part Navigator and brought back by Undo.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function csysPieces(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "30");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await button(page, "DCS").first().click();
  await dialog.getByLabel("Type", { exact: true }).selectOption("originXPointYPoint");
  await typePoint(page, "Specify Origin", [80, 0, 0]);
  await typePoint(page, "Specify X-Axis Point", [90, 0, 0]);
  await typePoint(page, "Specify Y Point", [80, 10, 0]);
  await okAndWait(page, "DCS (2)");
  await button(page, "Fit").click();
  await settled(page);
  const places = JSON.parse((await page.locator('[data-testid="viewport"]').getAttribute("data-datum-places")) ?? "{}");
  check((places.systems ?? []).length === 2, `DCS (0) and DCS (2) should both be drawn as coordinate systems: ${JSON.stringify(places)}`);
  await shot("sizes");

  // Inside the XZ plane of DCS (0), which lies on the front face of the block, the face is what the cursor designates.
  // The plane's border wins anywhere in the pick window, so the cursor keeps clear of it, and of the WCS's Y axis.
  const o = await screenOf(page, [0, 0, 0]);
  let underPlane = null;
  for (const [x, z] of [[1, 1], [2, 1], [1, 2]]) {
    const toward = await screenOf(page, [x, 0, z]);
    const length = Math.hypot(toward.x - o.x, toward.y - o.y) || 1;
    for (const away of [10, 12, 8, 14]) {
      await page.mouse.move(o.x + ((toward.x - o.x) * away) / length, o.y + ((toward.y - o.y) * away) / length);
      await frames(page);
      underPlane = await probe(page);
      if (/^face:/.test(underPlane ?? "")) break;
    }
    if (/^face:/.test(underPlane ?? "")) break;
  }
  check(/^face:/.test(underPlane ?? ""), `a face under a plane of DCS (0) should be designated, not ${underPlane}`);

  // The plane under the cursor is designated by itself, with no Type Filter.
  const plane = await hoverUntil(page, /^datum:feature:2:XY$/, 6);
  await expectStatus(page, "XY Plane of DCS (2)");
  await shot("hover-plane");

  // QuickPick at the origin of DCS (2): every piece listed by its name.
  const origin = await screenOf(page, [80, 0, 0]);
  await page.mouse.move(origin.x, origin.y);
  await frames(page);
  await page.mouse.move(origin.x + 0.5, origin.y);
  await page.waitForTimeout(1300);
  await expectCue(page, "Several objects are here");
  await clickAt(page, origin.x + 0.5, origin.y);
  const list = page.getByRole("dialog", { name: "Pick List" });
  await list.waitFor({ timeout: 3000 });
  const rows = (await list.getByRole("button").allInnerTexts()).map((text) => text.replace(/^\d+\s*/, "").trim());
  check(rows.some((row) => /^(XY|XZ|YZ) Plane of DCS \(2\)$/.test(row)), `the Pick List should name the planes of DCS (2): ${rows.join(" | ")}`);
  check(rows.some((row) => /^[XYZ] Axis of DCS \(2\)$/.test(row)), `the Pick List should name the axes of DCS (2): ${rows.join(" | ")}`);
  await shot("quickpick-names");
  await page.keyboard.press("Escape");
  await frames(page);

  // Edit Object Display on the plane alone.
  await page.mouse.move(plane.x, plane.y);
  await hoverUntil(page, /^datum:feature:2:XY$/, 6).then((at) => clickAt(page, at.x, at.y));
  await page.keyboard.press("Control+j");
  const display = page.getByRole("dialog", { name: "Edit Object Display" });
  await display.waitFor();
  await display.getByText("XY Plane of DCS (2)").first().waitFor();
  await display.getByLabel("Color Hex").fill("#ff0000");
  await display.getByLabel("Color Hex").press("Enter");
  await settled(page);
  await display.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.keyboard.press("Escape");
  await settled(page);
  await shot("plane-red");

  // DCS (0) is deleted as any datum with nothing depending on it, and Undo brings it back.
  const zero = navigator.getByText("DCS (0)", { exact: true });
  await zero.click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Delete/ }).click();
  await zero.waitFor({ state: "detached" });
  await settled(page);
  await expectStatus(page, "1 feature deleted");
  await shot("dcs0-deleted");
  await page.keyboard.press("Control+z");
  await zero.waitFor();
  await settled(page);
}
