// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, dialogAside, expectStatus, field, frames, hoverUntil, more, okAndWait, pick, screenOf, settled, tab } from "./helpers.js";

/**
 * WCS Dynamics by its handles: a ball dragged turns the WCS about ZC on the angle snap, a snapped
 * vertex becomes its origin, an arrow clicked then a face aligns that axis to the face normal, an
 * arrow double-clicked reverses it, a ball clicked says its angle, a handle taken with turns typed acts
 * on the axes drawn, and Set WCS to Absolute brings it back.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function wcsdynamics(page, shot) {
  const dynamics = page.getByRole("dialog", { name: "WCS Dynamics" });
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "30");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");

  await tab(page, "Tools");
  // The ZC ball, dragged round the origin on screen, stops on whole steps of the angle snap.
  await button(page, "WCS Dynamics").click();
  await dynamics.waitFor();
  await dialogAside(page, "WCS Dynamics");
  await dynamics.getByLabel("Angle Snap").fill("30");
  await frames(page);
  const ball = await hoverUntil(page, /^handle:16$/, 6);
  const centre = await screenOf(page, [0, 0, 0]);
  const radius = Math.hypot(ball.x - centre.x, ball.y - centre.y);
  const start = Math.atan2(ball.y - centre.y, ball.x - centre.x);
  await page.mouse.down();
  let angle = "0";
  for (let degrees = 4; degrees <= 80 && angle !== "30"; degrees += 4) {
    // Counter-clockwise about ZC is counter-clockwise on screen, with ZC toward the viewer.
    const at = start - (degrees * Math.PI) / 180;
    await page.mouse.move(centre.x + radius * Math.cos(at), centre.y + radius * Math.sin(at), { steps: 2 });
    await frames(page);
    angle = await dynamics.getByLabel("Angle ZC").inputValue();
  }
  await shot("ball-dragged");
  await page.mouse.up();
  await frames(page);
  check(angle === "30", `dragging the ZC ball gave ${angle} degrees, not 30`);
  await button(page, "OK").click();
  await expectStatus(page, "WCS origin (0, 0, 0 mm), XC (0.866, 0.5, 0), ZC (0, 0, 1)");
  await shot("turned-30");

  // Specify Origin: the vertex clicked becomes the origin, the axes kept.
  await button(page, "WCS Dynamics").click();
  await dynamics.getByRole("button", { name: "Specify Origin" }).click();
  const corner = await screenOf(page, [40, 0, 20]);
  await page.mouse.move(corner.x, corner.y);
  await frames(page);
  await page.mouse.down();
  await page.mouse.up();
  await frames(page);
  await shot("origin-on-vertex");
  await button(page, "OK").click();
  await expectStatus(page, "WCS origin (40, 0, 20 mm), XC (0.866, 0.5, 0), ZC (0, 0, 1)");

  // An arrow clicked, then a face: XC takes the normal of the right face by the least turn.
  await button(page, "WCS Dynamics").click();
  const arrow = await hoverUntil(page, /^handle:11$/, 6);
  await page.mouse.down();
  await page.mouse.up();
  await dynamics.getByText("Select Object for XC").waitFor();
  await pick(page, /^face:box:1:xmax/);
  await frames(page);
  await shot("xc-aligned");
  await button(page, "OK").click();
  await expectStatus(page, "WCS origin (40, 0, 20 mm), XC (1, 0, 0), ZC (0, 0, 1)");

  // An arrow double-clicked reverses its axis.
  await button(page, "WCS Dynamics").click();
  const zc = await hoverUntil(page, /^handle:13$/, 6);
  await page.mouse.dblclick(zc.x, zc.y);
  await frames(page);
  await shot("zc-reversed");
  await button(page, "OK").click();
  await expectStatus(page, "WCS origin (40, 0, 20 mm), XC (-1, 0, 0), ZC (0, 0, -1)");
  check(arrow.x !== zc.x || arrow.y !== zc.y, "the XC and ZC arrows were found at the same place");

  await button(page, "Set WCS to Absolute").click();
  await expectStatus(page, "WCS origin (0, 0, 0 mm), XC (1, 0, 0), ZC (0, 0, 1)");

  // A ball clicked without a drag says its angle in a box; a turn typed, then a double-click on the drawn ZC arrow, reverses that axis.
  await button(page, "WCS Dynamics").click();
  await hoverUntil(page, /^handle:15$/, 6);
  await page.mouse.down();
  await page.mouse.up();
  await frames(page);
  check(await page.getByText("Angle YC 0 °", { exact: true }).isVisible(), "a clicked ball did not show its angle box");
  await shot("ball-clicked");
  await dynamics.getByLabel("Angle XC").fill("90");
  await frames(page);
  const drawn = await hoverUntil(page, /^handle:13$/, 6);
  await page.mouse.dblclick(drawn.x, drawn.y);
  await frames(page);
  await button(page, "OK").click();
  await expectStatus(page, "WCS origin (0, 0, 0 mm), XC (-1, 0, 0), ZC (0, 1, 0)");

  await button(page, "Set WCS to Absolute").click();
  await expectStatus(page, "WCS origin (0, 0, 0 mm), XC (1, 0, 0), ZC (0, 0, 1)");
  await shot("absolute");
}
