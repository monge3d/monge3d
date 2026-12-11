// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, orient, pick, settled, tab } from "./helpers.js";

/**
 * Vibration modes of a cantilever: a block of 100 x 20 x 10 in steel. New Study with the Analysis
 * Type Vibration Modes, six modes by default, leaves out the Loads node and the load commands; one end face is
 * fixed and Solve lists the modes with their frequencies and mass participation. The first is the
 * bending across the thin side, (1.8751)² / (2 π L²) √(E I / (ρ A)), to 10 %. The legend names the
 * mode shown, its shape scaled to 1; Next Mode shows the second, and Animate swings the shape both ways.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function simulationModal(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "20");
  await field(page, "Height (ZC)", "10");
  await okAndWait(page, "Block (1)");
  await button(page, "Fit").click();

  await tab(page, "Tools");
  await button(page, "Assign Materials").click();
  const assign = page.getByRole("dialog", { name: "Assign Materials" });
  await assign.getByRole("table", { name: "Materials" }).getByText("Steel S235JR").waitFor();
  await page.getByLabel("Part Navigator").getByText("Block (1)").click();
  await assign.getByText("Select Body (1)").waitFor();
  await assign.getByRole("row", { name: /Steel S235JR/ }).click();
  await assign.getByRole("button", { name: /OK/ }).click();
  await assign.waitFor({ state: "detached" });
  await settled(page);

  await tab(page, "Application");
  await button(page, "Simulation").click();
  const navigator = page.getByLabel("Simulation Navigator", { exact: true });
  await navigator.getByText(/No study/).waitFor();
  await navigator.getByRole("button", { name: "New Study" }).click();
  const study = page.getByRole("dialog", { name: "New Study" });
  await study.waitFor();
  await study.getByLabel("Analysis Type", { exact: true }).selectOption("modal");
  await study.getByText("Eigenvalue Method").waitFor();
  check((await study.getByLabel("Number of Desired Modes", { exact: true }).inputValue()) === "6", "six modes are asked for by default");
  await settled(page);
  await shot("new-study-modes");
  await study.getByRole("button", { name: "OK" }).click();
  await study.waitFor({ state: "detached" });
  const details = navigator.getByLabel("Simulation Details");
  await details.getByLabel("Analysis Type", { exact: true }).getByText("Vibration Modes").waitFor();
  check((await details.getByLabel("Modes", { exact: true }).innerText()) === "6", "the study asks for six modes");
  await navigator.getByRole("button", { name: "Constraints (done)" }).waitFor();
  check((await navigator.getByRole("button", { name: /^Loads / }).count()) === 0, "a modal study has no Loads node");
  await tab(page, "Home");
  check(await page.getByRole("button", { name: "Force", exact: true }).isDisabled(), "loads cannot be added to a modal study");

  await navigator.getByRole("button", { name: "Mesh (missing)" }).click();
  const mesh = page.getByRole("dialog", { name: "3D Tetrahedral Mesh" });
  await mesh.waitFor();
  await mesh.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("button", { name: "Mesh (done)" }).waitFor({ timeout: 300000 });

  await orient(page, "Left");
  await settled(page);
  await button(page, "Fixed").click();
  const fixed = page.getByRole("dialog", { name: "Fixed Constraint" });
  await fixed.waitFor();
  await pick(page, /^face:box:1:xmin/);
  await fixed.getByText("Select Object (1)").waitFor();
  await fixed.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("tree").getByText("Fixed(1)", { exact: true }).waitFor();
  await orient(page, "Trimetric");
  await settled(page);

  await button(page, "Solve").click();
  const legend = page.getByRole("figure", { name: "Results legend" });
  await legend.waitFor({ timeout: 300000 });
  const modes = navigator.getByRole("group", { name: "Results" });
  await modes.getByRole("treeitem", { name: /^Mode 1,/ }).waitFor();
  check((await modes.getByRole("treeitem", { name: /^Mode \d+,/ }).count()) === 6, "six modes are listed, one line each");
  await modes.getByRole("treeitem", { name: /^Mode 1,/ }).click();
  const first = Number.parseFloat(await details.getByLabel("Frequency", { exact: true }).innerText());
  await details.getByLabel("Mass Z", { exact: true }).waitFor();
  const expected = (1.8751 ** 2 / (2 * Math.PI * 100 ** 2)) * Math.sqrt((210000 * (10 ** 2 / 12)) / 7.85e-9);
  check(Math.abs(first - expected) / expected < 0.1, `the first mode should be near ${expected.toFixed(0)} Hz, not ${first}`);
  check((await legend.innerText()).includes("Mode 1,"), "the legend names the mode shown");
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-simulation") === "contour");
  await settled(page);
  await shot("mode-1");

  await navigator.getByRole("button", { name: "Results (done)" }).click();
  const table = page.getByRole("table", { name: "Tabular Data" });
  check((await table.getByRole("row").count()) === 8, "the table lists six modes under its heading, closed by the totals");
  await settled(page);
  await shot("modal-table");

  await button(page, "Next Mode").click();
  await legend.getByText(/^Mode 2,/).waitFor();
  check((await page.getByRole("combobox", { name: "Mode", exact: true }).inputValue()) === "2", "the Mode list follows Next Mode");
  await settled(page);
  await shot("mode-2");

  await modes.getByRole("treeitem", { name: /^Mode 3,/ }).click();
  await legend.getByText(/^Mode 3,/).waitFor();
  await page.getByLabel("Deformation Scale", { exact: true }).fill("10");
  await settled(page);
  await shot("mode-3");

  await button(page, "Animate").click();
  await page.waitForTimeout(400);
  await shot("mode-3-animated");
  await button(page, "Animate").click();
}
