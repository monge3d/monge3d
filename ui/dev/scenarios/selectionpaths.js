// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, frames, hoverUntil, more, okAndWait, orient, settled, tab, typePoint } from "./helpers.js";

/**
 * The other ways than a click in the graphics window to fill a step of a dialog: the Part Navigator
 * gives a datum to Create Sketch and a body to Measure Body; the Assembly Navigator gives components
 * to Move Component and to Fix; the datum list gives the vector of a motion and two datum planes of
 * components to a Distance; a round face gives Concentric the circle that bounds it. A motion typed
 * in Move Component glides, as a solve does.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function selectionpaths(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const folder = page.getByRole("tree", { name: "Constraints" });
  const origin = async (/** @type {string} */ name) => (await row(name).getAttribute("data-origin")) ?? "";
  const expectOrigin = async (/** @type {string} */ name, /** @type {RegExp} */ expected) => {
    for (let attempt = 0; attempt < 50 && !expected.test(await origin(name)); attempt++) await page.waitForTimeout(200);
    check(expected.test(await origin(name)), `${name} should be at ${expected}, it is at ${await origin(name)}`);
  };
  /** Chooses in a Datum List the first datum whose name matches, once the list is filled; returns its name. */
  const chooseDatum = async (/** @type {import("playwright").Locator} */ list, /** @type {RegExp} */ name) => {
    let label = "";
    for (let attempt = 0; attempt < 50 && !label; attempt++) {
      label = (await list.locator("option").allInnerTexts()).find((text) => name.test(text)) ?? "";
      if (!label) await page.waitForTimeout(200);
    }
    check(label !== "", `the Datum List should offer ${name}, it offers ${(await list.locator("option").allInnerTexts()).join(" | ")}`);
    await list.selectOption({ label });
    return label;
  };
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const cylinder = async (/** @type {string} */ name, /** @type {string} */ diameter, /** @type {string} */ height) => {
    await more(page, "Cylinder");
    await field(page, "Diameter", diameter);
    await field(page, "Height", height);
    await typePoint(page, "Specify Point", [null, null, null], page.getByRole("dialog", { name: "Cylinder" }));
    await okAndWait(page, "Cylinder (1)");
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  await cylinder("disc", "60", "10");

  // Part Navigator into Create Sketch: the Datum Coordinate System gives its XY plane.
  const sketch = page.getByRole("dialog", { name: "Create Sketch" });
  await page.getByRole("button", { name: "Sketch", exact: true }).click();
  await sketch.waitFor();
  await parts.getByText(/^DCS/).first().click();
  await sketch.getByText("Select Planar Face or Plane (1)").waitFor();
  await frames(page);
  await shot("sketch-plane-from-tree");
  await sketch.getByRole("button", { name: "Cancel" }).click();
  await sketch.waitFor({ state: "detached" });

  // Part Navigator into Measure Body: the cylinder gives its body.
  await tab(page, "Analysis");
  await button(page, "Measure Body").click();
  const body = page.getByRole("dialog", { name: "Measure Body" });
  await parts.getByText("Cylinder (1)").first().click();
  await body.getByLabel("Results", { exact: true }).getByText(/28274\.3/).first().waitFor({ timeout: 8000 });
  await shot("measure-body-from-tree");
  await page.keyboard.press("Escape");
  await body.waitFor({ state: "detached" });
  await tab(page, "Home");

  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await cylinder("pin", "10", "30");

  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (const name of ["disc", "pin"]) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name }).click();
    await button(page, "OK").click();
    await row(name).waitFor();
  }
  await settled(page);
  // Model, the reference set a component starts with, leaves the datums of its part out of reach.
  for (const name of ["disc", "pin"]) {
    await row(name).click({ button: "right" });
    const menu = page.getByRole("menu", { name: "Context menu" });
    await menu.getByRole("menuitem", { name: /Replace Display Set/ }).hover();
    await page.getByRole("menu", { name: "Replace Display Set" }).getByRole("menuitem", { name: /Entire Part/ }).click();
    await expectStatus(page, `${name} shows Entire Part`);
  }
  // The menu selected the pin: Ctrl+click leaves nothing selected for Move Component to start with.
  await row("pin").click({ modifiers: ["Control"] });
  check((await row("pin").getAttribute("aria-selected")) === "false", "the pin should no longer be selected");

  // Move Component opened with nothing selected; the pin given by the Assembly Navigator, the vector by the datum list.
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await row("pin").click();
  await move.getByText("Select Components (1)").waitFor();
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByText(/^Select Object for Vector/).click();
  const axis = await chooseDatum(move.getByLabel("Datum List"), /^X Axis of .* of pin$/);
  await move.getByText(`Vector: ${axis}`).waitFor();
  await move.getByLabel("Distance").fill("50");
  await shot("move-from-tree-and-list");
  await button(page, "Apply").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-component-motion") === "true", undefined, { timeout: 5000 });
  await expectOrigin("pin", /^50,0,0$/);
  await button(page, "Cancel").click();
  await move.waitFor({ state: "detached" });

  // Fix from the Assembly Navigator.
  await button(page, "Assembly Constraints").click();
  const dialog = page.getByRole("dialog", { name: "Assembly Constraints" });
  await dialog.getByRole("radio", { name: "Fix" }).click();
  await row("disc").click();
  await dialog.getByText("Component disc").waitFor();
  await button(page, "Apply").click();
  await folder.getByRole("treeitem").filter({ hasText: /^Fix \(disc\)/ }).waitFor();

  // Distance between two datum planes of components, both from the list.
  await dialog.getByRole("radio", { name: "Distance" }).click();
  const datums = dialog.getByLabel("Datum List");
  const discPlane = await chooseDatum(datums, /^XY Plane of .* of disc$/);
  await dialog.getByRole("button", { name: `${discPlane} (1)` }).waitFor();
  await chooseDatum(datums, /^XY Plane of .* of pin$/);
  await dialog.getByRole("textbox", { name: "Distance" }).fill("40");
  await shot("distance-datums");
  await button(page, "Apply").click();
  await expectOrigin("pin", /^50,0,-?40$/);
  const distance = folder.getByRole("treeitem").filter({ hasText: /^Distance/ });
  await distance.waitFor();
  check((await distance.getAttribute("data-status")) === "solved", `the Distance between datum planes should be solved, it is ${await distance.getAttribute("data-status")}`);
  await button(page, "Cancel").click();
  await distance.click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Delete" }).click();
  await distance.waitFor({ state: "detached" });

  // Concentric by two round faces: each gives the circle that bounds it.
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Assembly Constraints").click();
  await dialog.getByRole("radio", { name: "Concentric" }).click();
  await orient(page, "Top");
  await settled(page);
  for (const [name, faces] of /** @type {[string, RegExp][]} */ ([["pin", /^face:[4-6]$/], ["disc", /^face:[1-3]$/]])) {
    await hoverUntil(page, faces, 16);
    await page.mouse.down();
    await page.mouse.up();
    await dialog.getByText(`Circular Edge of ${name} (from its face)`).waitFor();
  }
  await orient(page, "Trimetric");
  await settled(page);
  await shot("concentric-from-faces");
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await expectOrigin("pin", /^0,0,-?[\d.]+$/);
  await folder.getByRole("treeitem").filter({ hasText: /^Concentric \(/ }).waitFor();
  await settled(page);
  await shot("concentric-made");
}
