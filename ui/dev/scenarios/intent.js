// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectVolume, field, finishSketch, more, okAndWait, pick, settled, sketchOn, viewportBox } from "./helpers.js";

/**
 * Selection Intent kept as rules, as a user sees it make the part elastic: a hole on All Points of
 * Sketch and a draft on the Feature Faces of that hole; a point added to the sketch afterwards gets
 * a hole, and the hole its draft, without either being edited.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function intent(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await expectVolume(page, 200000);

  const box = await viewportBox(page);
  await sketchOn(page, /^face:box:1:zmax/);
  await button(page, "Point").click();
  await clickAt(page, box.cx - 90, box.cy - 60);
  await clickAt(page, box.cx + 90, box.cy + 60);
  await finishSketch(page);

  // The Point Rule All Points of Sketch: one pick on a point takes every free point of the sketch.
  await button(page, "Hole").click();
  const hole = page.getByRole("dialog", { name: "Hole" });
  check((await page.getByLabel("Point Rule").inputValue()) === "sketchPoints", "the Position of a hole does not start with All Points of Sketch");
  await pick(page, /^sketch:2:point:/, 10);
  await hole.getByText("Specify Point (2)").waitFor();
  await hole.getByText("2 holes", { exact: true }).waitFor();
  await field(page, "Diameter", "10");
  await page.waitForTimeout(400);
  await shot("hole-on-all-points");
  await okAndWait(page, "Simple Hole (3)");
  const plate = 200000;
  const bore = Math.PI * 25 * 20;
  await expectVolume(page, plate - 2 * bore, 0.05);

  // Draft on the Feature Faces of the hole, from the top face.
  await button(page, "Draft").click();
  const draft = page.getByRole("dialog", { name: "Draft" });
  await pick(page, /^face:box:1:zmax/);
  await draft.getByText("Select Stationary Face (1)").waitFor();
  check((await page.getByLabel("Face Rule").inputValue()) === "tangentFaces", "Draft does not start with the Face Rule Tangent Faces");
  await page.getByLabel("Face Rule").selectOption("featureFaces");
  await pick(page, /^face:hole:3:/, 8);
  await draft.getByText(/^Feature Faces \(2\) of Simple Hole \(3\)/).waitFor();
  await field(page, "Angle 1", "5");
  await page.waitForTimeout(400);
  await shot("draft-on-feature-faces");
  await okAndWait(page, "Draft (4)");
  // Each bore becomes a cone narrowing downwards from the top face, its radius 20 tan 5 smaller at the bottom.
  const bottom = 5 - 20 * Math.tan((5 * Math.PI) / 180);
  const cone = (Math.PI / 3) * 20 * (25 + 5 * bottom + bottom * bottom);
  await expectVolume(page, plate - 2 * cone, 0.05);

  // A third point in the sketch: the hole and its draft follow, neither edited.
  await row("Sketch (2)").dblclick();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  await button(page, "Point").click();
  await clickAt(page, box.cx + 90, box.cy - 60);
  await finishSketch(page);
  await expectVolume(page, plate - 3 * cone, 0.05);
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed after the sketch changed");
  await shot("three-drafted-holes");

  // Reopened, the hole and the draft show their rules with what the engine resolved them to.
  await row("Simple Hole (3)").dblclick();
  await hole.getByText("3 holes", { exact: true }).waitFor();
  await hole.getByText(/^All Points of Sketch \(3\) of Sketch \(2\)/).waitFor();
  await page.keyboard.press("Escape");
  await row("Draft (4)").dblclick();
  await draft.getByText(/^Feature Faces \(3\) of Simple Hole \(3\)/).waitFor();
  await shot("draft-reopened");
  await page.keyboard.press("Escape");
  await settled(page);
}
