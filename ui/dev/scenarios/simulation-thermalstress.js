// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, orient, pick, settled, tab } from "./helpers.js";

/**
 * Thermal stress in a bar of 100 x 20 x 20 in steel S235JR (expansion 12e-6 /K): New Study with the
 * Analysis Type Thermal-Structural and its Reference Temperature, 20 °C. The bar is fixed at one end,
 * held there at 20 °C and at 100 °C at the other: the steady conduction gives a linear profile, the
 * thermal strain at the hot end is 12e-6 x 80 = 9.6e-4, and the bar grows by about 0.048 mm.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function simulationThermalStress(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "20");
  await field(page, "Height (ZC)", "20");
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
  await study.getByLabel("Analysis Type", { exact: true }).selectOption("thermalStructural");
  await study.getByLabel(/^Reference Temperature \(/).fill("20");
  await settled(page);
  await shot("new-study-thermal-structural");
  await study.getByRole("button", { name: "OK" }).click();
  await study.waitFor({ state: "detached" });
  await navigator.getByLabel("Simulation Details").getByLabel("Analysis Type", { exact: true }).getByText("Thermal-Structural").waitFor();
  await tab(page, "Home");
  check(!(await button(page, "Fixed").isDisabled()), "a thermal-structural study takes structural constraints");
  check(!(await button(page, "Temperature").isDisabled()), "a thermal-structural study takes temperatures");
  check(!(await button(page, "Temperature Load").isDisabled()), "a thermal-structural study takes a Temperature Load");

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

  for (const [view, face, celsius] of [["Left", "xmin", "20"], ["Right", "xmax", "100"]]) {
    await orient(page, view);
    await settled(page);
    await button(page, "Temperature").click();
    const temperature = page.getByRole("dialog", { name: "Temperature" });
    await temperature.waitFor();
    await pick(page, new RegExp(`^face:box:1:${face}`));
    await temperature.getByText("Select Face (1)").waitFor();
    await temperature.getByLabel(/^Temperature \(/).fill(celsius);
    await temperature.getByRole("button", { name: "OK" }).click();
    await temperature.waitFor({ state: "detached" });
  }
  await navigator.getByRole("tree").getByText("Temperature(2)", { exact: true }).waitFor();
  await navigator.getByRole("button", { name: "Loads (done)" }).waitFor();
  await orient(page, "Trimetric");
  await settled(page);
  await shot("thermal-structural-conditions");

  await button(page, "Solve").click();
  const legend = page.getByRole("figure", { name: "Results legend" });
  await legend.waitFor({ timeout: 300000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-simulation") === "contour");
  await settled(page);
  await shot("thermal-stress-von-mises");

  const result = page.getByRole("combobox", { name: "Result", exact: true });
  await result.selectOption("displacementX");
  await legend.getByText(/^Displacement - Nodal, X/).waitFor();
  const grown = Number.parseFloat(await legend.getByLabel("Maximum").innerText());
  check(Math.abs(grown - 0.048) < 0.003, `the bar grows by about 0.048 mm, the legend reads ${grown}`);

  await result.selectOption("thermalStrain");
  await legend.getByText(/^Thermal Strain - Nodal/).waitFor();
  const strain = Number.parseFloat(await legend.getByLabel("Maximum").innerText());
  check(Math.abs(strain - 9.6e-4) < 1e-5, `the thermal strain at the hot end is 9.6e-4, the legend reads ${strain}`);
  await settled(page);
  await shot("thermal-strain");

  await result.selectOption("temperature");
  await legend.getByText(/^Temperature - Nodal \(°C\)/).waitFor();
  const hot = Number.parseFloat(await legend.getByLabel("Maximum").innerText());
  check(Math.abs(hot - 100) < 0.5, `the hot end is held at 100 °C, the legend reads ${hot}`);
  await settled(page);
  await shot("thermal-structural-temperature");
}
