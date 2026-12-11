// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, orient, pick, settled, tab } from "./helpers.js";

/**
 * Steady heat in a bar of 100 x 20 x 20 in steel S235JR (53 W/(m K)): New Study with the Analysis
 * Type Thermal offers the thermal commands and greys the structural ones. One end held at 100 °C, the
 * other cooled by air at 20 °C through 500 W/(m² K), and 2000 W/m² entering through the top. The
 * navigator lists the heat each condition brings and their balance; the temperature contour runs from
 * the hot end down, its legend in °C, with heat flux arrows over it.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function simulationThermal(page, shot) {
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
  await study.getByLabel("Analysis Type", { exact: true }).selectOption("thermal");
  await settled(page);
  await shot("new-study-thermal");
  await study.getByRole("button", { name: "OK" }).click();
  await study.waitFor({ state: "detached" });
  const details = navigator.getByLabel("Simulation Details");
  await details.getByLabel("Analysis Type", { exact: true }).getByText("Thermal", { exact: true }).waitFor();
  await navigator.getByRole("button", { name: "Loads (done)" }).waitFor();
  await tab(page, "Home");
  check(await page.getByRole("button", { name: "Fixed", exact: true }).isDisabled(), "a thermal study takes no structural constraint");
  check(await page.getByRole("button", { name: "Force", exact: true }).isDisabled(), "a thermal study takes no structural load");
  check(!(await page.getByRole("button", { name: "Temperature", exact: true }).isDisabled()), "a thermal study takes temperatures");

  await navigator.getByRole("button", { name: "Mesh (missing)" }).click();
  const mesh = page.getByRole("dialog", { name: "3D Tetrahedral Mesh" });
  await mesh.waitFor();
  await mesh.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("button", { name: "Mesh (done)" }).waitFor({ timeout: 300000 });

  await orient(page, "Left");
  await settled(page);
  await button(page, "Temperature").click();
  const temperature = page.getByRole("dialog", { name: "Temperature" });
  await temperature.waitFor();
  await pick(page, /^face:box:1:xmin/);
  await temperature.getByText("Select Face (1)").waitFor();
  await temperature.getByLabel(/^Temperature \(/).fill("100");
  await settled(page);
  await shot("temperature-dialog");
  await temperature.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("tree").getByText("Temperature(1)", { exact: true }).waitFor();

  await orient(page, "Right");
  await settled(page);
  await button(page, "Convection").click();
  const convection = page.getByRole("dialog", { name: "Convection" });
  await convection.waitFor();
  await pick(page, /^face:box:1:xmax/);
  await convection.getByText("Select Face (1)").waitFor();
  await convection.getByLabel(/^Convection Coefficient \(/).fill("500");
  await convection.getByLabel(/^Ambient Temperature \(/).fill("20");
  await convection.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("tree").getByText("Convection(1)", { exact: true }).waitFor();

  await orient(page, "Top");
  await settled(page);
  await button(page, "Heat Flux").click();
  const flux = page.getByRole("dialog", { name: "Heat Flux" });
  await flux.waitFor();
  await pick(page, /^face:box:1:zmax/);
  await flux.getByText("Select Face (1)").waitFor();
  await flux.getByLabel(/^Heat Flux \(/).fill("2000");
  await flux.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("tree").getByText("Heat Flux(1)", { exact: true }).waitFor();
  await orient(page, "Trimetric");
  await settled(page);
  await shot("thermal-conditions");

  await button(page, "Solve").click();
  const legend = page.getByRole("figure", { name: "Results legend" });
  await legend.waitFor({ timeout: 300000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-simulation") === "contour");
  check((await legend.innerText()).includes("Temperature - Nodal (°C)"), "the legend shows the temperature in degrees Celsius");
  // A thermal study has nothing to deform: no Deformation group, and the other groups keep their labels.
  check((await page.getByRole("button", { name: "Deformation", exact: true }).count()) === 0, "a thermal study's Results tab has no Deformation");
  check((await page.getByRole("button", { name: "Return to Model", exact: true }).innerText()).replace(/\s+/g, " ").includes("Return to Model"), "Return to Model keeps its label beside the Vectors group");
  const max = Number.parseFloat(await legend.getByLabel("Maximum").innerText());
  check(Math.abs(max - 100) < 0.5, `the hot end is held at 100 °C, the legend reads ${max}`);
  await navigator.getByRole("button", { name: "Results (done)" }).click();
  const balance = await details.getByLabel("Balance", { exact: true }).innerText();
  const imbalance = Number(await details.getByLabel("Imbalance", { exact: true }).innerText());
  check(imbalance < 1e-6, `the heat flows balance, ${balance} (${imbalance})`);
  await details.getByLabel("Heat Flux(1)", { exact: true }).waitFor();
  await settled(page);
  await shot("temperature-contour");

  check(await page.getByRole("button", { name: "Animate", exact: true }).isDisabled(), "a thermal result has nothing to animate");
  await page.getByRole("combobox", { name: "Result", exact: true }).selectOption("heatFlux");
  await legend.getByText(/^Heat Flux - Nodal, Magnitude/).waitFor();
  await settled(page);
  await shot("heat-flux-arrows");

  await page.getByLabel("Vector Density", { exact: true }).fill("24");
  await settled(page);
  await shot("heat-flux-dense");
}
