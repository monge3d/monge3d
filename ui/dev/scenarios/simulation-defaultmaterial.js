// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, settled, tab } from "./helpers.js";

/**
 * A block without a material in a new study: the Material node is done, the body's line shows
 * Steel S235JR marked Default, as its Details. Assign Materials from the Material node gives it
 * Aluminium 6061-T6, which replaces the default.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function simulationDefaultMaterial(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "20");
  await field(page, "Height (ZC)", "10");
  await okAndWait(page, "Block (1)");
  await button(page, "Fit").click();

  await tab(page, "Application");
  await button(page, "Simulation").click();
  const navigator = page.getByLabel("Simulation Navigator", { exact: true });
  await navigator.getByText(/No study/).waitFor();
  await navigator.getByRole("button", { name: "New Study" }).click();
  const study = page.getByRole("dialog", { name: "New Study" });
  await study.getByRole("button", { name: "OK" }).click();
  await study.waitFor({ state: "detached" });

  const material = navigator.getByRole("button", { name: "Material (done)" });
  await material.waitFor();
  const expand = navigator.getByRole("button", { name: "Expand Material" });
  if (await expand.count()) await expand.click();
  const body = navigator.getByRole("treeitem", { name: /^Solid Body/ });
  await body.getByText("Steel S235JR (Default)").waitFor();
  await body.click();
  const details = navigator.getByLabel("Simulation Details");
  check((await details.getByLabel("Material", { exact: true }).innerText()) === "Steel S235JR (Default)", "a body without a material takes the default steel");
  await settled(page);
  await shot("default-material");

  await material.dblclick();
  const assign = page.getByRole("dialog", { name: "Assign Materials" });
  await assign.waitFor();
  await assign.getByLabel("Type").selectOption("all");
  await assign.getByLabel("Search Materials").fill("6061");
  await assign.getByRole("row", { name: /Aluminium 6061-T6/ }).click();
  await assign.getByRole("button", { name: /OK/ }).click();
  await assign.waitFor({ state: "detached" });
  await body.getByText("Aluminium 6061-T6", { exact: true }).waitFor();
  check((await navigator.getByText("Steel S235JR (Default)").count()) === 0, "an assigned material replaces the default");
  await settled(page);
  await shot("assigned-material");
}
