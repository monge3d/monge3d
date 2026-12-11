// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, hoverUntil, more, okAndWait, orient, pick, settled, tab, typePoint, unpackAll } from "./helpers.js";

/**
 * A study of an assembly: two blocks of 50 x 10 x 10 placed end to end. The new study finds the faces
 * where they touch and lists them as one bonded contact region under Connections; the mesh covers both components,
 * its lines named after them, and a finer size on a face picked on the left block adds elements.
 * The far end of the left block is held and the far end of the right one pulled, both faces picked
 * on the components; the bar stretches as one.
 * Contacts at a tolerance of 0.5 mm finds the same region, and Suppress greys it in the tree. Unsuppressed
 * and changed to Frictionless, the same ends are in contact, the right block held across on its far end
 * and pushed against the left: the contact pressure is the force over the end's area.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function simulationAssembly(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  await parts.getByText("The part is empty").waitFor();
  await settled(page);
  const saveAs = async (/** @type {string} */ name) => {
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  const block = async (/** @type {string} */ x) => {
    await more(page, "Block");
    const dialog = page.getByRole("dialog", { name: "Block" });
    await typePoint(page, "Specify Point", [x, 0, 0], dialog);
    await field(page, "Length (XC)", "50");
    await field(page, "Width (YC)", "10");
    await field(page, "Height (ZC)", "10");
    await okAndWait(page, "Block (1)");
    await tab(page, "Tools");
    await button(page, "Assign Materials").click();
    const assign = page.getByRole("dialog", { name: "Assign Materials" });
    await assign.getByRole("table", { name: "Materials" }).getByText("Steel S235JR").waitFor();
    await parts.getByText("Block (1)").click();
    await assign.getByText("Select Body (1)").waitFor();
    await assign.getByRole("row", { name: /Steel S235JR/ }).click();
    await assign.getByRole("button", { name: /OK/ }).click();
    await assign.waitFor({ state: "detached" });
    await tab(page, "Home");
  };
  await block("0");
  await saveAs("glueleft");
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block("50");
  await saveAs("glueright");

  await file(page, "New Assembly");
  await unpackAll(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  // One at a time: parts added together are scattered apart.
  for (const part of ["glueleft", "glueright"]) {
    await button(page, "Add Component").click();
    const add = page.getByRole("dialog", { name: "Add Component" });
    await add.getByRole("listbox", { name: "Loaded Parts" }).getByRole("option", { name: part, exact: true }).click();
    await add.getByLabel("Assembly Location").selectOption("absolute");
    await button(page, "OK").click();
    await add.waitFor({ state: "detached" });
  }
  await page.waitForFunction(() => document.querySelectorAll("li[data-component-id]").length === 2);
  await button(page, "Fit").click();

  await page.getByRole("tab", { name: "Application", exact: true }).click();
  await button(page, "Simulation").click();
  const navigator = page.getByLabel("Simulation Navigator", { exact: true });
  await navigator.getByRole("button", { name: "New Study" }).click();
  const study = page.getByRole("dialog", { name: "New Study" });
  await study.getByRole("button", { name: "OK" }).click();
  await study.waitFor({ state: "detached" });
  await navigator.getByRole("button", { name: "Contacts (done)" }).waitFor();
  const region = navigator.getByRole("treeitem", { name: /^Bonded - / });
  await region.waitFor();
  const details = navigator.getByLabel("Simulation Details");
  await navigator.getByRole("button", { name: "Contacts (done)" }).click();
  check((await details.getByLabel("Status", { exact: true }).innerText()) === "1 contact region", "the touching ends make one contact region");
  check((await navigator.getByRole("group", { name: "Connections" }).getByRole("treeitem", { name: /^Bonded - / }).count()) === 1, "the region is under Connections");
  await region.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-body-views") === "2");
  await settled(page);
  await shot("assembly-body-views");

  await navigator.getByRole("button", { name: "Mesh (missing)" }).click();
  const mesh = page.getByRole("dialog", { name: "3D Tetrahedral Mesh" });
  await mesh.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("button", { name: "Mesh (done)" }).waitFor({ timeout: 300000 });
  check((await navigator.getByLabel(/^Mesh of /).count()) === 2, "each component has its line under the mesh");
  await settled(page);
  await shot("assembly-glued-meshed");
  const meshLines = await navigator.getByLabel(/^Mesh of /).evaluateAll((lines) => lines.map((line) => line.getAttribute("aria-label") ?? ""));
  check(meshLines.some((line) => line.includes('"glueleft"')) && !meshLines.some((line) => line.includes("NaN")), `the mesh lines are named after the components, not ${meshLines.join(", ")}`);

  // A finer size on a face picked on a component: the study meshes again with more elements.
  // Counted per body: the size on a face of the left block leaves the right one as it was.
  const elements = async (body) => {
    await navigator.getByRole("group", { name: "Mesh", exact: true }).getByText(`Solid Body "${body}"`, { exact: true }).click();
    return Number.parseInt((await details.getByLabel("Elements", { exact: true }).innerText()).replace(/\D/g, ""), 10);
  };
  const coarse = await elements("glueleft");
  const other = await elements("glueright");
  await navigator.getByRole("button", { name: "Mesh (done)" }).click();
  await orient(page, "Left");
  await settled(page);
  await button(page, "3D Tetrahedral Mesh").click();
  await mesh.waitFor();
  await mesh.getByRole("button", { name: /^Mesh Control/ }).click();
  check((await mesh.getByText(/^Select Edge/).count()) === 0, "an assembly study offers no edge size: its edges are not named");
  await mesh.getByText("Select Face (0)").click();
  await pick(page, /^component:glueleft:face:\d+$/);
  await mesh.getByText("Select Face (1)").waitFor();
  // Well under the automatic 2.27 mm: at the default growth rate a face size holds for about one layer.
  await field(page, "Size on Face", "0.5");
  await settled(page);
  await shot("assembly-mesh-control");
  await mesh.getByRole("button", { name: "OK" }).click();
  await mesh.waitFor({ state: "detached" });
  await navigator.getByRole("button", { name: "Mesh (done)" }).waitFor({ timeout: 300000 });
  // The details show the new count once the meshers are done.
  let fine = await elements("glueleft");
  for (let tries = 0; tries < 600 && !(fine > coarse); tries++) {
    await page.waitForTimeout(500);
    fine = await elements("glueleft");
  }
  check(fine > 1.5 * coarse, `the finer face should add elements to its block: ${coarse} before, ${fine} after`);
  check((await elements("glueright")) === other, `the other block keeps its mesh: ${other} before, ${await elements("glueright")} after`);
  await orient(page, "Trimetric");
  await settled(page);
  await shot("assembly-mesh-control-meshed");

  // Faces of components picked by clicking: the far end of the left block held, that of the right one pulled along XC.
  await orient(page, "Left");
  await settled(page);
  await button(page, "Fixed").click();
  const fixed = page.getByRole("dialog", { name: "Fixed Constraint" });
  await fixed.waitFor();
  await hoverUntil(page, /^component:glueleft:face:\d+$/);
  await settled(page);
  await shot("assembly-fixed-hover");
  await pick(page, /^component:glueleft:face:\d+$/);
  await fixed.getByText("Select Object (1)").waitFor();
  await fixed.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("tree").getByText("Fixed(1)", { exact: true }).waitFor();

  await orient(page, "Right");
  await settled(page);
  await button(page, "Force").click();
  const force = page.getByRole("dialog", { name: "Force" });
  await force.waitFor();
  await field(page, "Force (N)", "1000");
  await force.getByLabel("Specify Vector Type").selectOption("xc");
  await pick(page, /^component:glueright:face:\d+$/);
  await force.getByText("Select Face (1)").waitFor();
  await force.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("tree").getByText("Force(1)", { exact: true }).waitFor();
  await orient(page, "Trimetric");
  await settled(page);
  await shot("assembly-constraint-and-force");

  await tab(page, "Home");
  await button(page, "Solve").click();
  const legend = page.getByRole("figure", { name: "Results legend" });
  await legend.waitFor({ timeout: 300000 });
  await navigator.getByRole("button", { name: "Results (done)" }).waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-simulation") === "contour");
  await settled(page);
  await shot("assembly-results");
  // The glued bar of the engine's tests, F L / (E A), E of Steel S235JR in the material library (210 GPa); the held end stiffens it a little.
  await navigator.getByRole("treeitem", { name: "Displacement - Nodal, Magnitude" }).click();
  await legend.getByText("Displacement - Nodal, Magnitude (mm)").waitFor();
  const stretch = Number.parseFloat(await details.getByLabel("Max", { exact: true }).innerText());
  const expected = (1000 * 100) / (210000 * 10 * 10);
  check(stretch < expected * 1.02 && stretch > expected * 0.95, `the glued bar should stretch about ${expected.toFixed(5)} mm, not ${stretch}`);
  await tab(page, "Results");
  await button(page, "Return to Model").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-simulation") !== "contour");
  await tab(page, "Home");


  await button(page, "Contacts").click();
  const gluing = page.getByRole("dialog", { name: "Contacts" });
  await field(page, "Tolerance Value", "0.5");
  await gluing.getByRole("button", { name: "OK" }).click();
  await gluing.waitFor({ state: "detached" });
  await region.waitFor();
  const menu = page.getByRole("menu", { name: "Context menu" });

  await region.click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Suppress$/ }).click();
  await region.click();
  await details.getByLabel("Suppressed", { exact: true }).getByText("Yes", { exact: true }).waitFor();
  await settled(page);
  await shot("assembly-region-suppressed");

  // The touching ends set in contact, the right block pushed against the left one.
  await region.click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Unsuppress$/ }).click();
  await details.getByLabel("Suppressed", { exact: true }).getByText("No", { exact: true }).waitFor();
  await region.click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Change Type/ }).click();
  await page.getByRole("menu", { name: "Change Type" }).getByRole("menuitem", { name: /^Frictionless$/ }).click();
  await expectStatus(page, /^Frictionless - glueleft To glueright$/);
  const sliding = navigator.getByRole("treeitem", { name: /^Frictionless - / });
  await sliding.click();
  check((await details.getByLabel("Formulation", { exact: true }).innerText()).includes("Augmented Lagrange"), "a frictionless region shows its formulation");
  await settled(page);
  await shot("assembly-contact-pair");

  // Without friction the right block would slide off: its far end held across, free along XC.
  await orient(page, "Right");
  await settled(page);
  await button(page, "User Defined").click();
  const across = page.getByRole("dialog", { name: "User Defined Constraint" });
  await across.waitFor();
  await across.getByLabel("DOF1 (X)").selectOption("free");
  await pick(page, /^component:glueright:face:\d+$/);
  await across.getByText("Select Object (1)").waitFor();
  await across.getByRole("button", { name: "OK" }).click();
  await across.waitFor({ state: "detached" });
  await orient(page, "Trimetric");
  await settled(page);

  await navigator.getByRole("treeitem", { name: "Force(1)" }).dblclick();
  const push = page.getByRole("dialog", { name: "Force" });
  await push.getByLabel("Specify Vector Type").selectOption("-xc");
  await push.getByRole("button", { name: "OK" }).click();
  await push.waitFor({ state: "detached" });
  await button(page, "Solve").click();
  await legend.waitFor({ timeout: 300000 });
  await navigator.getByRole("treeitem", { name: "Contact Pressure - Nodal" }).click();
  await legend.getByText(/^Contact Pressure - Nodal/).waitFor();
  const pressure = Number.parseFloat(await details.getByLabel("Max", { exact: true }).innerText());
  // 1000 N over the 10 x 10 mm end, in MPa, uniform on meshes that do not match.
  check(pressure > 9.8 && pressure < 10.2, `the ends should press at 10 MPa, not ${pressure}`);
  await settled(page);
  await shot("assembly-contact-pressure");
  await sliding.click();
  const carried = Number.parseFloat(await details.getByLabel("Normal Force", { exact: true }).innerText());
  check(Math.abs(carried - 1000) < 20, `the contact should carry the 1000 N push, not ${carried}`);
  await settled(page);
  await shot("assembly-contact-force");
  await navigator.getByRole("treeitem", { name: "Contact Status - Nodal" }).click();
  await legend.getByText(/^Contact Status - Nodal/).waitFor();
  await settled(page);
  await shot("assembly-contact-status");
}
