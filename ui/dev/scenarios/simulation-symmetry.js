// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, orient, pick, settled, tab } from "./helpers.js";

/**
 * A quarter of a symmetric bar: a block of 100 x 20 x 20 in steel, its top back edge chamfered, held
 * by Symmetric constraints on its three planes at the origin. A force on the far end follows the
 * edge where the chamfer meets that end, picked in the Specify Vector step, and Edit from its
 * shortcut menu shows that edge again. Solved, the bar shows its Von Mises contour.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function simulationSymmetry(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "20");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await button(page, "Fit").click();
  await settled(page);
  await button(page, "Chamfer").click();
  await pick(page, /^edge:edge\(box:1:ymax\|box:1:zmax\)/, 8);
  await field(page, "Distance", "10");
  await okAndWait(page, "Chamfer (2)");

  await tab(page, "Tools");
  await button(page, "Assign Materials").click();
  const assign = page.getByRole("dialog", { name: "Assign Materials" });
  await assign.getByRole("table", { name: "Materials" }).getByText("Steel S235JR").waitFor();
  await page.getByLabel("Part Navigator").getByText("Block (1)").click();
  await assign.getByText("Select Body (1)").waitFor();
  await assign.getByRole("row", { name: /Steel S235JR/ }).click();
  await assign.getByRole("button", { name: /OK/ }).click();
  await assign.waitFor({ state: "detached" });

  await tab(page, "Application");
  await button(page, "Simulation").click();
  const navigator = page.getByLabel("Simulation Navigator", { exact: true });
  await navigator.getByRole("button", { name: "New Study" }).click();
  const study = page.getByRole("dialog", { name: "New Study" });
  await study.getByRole("button", { name: "OK" }).click();
  await study.waitFor({ state: "detached" });
  await navigator.getByRole("button", { name: "Mesh (missing)" }).click();
  const mesh = page.getByRole("dialog", { name: "3D Tetrahedral Mesh" });
  await mesh.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("button", { name: "Mesh (done)" }).waitFor({ timeout: 300000 });

  // The three planes of symmetry, each seen face on.
  for (const [view, face, n] of /** @type {const} */ ([
    ["Left", "xmin", 1],
    ["Front", "ymin", 2],
    ["Bottom", "zmin", 3],
  ])) {
    await orient(page, view);
    await settled(page);
    await button(page, "Symmetric").click();
    const symmetric = page.getByRole("dialog", { name: "Symmetric Constraint" });
    await symmetric.waitFor();
    await pick(page, new RegExp(`^face:box:1:${face}`));
    await symmetric.getByText("Select Face (1)").waitFor();
    if (n === 1) await shot("symmetric-dialog");
    await symmetric.getByRole("button", { name: "OK" }).click();
    await navigator.getByRole("tree").getByText(`Symmetric(${n})`, { exact: true }).waitFor();
  }

  // The force follows the edge between the chamfer and the far end.
  await orient(page, "Right");
  await settled(page);
  await button(page, "Force").click();
  const force = page.getByRole("dialog", { name: "Force" });
  await force.waitFor();
  await field(page, "Force (N)", "1000");
  await pick(page, /^face:box:1:xmax/);
  await force.getByText("Select Face (1)").waitFor();
  await force.getByLabel("Specify Vector Type").selectOption("inferred");
  await force.getByText("Specify Vector", { exact: true }).click();
  await pick(page, /^edge:edge\((box:1:xmax\|chamfer|chamfer[^|]*\|box:1:xmax)/, 8);
  await settled(page);
  await shot("force-along-edge-dialog");
  await force.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("tree").getByText("Force(1)", { exact: true }).waitFor();
  await orient(page, "Trimetric");
  await settled(page);
  await shot("symmetric-and-force-along-edge");

  await navigator.getByRole("tree").getByText("Force(1)", { exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await force.waitFor();
  check((await force.getByLabel("Specify Vector Type").inputValue()) === "inferred", "the force reopens on the edge it follows, not on an axis");
  await force.getByRole("button", { name: "Cancel", exact: true }).click();
  await force.waitFor({ state: "detached" });

  await tab(page, "Home");
  await button(page, "Solve").click();
  const legend = page.getByRole("figure", { name: "Results legend" });
  await legend.waitFor({ timeout: 300000 });
  check((await legend.innerText()).includes("Von Mises (MPa)"), "the quarter bar is solved on its planes of symmetry");
  await settled(page);
  await shot("symmetric-von-mises");
}
