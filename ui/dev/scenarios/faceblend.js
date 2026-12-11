// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { check, expectVolume, field, more, okAndWait, pick, settled } from "./helpers.js";

/**
 * Face Blend between the top and a side of a block: the ball is found inside the block without Reverse Direction, the corner
 * between the faces is taken off as an edge blend of the same radius would; reopened untrimmed, the block is
 * whole again and the blend is a sheet of its own. Trimmed again with a conic section of rho 0.3, then a curvature
 * continuous one of depth 0.5, each takes off the corner its section leaves.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
/**
 * What a section between two faces at a right angle cuts off their corner, the contacts `boundary` from it,
 * from its poles across and their weights.
 *
 * @param {number} boundary
 * @param {[number, number][]} inner
 * @param {number[]} weights
 */
function cornerCut(boundary, inner, weights) {
  /** @type {[number, number][]} */
  const poles = [[boundary, 0], ...inner, [0, boundary]];
  const degree = poles.length - 1;
  const binomial = (/** @type {number} */ k) => { let c = 1; for (let j = 0; j < k; j++) c = (c * (degree - j)) / (j + 1); return c; };
  let area = 0;
  let last = poles[0];
  for (let step = 1; step <= 4000; step++) {
    const u = step / 4000;
    let x = 0, y = 0, w = 0;
    poles.forEach(([px, py], j) => {
      const basis = binomial(j) * u ** j * (1 - u) ** (degree - j) * weights[j];
      x += basis * px; y += basis * py; w += basis;
    });
    area += (last[0] * (y / w) - (x / w) * last[1]) / 2;
    last = [x / w, y / w];
  }
  return Math.abs(area);
}

export default async function faceblend(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");

  await more(page, "Face Blend");
  await pick(page, /^face:box:1:zmax/, 8);
  await dialog.getByText("Select Face (1)").waitFor();
  await dialog.getByRole("button", { name: /^Select Face/ }).nth(1).click();
  await pick(page, /^face:box:1:xmax/, 8);
  await dialog.getByText("Select Face (1)").nth(1).waitFor();
  await field(page, "Radius", "10");
  await page.waitForTimeout(1500);
  await shot("face-blend-dialog");
  await okAndWait(page, "Face Blend (2)");
  await expectVolume(page, 200000 - (1 - Math.PI / 4) * 100 * 100, 0.05);
  await shot("face-blend-trimmed");

  // Untrimmed: the block keeps its corner, the blend is a separate sheet.
  await row("Face Blend (2)").dblclick();
  await dialog.getByText("Trim Input Faces to Blend Faces and Sew", { exact: true }).click();
  await okAndWait(page, "Face Blend (2)");
  await expectVolume(page, 200000, 0.05);
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "the untrimmed face blend failed");
  await shot("face-blend-untrimmed");

  // A conic section, the block trimmed again.
  await row("Face Blend (2)").dblclick();
  await dialog.getByText("Trim Input Faces to Blend Faces and Sew", { exact: true }).click();
  await dialog.getByLabel("Shape").selectOption("conic");
  await field(page, "Boundary Radius", "10");
  await field(page, "Rho", "0.3");
  await page.waitForTimeout(1500);
  await shot("face-blend-conic-dialog");
  await okAndWait(page, "Face Blend (2)");
  await expectVolume(page, 200000 - 100 * cornerCut(10, [[0, 0]], [1, 0.3 / 0.7, 1]), 0.05);
  await shot("face-blend-conic");

  // Curvature continuous: between planes the middle pole is the corner.
  await row("Face Blend (2)").dblclick();
  await dialog.getByLabel("Shape").selectOption("curvature");
  await field(page, "Depth", "0.5");
  await okAndWait(page, "Face Blend (2)");
  await expectVolume(page, 200000 - 100 * cornerCut(10, [[5, 0], [0, 0], [0, 5]], [1, 1, 1, 1, 1]), 0.05);
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "the curvature continuous face blend failed");
  await shot("face-blend-curvature");
}
