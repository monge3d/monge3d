// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, field, frames, okAndWait, orient, probe, screenOf, settled } from "./helpers.js";

/**
 * In Create Sketch on an empty part, each plane of DCS (0) is designated from its outline: the two
 * outer sides and the outer corner, on the line and three pixels off it on either side, and from its
 * inside. Seen from the front, the edge-on XY plane shares its line with the X axis and the outline
 * of XZ, and is taken from the Pick List there. A datum plane seen edge-on is designated along its line.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function dcsplaneoutline(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  const dialog = page.getByRole("dialog", { name: "Create Sketch" });
  for (let attempt = 0; attempt < 5 && !(await dialog.isVisible()); attempt++) {
    await page.getByRole("button", { name: "Sketch", exact: true }).click();
    await dialog.waitFor({ timeout: 3000 }).catch(() => undefined);
  }
  await dialog.waitFor();
  await settled(page);

  /** The corners of a plane of DCS (0) on screen: it is 52 pixels on an axis, its planes half that on a side. */
  const corners = async (/** @type {number} */ plane) => {
    const far = 1;
    const o = await screenOf(page, [0, 0, 0]);
    const ends = await Promise.all([[far, 0, 0], [0, far, 0], [0, 0, far]].map((at) => screenOf(page, at)));
    const along = ends.map((end) => [(end.x - o.x) / far, (end.y - o.y) / far]);
    const perUnit = Math.sqrt(along.reduce((sum, [x]) => sum + x * x, 0));
    const side = 26 / perUnit;
    const [u, v] = [[0, 1], [0, 2], [1, 2]][plane];
    const at = (/** @type {number} */ a, /** @type {number} */ b) => {
      const point = [0, 0, 0];
      point[u] += a;
      point[v] += b;
      return point;
    };
    return Promise.all([at(0, 0), at(side, 0), at(side, side), at(0, side)].map((point) => screenOf(page, point)));
  };
  const hoverAt = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await page.mouse.move(x, y);
    await frames(page);
    return (await probe(page)) ?? "";
  };
  const names = ["XY", "XZ", "YZ"];
  const failures = [];

  /** The outer sides run from the corner on one axis to the far corner, and from there to the corner on the other. */
  const outline = async (/** @type {number} */ plane, /** @type {string} */ view, strict = true) => {
    const [o, a, b, c] = await corners(plane);
    const expected = `datum:${names[plane]}`;
    // Seen obliquely, the three squares overlap on screen: off the line, another plane's outline may be nearer.
    const wrong = (/** @type {string} */ hovered, exact = false) => (strict || exact ? hovered !== expected : !/^datum:/.test(hovered));
    const results = [];
    for (const [from, to, label] of [[a, b, "side 1"], [b, c, "side 2"]]) {
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const length = Math.hypot(dx, dy);
      if (length < 4) continue;
      const normal = [-dy / length, dx / length];
      for (const t of [0.3, 0.5, 0.7]) {
        for (const off of [0, 3, -3]) {
          const hovered = await hoverAt(from.x + dx * t + normal[0] * off, from.y + dy * t + normal[1] * off);
          results.push(`${label} t${t} ${off}px: ${hovered}`);
          if (wrong(hovered)) failures.push(`${view} ${names[plane]} ${label} t${t} ${off}px: ${hovered}`);
        }
      }
    }
    for (const [dx, dy] of [[0, 0], [2, 2], [-2, -2], [2, -2], [-2, 2]]) {
      const hovered = await hoverAt(b.x + dx, b.y + dy);
      results.push(`corner ${dx},${dy}: ${hovered}`);
      if (wrong(hovered, dx === 0)) failures.push(`${view} ${names[plane]} corner ${dx},${dy}: ${hovered}`);
    }
    const area = Math.abs((a.x - o.x) * (c.y - o.y) - (a.y - o.y) * (c.x - o.x));
    if (area > 100 && strict) {
      const hovered = await hoverAt((o.x + a.x + b.x + c.x) / 4, (o.y + a.y + b.y + c.y) / 4);
      results.push(`inside: ${hovered}`);
      if (hovered !== expected) failures.push(`${view} ${names[plane]} inside: ${hovered}`);
    }
    console.log(`DCSOUTLINE ${view} ${names[plane]}: ${results.join(" | ")}`);
  };

  for (const plane of [0, 1, 2]) await outline(plane, "trimetric", false);
  const [, , xzCorner] = await corners(1);
  await page.mouse.move(xzCorner.x + 2, xzCorner.y + 2);
  await frames(page);
  await shot("outline-xz-corner");
  check(failures.length === 0, `near the outline of a plane of DCS (0), a plane should be designated:\n${failures.join("\n")}`);

  // Each plane facing the view: its outer sides and corner, on the line and 3 pixels off it, and its inside.
  for (const [view, plane] of /** @type {[string, number][]} */ ([["Top", 0], ["Right", 2], ["Front", 1]])) {
    await orient(page, view);
    await settled(page);
    await outline(plane, view);
    const [, , corner] = await corners(plane);
    await page.mouse.move(corner.x - 3, corner.y + 3);
    await frames(page);
    await shot(`outline-${names[plane].toLowerCase()}-${view.toLowerCase()}`);
  }
  check(failures.length === 0, `the outline of a plane of DCS (0) facing the view should designate it:\n${failures.join("\n")}`);

  // From the front, XY and YZ stand edge-on along the X and Z axes, where the outline of XZ lies too:
  // the Pick List offers XY there.
  const origin = await screenOf(page, [0, 0, 0]);
  const [, onX] = await corners(0);
  const along = { x: origin.x + (onX.x - origin.x) * 0.6, y: origin.y + (onX.y - origin.y) * 0.6 + 2 };
  const shared = await hoverAt(along.x, along.y);
  check(/^datum:(XY|XZ)$/.test(shared), `the edge-on XY plane, along the X axis, should designate a plane: ${shared}`);
  await page.waitForTimeout(1300);
  await clickAt(page, along.x, along.y);
  const list = page.getByRole("dialog", { name: "Pick List" });
  await list.waitFor({ timeout: 3000 });
  const rows = (await list.getByRole("button").allInnerTexts()).map((text) => text.replace(/^\d+\s*/, "").trim());
  check(rows.includes("XY Plane of DCS (0)") && rows.includes("XZ Plane of DCS (0)"), `the Pick List should offer the edge-on XY plane and XZ: ${rows.join(" | ")}`);
  await shot("edge-on-pick-list");
  await list.getByRole("button", { name: /XY Plane of DCS \(0\)/ }).click();
  await dialog.getByText("Select Planar Face or Plane (1)").waitFor();
  await shot("edge-on-xy-taken");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await dialog.waitFor({ state: "detached" });

  // A datum plane seen edge-on is a line, designated within a few pixels of it.
  await button(page, "Datum Plane").click();
  await page.getByRole("dialog").getByLabel("Type", { exact: true }).selectOption("byCoefficients");
  await field(page, "d", "30");
  await okAndWait(page, "Datum Plane (1)");
  await button(page, "Fit").click();
  await settled(page);
  const line = await screenOf(page, [0, 0, 30]);
  for (const off of [0, 3, -3]) {
    const hovered = await hoverAt(line.x + 12, line.y + off);
    check(/^datum:feature:\d+$/.test(hovered), `Datum Plane (1) seen edge-on should be designated ${off} pixels off its line: ${hovered}`);
  }
  await shot("edge-on-datum-plane");
}
