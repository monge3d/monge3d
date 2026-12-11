// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectVolume, field, hoverUntil, more, frames, okAndWait, pick, probe, settled, viewportBox } from "./helpers.js";

/**
 * A blend on Tangent Edges kept as a rule: it takes the whole tangent chain round a rounded top,
 * Shift+click takes the whole rule out again, and once the corners are suppressed the same blend
 * follows, on the one edge left of its chain.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function intentblend(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");

  // The three vertical edges in sight rounded, picked one by one with Single Curve; the fourth stays sharp.
  await button(page, "Edge Blend").click();
  await page.getByLabel("Curve Rule").selectOption("single");
  for (const [a, b] of [["xmin", "ymin"], ["xmax", "ymin"], ["xmax", "ymax"]]) await pick(page, new RegExp(`^edge:edge\\(box:1:(${a}\\|box:1:${b}|${b}\\|box:1:${a})\\)`), 8);
  await dialog.getByText("Select Edge (3)").waitFor();
  // A click in the background empties the step; the edges are then picked again.
  const box = await viewportBox(page);
  await page.mouse.move(box.x + box.width - 40, box.y + box.height - 40);
  await frames(page);
  check(!(await probe(page)), "the bottom right corner of the graphics window is not empty");
  await clickAt(page, box.x + box.width - 40, box.y + box.height - 40);
  await dialog.getByText("Select Edge (0)").waitFor();
  for (const [a, b] of [["xmin", "ymin"], ["xmax", "ymin"], ["xmax", "ymax"]]) await pick(page, new RegExp(`^edge:edge\\(box:1:(${a}\\|box:1:${b}|${b}\\|box:1:${a})\\)`), 8);
  await dialog.getByText("Select Edge (3)").waitFor();
  await field(page, "Radius 1", "10");
  await okAndWait(page, "Edge Blend (2)");
  await expectVolume(page, 200000 - 3 * (1 - Math.PI / 4) * 100 * 20, 0.05);

  // Tangent Curves on one top edge: the rule takes the four straight edges and the three arcs, up to the sharp corner.
  await button(page, "Edge Blend").click();
  // The rule chosen last time in Edge Blend is kept: Tangent Curves is chosen again.
  check((await page.getByLabel("Curve Rule").inputValue()) === "single", "Edge Blend did not keep the Curve Rule chosen last");
  await page.getByLabel("Curve Rule").selectOption("tangent");
  const seed = await hoverUntil(page, /^edge:edge\(box:1:(ymin\|box:1:zmax|zmax\|box:1:ymin)\)/, 8);
  await shot("tangent-edges-preselected");
  await clickAt(page, seed.x, seed.y);
  await dialog.getByText("Select Edge (7)").waitFor();
  await dialog.getByText("Tangent Edges (7)", { exact: true }).waitFor();
  // Shift+click on another edge of the chain takes the whole rule out.
  await page.keyboard.down("Shift");
  await pick(page, /^edge:edge\(box:1:(xmax\|box:1:zmax|zmax\|box:1:xmax)\)/, 8);
  await page.keyboard.up("Shift");
  await dialog.getByText("Select Edge (0)").waitFor();
  await clickAt(page, seed.x, seed.y);
  await dialog.getByText("Select Edge (7)").waitFor();
  await field(page, "Radius 1", "3");
  await okAndWait(page, "Edge Blend (3)");

  // Reopened, the line counts what the engine resolved the rule to.
  await row("Edge Blend (3)").dblclick();
  await dialog.getByText("Tangent Edges (7)", { exact: true }).waitFor();
  await page.keyboard.press("Escape");

  // Without the rounded corners the chain is one edge: the blend follows, it does not fail.
  await row("Edge Blend (2)").click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: /^Suppress/ }).click();
  await expectVolume(page, 200000 - (1 - Math.PI / 4) * 9 * 100, 0.05);
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "the blend on Tangent Edges failed once the corners were suppressed");
  await row("Edge Blend (3)").dblclick();
  await dialog.getByText("Tangent Edges (1)", { exact: true }).waitFor();
  await shot("blend-follows");
  await page.keyboard.press("Escape");
  await settled(page);
}
