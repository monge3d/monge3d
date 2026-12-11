// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, dialogAside, expectCue, expectVolume, field, more, okAndWait, orient, pick, settled } from "./helpers.js";

/**
 * What a conic of `rho` between contacts `boundary` from a right-angled corner leaves of the corner triangle.
 *
 * @param {number} boundary
 * @param {number} rho
 */
function conicCut(boundary, rho) {
  const w = rho / (1 - rho);
  /** @type {[number, number][]} */
  const points = [[0, 0]];
  for (let k = 0; k <= 2000; k++) {
    const t = k / 2000;
    const a = (1 - t) * (1 - t);
    const b = 2 * t * (1 - t) * w;
    const c = t * t;
    points.push([(a * boundary) / (a + b + c), (c * boundary) / (a + b + c)]);
  }
  let area = 0;
  for (let k = 0; k < points.length; k++) {
    const [x0, y0] = /** @type {[number, number]} */ (points[k]);
    const [x1, y1] = /** @type {[number, number]} */ (points[(k + 1) % points.length]);
    area += (x0 * y1 - x1 * y0) / 2;
  }
  return Math.abs(area);
}

/**
 * Edge Blend with a conic cross-section on the top edge of a block, and a Draft of type Edge
 * hinged on a bottom edge.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function blendoptions(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");

  await button(page, "Edge Blend").click();
  await expectCue(page, "Select edges for new set");
  // What the engine cannot build is not offered.
  check((await dialog.getByLabel("Continuity").count()) === 0, "the edge blend offers a continuity");
  check((await dialog.getByText(/Corner Setback|Stop Short of Corner/).count()) === 0, "the edge blend offers setbacks");
  await pick(page, /^edge:edge\(box:1:xmax\|box:1:zmax\)/, 8);
  await dialog.getByText("Select Edge (1)").waitFor();
  await dialog.getByLabel("Shape").selectOption("conic");
  await field(page, "Boundary Radius", "10");
  await field(page, "Rho", "0.6");
  await page.waitForTimeout(1500);
  await shot("edge-blend-conic");
  await okAndWait(page, "Edge Blend (2)");
  const blended = 200000 - conicCut(10, 0.6) * 100;
  await expectVolume(page, blended, 0.05);
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "the conic edge blend failed");

  await button(page, "Draft").click();
  const draft = page.getByRole("dialog", { name: "Draft" });
  check((await draft.getByLabel("Type", { exact: true }).locator("option").count()) === 2, "the draft offers types it cannot build");
  await draft.getByLabel("Type", { exact: true }).selectOption("edges");
  await expectCue(page, "Select stationary edges");
  await dialogAside(page, "Draft");
  // The edge lies behind the block in the trimetric view.
  await orient(page, "Bottom");
  await pick(page, /^edge:edge\(box:1:xmin\|box:1:zmin\)/, 8);
  await draft.getByText("Select Edge (1)").waitFor();
  await orient(page, "Trimetric");
  await field(page, "Angle 1", "5");
  await page.waitForTimeout(1500);
  await shot("draft-from-edges");
  await okAndWait(page, "Draft (3)");
  await expectVolume(page, blended - 0.5 * 20 * 20 * Math.tan((5 * Math.PI) / 180) * 100, 0.05);
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "the draft from edges failed");
  await shot("draft-from-edges-result");
}
