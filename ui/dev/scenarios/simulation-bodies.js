// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, frames, more, okAndWait, orient, pick, settled, tab, typePoint } from "./helpers.js";

/**
 * Meshing a part of two bodies: each body's mesh is drawn as it comes, the bodies under way in the
 * preselection colour and their states on their lines; once both are meshed the whole mesh is drawn
 * and the navigator says it is done, with one line per body. Held on the first body only, Model Setup
 * Check names the second as free and selects it; one Fixed constraint on faces of both bodies holds them.
 * A second study takes the first one's meshes at once. A third block set on the second is glued to it by
 * a bonded contact region under Connections, named by its two bodies; changed to Frictionless and back it
 * keeps its line, and suppressed it leaves the third block free. A region line shows its two sides, red and blue,
 * every other body faded; a force line its face, a mesh line its body; a body picked in the view selects its mesh line.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function simulationBodies(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "20");
  await field(page, "Height (ZC)", "10");
  await okAndWait(page, "Block (1)");
  await more(page, "Block");
  const block = page.getByRole("dialog", { name: "Block" });
  await typePoint(page, "Specify Point", [60, null, null], block);
  await field(page, "Length (XC)", "20");
  await field(page, "Width (YC)", "20");
  await field(page, "Height (ZC)", "20");
  await block.getByLabel("Boolean", { exact: true }).selectOption("none");
  await okAndWait(page, "Block (2)");
  await button(page, "Fit").click();
  // Model Setup Check looks for free bodies only once every body has a material.
  await tab(page, "Tools");
  for (const name of ["Block (1)", "Block (2)"]) {
    await button(page, "Assign Materials").click();
    const assign = page.getByRole("dialog", { name: "Assign Materials" });
    await assign.getByRole("table", { name: "Materials" }).getByText("Steel S235JR").waitFor();
    await page.getByLabel("Part Navigator").getByText(name, { exact: true }).click();
    await assign.getByText("Select Body (1)").waitFor();
    await assign.getByRole("row", { name: /Steel S235JR/ }).click();
    await assign.getByRole("button", { name: /OK/ }).click();
    await assign.waitFor({ state: "detached" });
  }

  await tab(page, "Application");
  await button(page, "Simulation").click();
  const navigator = page.getByLabel("Simulation Navigator", { exact: true });
  await navigator.getByRole("button", { name: "New Study" }).click();
  const study = page.getByRole("dialog", { name: "New Study" });
  await study.getByRole("button", { name: "OK" }).click();
  await study.waitFor({ state: "detached" });
  await navigator.getByRole("button", { name: "Mesh (missing)" }).click();
  const mesh = page.getByRole("dialog", { name: "3D Tetrahedral Mesh" });
  const read = {
    /** @type {{ positions: number[], triangles: number[], edges: number[], bodies: { body: string, vertexCount: number, triangleCount: number }[], faces: { body: string }[] } | null} */
    surface: null,
  };
  await page.route("**/engine", async (route) => {
    if (!route.request().postDataBuffer()?.includes("mesh.surface")) return route.fallback();
    const response = await route.fetch();
    const body = await response.body();
    read.surface = JSON.parse(body.subarray(12, 12 + body.readUInt32LE(8)).toString("utf8"));
    await route.fulfill({ response, body });
  });
  await mesh.getByText(/^Default \(\d/).waitFor();
  check((await mesh.getByLabel("Span Angle Center").inputValue()) === "coarse", "the span angle should be coarse by default");
  await shot("mesh-dialog");
  await mesh.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("button", { name: "Mesh (done)" }).waitFor({ timeout: 300000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-simulation") === "mesh");
  check((await navigator.getByLabel(/^Mesh of /).count()) === 2, "each body has its line under the mesh");
  await settled(page);
  await page.unroute("**/engine");
  const surface = read.surface;
  if (!surface) throw new Error("the surface of the mesh was not read");
  await shot("two-bodies-meshed");

  // Meshed again with another span angle, the engine's answer held and its reports staged: the first
  // body's mesh, taken from the first meshing, comes while the second is under way.
  const firstBody = surface.bodies[0];
  const firstOnly = {
    positions: surface.positions.slice(0, 3 * firstBody.vertexCount),
    triangles: surface.triangles.slice(0, 3 * firstBody.triangleCount),
    edges: /** @type {number[]} */ ([]),
    bodies: [firstBody],
    faces: surface.faces.filter((face) => face.body === firstBody.body),
  };
  for (let k = 0; k < surface.edges.length; k += 2) {
    if (surface.edges[k] < firstBody.vertexCount && surface.edges[k + 1] < firstBody.vertexCount) firstOnly.edges.push(surface.edges[k], surface.edges[k + 1]);
  }
  const second = surface.bodies[1].body;
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((resolve) => (release = () => resolve(undefined)));
  let staged = { request: 1, stage: "meshing", done: 0, total: 2, meshing: [firstBody.body, second], events: /** @type {object[]} */ ([]) };
  await page.route("**/engine", async (route) => {
    if (!route.request().postDataBuffer()?.includes("mesh.generate")) return route.fallback();
    await held;
    await route.fallback();
  });
  await page.route("**/engine/progress*", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify(staged) }),
  );
  await navigator.getByRole("button", { name: "Mesh (done)" }).dblclick();
  await mesh.getByLabel("Span Angle Center").selectOption("medium");
  await mesh.getByRole("button", { name: "OK" }).click();
  const busy = page.getByTestId("engine-busy");
  await busy.getByText(/Meshing body 1 of 2: /).waitFor();
  check((await navigator.locator('[data-mesh-state="meshing"]').count()) === 2, "both bodies should be under way");
  await shot("two-bodies-meshing");
  staged = { ...staged, done: 1, meshing: [second], events: [{ seq: 1, body: firstBody.body, kept: false, error: null, surface: firstOnly }] };
  await navigator.locator('[data-mesh-state="done"]').waitFor();
  await busy.getByText(/Meshing body 2 of 2: /).waitFor();
  check((await navigator.locator('[data-mesh-state="meshing"]').count()) === 1, "the second body should still be under way");
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-simulation") === "mesh");
  // `settled` would wait for the engine, held busy here until `release`.
  await frames(page);
  await shot("first-body-meshed-second-under-way");
  await page.unroute("**/engine/progress*");
  release();
  await navigator.locator("[data-mesh-state]").first().waitFor({ state: "detached", timeout: 300000 });
  await navigator.getByRole("button", { name: "Mesh (done)" }).waitFor();
  await page.unroute("**/engine");
  check((await navigator.locator("[data-mesh-state]").count()) === 0, "the states should be gone once meshed");
  check((await navigator.getByLabel(/^Mesh of /).count()) === 2, "each body keeps its line under the mesh");

  // One body's mesh cleared, then generated alone; then the whole study's.
  const menuItem = (/** @type {RegExp} */ name) => page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name });
  const meshLines = navigator.getByRole("treeitem", { name: /^Mesh of / });
  const meshedLines = () => meshLines.locator("div[data-done]").count();
  await meshLines.first().click({ button: "right" });
  await menuItem(/^Clear Generated Data$/).click();
  await navigator.getByRole("button", { name: "Mesh (missing)" }).waitFor();
  check((await meshLines.count()) === 2, "a body cleared keeps its line under the mesh");
  check((await meshedLines()) === 1, "only the other body stays meshed");
  await settled(page);
  await shot("one-body-cleared");
  await meshLines.first().click({ button: "right" });
  await menuItem(/^Generate Mesh On Selected Bodies$/).click();
  await navigator.getByRole("button", { name: "Mesh (done)" }).waitFor({ timeout: 300000 });
  check((await meshedLines()) === 2, "the body meshed alone joins the other");
  await navigator.getByRole("button", { name: "Mesh (done)" }).click({ button: "right" });
  await menuItem(/^Clear Generated Data$/).click();
  await navigator.getByRole("button", { name: "Mesh (missing)" }).waitFor();
  check((await meshedLines()) === 0, "nothing stays meshed once the study is cleared");
  await navigator.getByRole("button", { name: "Mesh (missing)" }).click({ button: "right" });
  await menuItem(/^Generate Mesh$/).click();
  await navigator.getByRole("button", { name: "Mesh (done)" }).waitFor({ timeout: 300000 });
  check((await meshedLines()) === 2, "Generate Mesh meshes every body again");

  await orient(page, "Left");
  await settled(page);
  await button(page, "Fixed").click();
  const fixed = page.getByRole("dialog", { name: "Fixed Constraint" });
  await pick(page, /^face:box:1:xmin/);
  await fixed.getByText("Select Object (1)").waitFor();
  await fixed.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("tree").getByText("Fixed(1)", { exact: true }).waitFor();
  await orient(page, "Right");
  await settled(page);
  await button(page, "Force").click();
  const force = page.getByRole("dialog", { name: "Force" });
  await pick(page, /^face:box:2:xmax/);
  await force.getByText("Select Face (1)").waitFor();
  await force.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("tree").getByText("Force(1)", { exact: true }).waitFor();

  await button(page, "Model Setup Check").click();
  await expectStatus(page, /Block \(\d+\) is free to move/);
  await orient(page, "Trimetric");
  await settled(page);
  await shot("free-body-found");

  await orient(page, "Left");
  await settled(page);
  await button(page, "Fixed").click();
  const both = page.getByRole("dialog", { name: "Fixed Constraint" });
  await pick(page, /^face:box:1:xmin/);
  await both.getByText("Select Object (1)").waitFor();
  await pick(page, /^face:box:2:xmin/);
  await both.getByText("Select Object (2)").waitFor();
  await shot("fixed-on-two-bodies");
  await both.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("tree").getByText("Fixed(2)", { exact: true }).waitFor();
  await button(page, "Model Setup Check").click();
  await expectStatus(page, /nothing keeps the study from being solved/);

  await button(page, "New Study").click();
  const newStudy = page.getByRole("dialog", { name: "New Study" });
  await newStudy.getByRole("button", { name: "OK" }).click();
  await newStudy.waitFor({ state: "detached" });
  await navigator.getByRole("button", { name: "Mesh (done)" }).waitFor({ timeout: 30000 });
  await orient(page, "Trimetric");
  await settled(page);
  await shot("second-study-takes-the-mesh");

  // A third block on the second: their touching faces are bonded at once, as a contact region.
  await tab(page, "Application");
  await button(page, "Simulation").click();
  await more(page, "Block");
  const third = page.getByRole("dialog", { name: "Block" });
  await typePoint(page, "Specify Point", [60, 0, 20], third);
  await field(page, "Length (XC)", "20");
  await field(page, "Width (YC)", "20");
  await field(page, "Height (ZC)", "10");
  await third.getByLabel("Boolean", { exact: true }).selectOption("none");
  await okAndWait(page, "Block (3)");
  await tab(page, "Tools");
  await button(page, "Assign Materials").click();
  const assign = page.getByRole("dialog", { name: "Assign Materials" });
  await assign.getByRole("table", { name: "Materials" }).getByText("Steel S235JR").waitFor();
  await page.getByLabel("Part Navigator").getByText("Block (3)", { exact: true }).click();
  await assign.getByText("Select Body (1)").waitFor();
  await assign.getByRole("row", { name: /Steel S235JR/ }).click();
  await assign.getByRole("button", { name: /OK/ }).click();
  await assign.waitFor({ state: "detached" });
  await tab(page, "Application");
  await button(page, "Simulation").click();
  const pair = navigator.getByRole("treeitem", { name: /^Bonded - / });
  await pair.waitFor();
  const details = navigator.getByLabel("Simulation Details");
  await pair.click();
  check((await details.getByLabel("Contact", { exact: true }).innerText()).startsWith("1 face, "), "the region shows its contact face and area");
  check((await details.getByLabel("Type", { exact: true }).innerText()) === "Bonded", "the region found is bonded");
  check((await navigator.getByRole("treeitem", { name: /^Contacts/ }).first().innerText()).includes("(1)"), "the contacts group shows its count");
  await button(page, "Fit").click();
  await settled(page);
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-join-sides") === "1:1");
  await shot("part-pair-glued");
  // Body Views: each side of the region alone, the contact body with its faces red, the target body with its faces blue.
  const bodyViews = () => page.getByTestId("viewport").getAttribute("data-body-views");
  check((await bodyViews()) === "2", "a region selected shows its two bodies alone");
  check((await page.getByLabel("Contact Body View").innerText()).length > 0 && (await page.getByLabel("Target Body View").innerText()).length > 0, "each body view is titled by its body");
  await shot("part-pair-body-views");
  const contactsGroup = navigator.getByRole("treeitem", { name: /^Contacts/ }).first();
  await contactsGroup.click({ button: "right", position: { x: 60, y: 8 } });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: /(^|✓ ?)Body Views$/ }).click();
  await pair.click();
  check((await bodyViews()) === "0", "Body Views off shows no window for the region selected");
  await contactsGroup.click({ button: "right", position: { x: 60, y: 8 } });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: /(^|✓ ?)Body Views$/ }).click();
  await pair.click();
  check((await bodyViews()) === "2", "Body Views on shows them again");

  const menu = page.getByRole("menu", { name: "Context menu" });
  await pair.click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Change Type/ }).click();
  await page.getByRole("menu", { name: "Change Type" }).getByRole("menuitem", { name: /^Frictionless$/ }).click();
  const sliding = navigator.getByRole("treeitem", { name: /^Frictionless - / });
  await sliding.waitFor();
  await pair.waitFor({ state: "detached" });
  await settled(page);
  await shot("part-pair-converted-to-contact");

  // A line of the navigator shows its object in the view, and a body picked there selects its line.
  const sides = () => page.getByTestId("viewport").getAttribute("data-join-sides");
  await sliding.click();
  await page.waitForFunction(() => /^[1-9]\d*:[1-9]\d*$/.test(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-join-sides") ?? ""));
  await settled(page);
  await shot("contact-sides-shown");
  await navigator.getByRole("tree").getByText("Force(1)", { exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-join-sides") === "");
  check(((await page.getByTestId("viewport").getAttribute("data-highlight-bounds")) ?? "").length > 0, "the force shows its face");
  await settled(page);
  await shot("force-faces-shown");
  await navigator.getByRole("treeitem", { name: 'Mesh of Solid Body "Block (1)"' }).click();
  check(((await page.getByTestId("viewport").getAttribute("data-highlight-bounds")) ?? "").length > 0, "the meshed body is selected in the view");
  await settled(page);
  await shot("mesh-body-selected");
  await pick(page, /^face:box:2:/);
  const line = navigator.getByRole("treeitem", { name: 'Mesh of Solid Body "Block (2)"', selected: true });
  await line.waitFor();
  check((await sides()) === "", "a body picked in the view shows no join");
  await settled(page);
  await shot("view-pick-selects-line");

  await sliding.click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Change Type/ }).click();
  await page.getByRole("menu", { name: "Change Type" }).getByRole("menuitem", { name: /^Bonded$/ }).click();
  await pair.waitFor();
  await pair.click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Suppress$/ }).click();
  await pair.click();
  await details.getByLabel("Suppressed", { exact: true }).getByText("Yes", { exact: true }).waitFor();
  await button(page, "Model Setup Check").click();
  await page.getByLabel("Status", { exact: true }).getByText(/\) is free to move/).waitFor({ timeout: 300000 });
  await settled(page);
  await shot("part-pair-deleted-free-body");
}
