// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, newFile, okAndWait, pick, settled, typePoint } from "./helpers.js";

/**
 * Assign Materials and Manage Materials: a block given a library aluminium, its mass following;
 * a cylinder apart given a local material created in the dialog; both then given one stainless
 * steel, which a new drawing's title block writes with the mass. The library material assigned is
 * listed among the local ones, read-only; a slow answer shows Measure Body computing and the status
 * line's ring. Manage Materials deletes the local material in use after naming its body, undone.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function materials(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await more(page, "Cylinder");
  await field(page, "Diameter", "20");
  await field(page, "Height", "40");
  await typePoint(page, "Specify Point", ["140", "30", null], dialog);
  await dialog.getByLabel("Boolean", { exact: true }).selectOption("none");
  await okAndWait(page, "Cylinder (2)");
  await button(page, "Fit").click();
  await settled(page);

  /** Measure Body on the body of a face: the mass and the material its Results list. */
  const measureBody = async (/** @type {RegExp} */ face, /** @type {string} */ material) => {
    await page.getByRole("tab", { name: "Analysis" }).click();
    await button(page, "Measure Body").click();
    await pick(page, face);
    const results = page.getByRole("dialog", { name: "Measure Body" }).getByLabel("Results", { exact: true });
    await results.getByText(material, { exact: true }).waitFor();
    const mass = await results.getByText(/ kg$/).first().innerText();
    return { mass: Number.parseFloat(mass), results };
  };
  const closeMeasure = async () => {
    await page.keyboard.press("Escape");
    await page.getByRole("dialog", { name: "Measure Body" }).waitFor({ state: "detached" });
  };

  // Without a material: Default steel, 7830.64 kg/m³.
  const plain = await measureBody(/^face:box:1/, "None");
  check(Math.abs(plain.mass - 192000 * 7.83064e-6) < 1e-4, `the block without material should weigh 1.5035 kg, not ${plain.mass}`);
  check((await page.getByRole("dialog", { name: "Measure Body" }).getByRole("textbox").count()) === 0, "Measure Body no longer types a density or a material");
  await shot("measure-no-material");
  await closeMeasure();

  // Assign Materials, Tools tab: the block, a library aluminium filtered by category.
  await page.getByRole("tab", { name: "Tools" }).click();
  await button(page, "Assign Materials").click();
  const assign = page.getByRole("dialog", { name: "Assign Materials" });
  await assign.getByRole("table", { name: "Materials" }).getByText("Steel S235JR").waitFor();
  // The block, behind the dialog, from the Part Navigator: its feature gives its body.
  await navigator.getByText("Block (1)").click();
  await assign.getByText("Select Body (1)").waitFor();
  await assign.getByLabel("Category").selectOption("Aluminium");
  await assign.getByRole("row", { name: /Aluminium 6061-T6/ }).click();
  await shot("assign-library");
  await assign.getByRole("button", { name: "Apply" }).click();
  await assign.getByRole("row", { name: /Aluminium 6061-T6.*✓/ }).waitFor();
  // The library material assigned is loaded into the part: listed among the local ones, read-only.
  await assign.getByLabel("Material List").selectOption("local");
  const loaded = assign.getByRole("row", { name: /Aluminium 6061-T6 \(library\).*✓/ });
  await loaded.waitFor();
  await loaded.click();
  check(await assign.getByRole("button", { name: "Edit" }).isDisabled(), "a library material loaded into the part is copied, not edited");
  check(await assign.getByRole("button", { name: "Copy" }).isEnabled(), "a library material loaded into the part can be copied");
  await shot("local-list-library");

  // A local material: Create Material, then assigned to the cylinder.
  await assign.getByRole("button", { name: "Create Material" }).click();
  const editor = page.getByRole("dialog", { name: "Isotropic Material" });
  await editor.getByLabel("Material Name").fill("Beech");
  await editor.getByLabel("Category").fill("Wood");
  await editor.getByLabel("Mass Density (RHO)").fill("720");
  await editor.getByLabel("Young's Modulus (E)").fill("14000");
  await shot("create-material");
  await editor.getByRole("button", { name: "OK" }).click();
  await editor.waitFor({ state: "detached" });
  // The new material is listed among the local ones; Apply let the block go.
  check((await assign.getByLabel("Material List").inputValue()) === "local", "a material created should show the local list");
  await assign.getByRole("row", { name: /Beech/ }).click();
  await assign.getByText("Select Body (0)").waitFor();
  await pick(page, /^face:cylinder:2/);
  await assign.getByText("Select Body (1)").waitFor();
  await shot("assign-local");
  await assign.getByRole("button", { name: /OK/ }).click();
  await assign.waitFor({ state: "detached" });

  // While the engine has not answered, Measure Body says it is computing rather than showing values that look final.
  /** @type {(route: import("playwright").Route) => Promise<void>} */
  const slowMeasure = async (route) => {
    if ((route.request().postDataBuffer()?.toString("latin1") ?? "").includes("measure.body")) await page.waitForTimeout(1500);
    await route.continue();
  };
  await page.route("**/engine", slowMeasure);
  await page.getByRole("tab", { name: "Analysis" }).click();
  await button(page, "Measure Body").click();
  await pick(page, /^face:box:1/);
  const measuring = page.getByRole("dialog", { name: "Measure Body" });
  await measuring.getByLabel("Pending").getByText("Computing…").waitFor();
  check(!(await measuring.getByLabel("Results", { exact: true }).isVisible()), "no result is shown while the measure is pending");
  check(await measuring.getByLabel("Material").getByText("Computing…").isVisible(), "the material is pending too");
  await shot("measure-pending");
  await measuring.getByLabel("Results", { exact: true }).getByText("Aluminium 6061-T6", { exact: true }).waitFor();
  check((await measuring.getByLabel("Pending").count()) === 0, "the pending state goes once the result is in");
  await page.unroute("**/engine", slowMeasure);
  await closeMeasure();

  const aluminium = await measureBody(/^face:box:1/, "Aluminium 6061-T6");
  check(Math.abs(aluminium.mass - 192000 * 2700e-9) < 1e-4, `the aluminium block should weigh 0.5184 kg, not ${aluminium.mass}`);
  await shot("measure-aluminium");
  await closeMeasure();
  const beech = await measureBody(/^face:cylinder:2/, "Beech");
  check(Math.abs(beech.mass - Math.PI * 100 * 40 * 720e-9) < 1e-5, `the beech cylinder should weigh 0.00905 kg, not ${beech.mass}`);
  await closeMeasure();

  // Manage Materials deletes a local material in use once the bodies that hold it are named; Undo brings it back.
  await page.getByRole("tab", { name: "Tools" }).click();
  await button(page, "Manage Materials").click();
  const manage = page.getByRole("dialog", { name: "Manage Materials" });
  await manage.getByLabel("Material List").selectOption("local");
  await manage.getByRole("row", { name: /Beech.*✓/ }).click();
  await manage.getByRole("button", { name: "Delete", exact: true }).click();
  const asked = page.getByRole("alertdialog", { name: "Delete Material" });
  await asked.getByLabel("Material users").getByText(/Cylinder/).waitFor();
  check(!(await asked.getByLabel("Material users").getByText(/Block/).isVisible()), "the block, in aluminium, does not hold Beech");
  await shot("delete-in-use");
  await asked.getByRole("button", { name: "Delete", exact: true }).click();
  await asked.waitFor({ state: "detached" });
  await manage.getByRole("row", { name: /Beech/ }).waitFor({ state: "detached" });
  await shot("deleted-in-use");
  await manage.getByRole("button", { name: "Close", exact: true }).last().click();
  await manage.waitFor({ state: "detached" });
  await measureBody(/^face:cylinder:2/, "None");
  await closeMeasure();
  await button(page, "Undo").click();
  await settled(page);
  await page.waitForTimeout(500);
  await measureBody(/^face:cylinder:2/, "Beech");
  await closeMeasure();

  // Undo takes the cylinder's material back.
  await button(page, "Undo").click();
  await settled(page);
  await page.waitForTimeout(500);
  await measureBody(/^face:cylinder:2/, "None");
  await closeMeasure();

  // All Bodies in Work Part, one stainless steel: the title block of a new drawing writes it with the mass.
  await page.getByRole("tab", { name: "Tools" }).click();
  await button(page, "Assign Materials").click();
  await assign.getByLabel("Type").selectOption("all");
  await assign.getByLabel("Search Materials").fill("316L");
  await assign.getByRole("row", { name: /316L/ }).click();
  // The engine busy: the status line turns a ring beside "Working…".
  /** @type {(route: import("playwright").Route) => Promise<void>} */
  const slowAssign = async (route) => {
    if ((route.request().postDataBuffer()?.toString("latin1") ?? "").includes("material.assign")) await page.waitForTimeout(1500);
    await route.continue();
  };
  await page.route("**/engine", slowAssign);
  await assign.getByRole("button", { name: /OK/ }).click();
  const statusLine = page.getByRole("status");
  await statusLine.getByText("Working…").waitFor();
  check((await statusLine.locator("[data-spinner]").count()) === 1, "the status line shows a ring while the engine works");
  await shot("status-working");
  await assign.waitFor({ state: "detached" });
  await page.unroute("**/engine", slowAssign);
  check((await statusLine.locator("[data-spinner]").count()) === 0, "the ring goes with the work");
  await shot("all-stainless");

  await newFile(page, "A3 - Size", "Drawing");
  const sheet = page.getByTestId("drawing-sheet");
  await sheet.waitFor();
  const frameText = (/** @type {RegExp} */ text) => sheet.locator('[aria-label="Frame"] text').filter({ hasText: text });
  await frameText(/316L/).first().waitFor({ state: "attached" });
  const expectedMass = (192000 + Math.PI * 100 * 40) * 8000e-9;
  const massTexts = await frameText(/kg/).allTextContents();
  check(massTexts.some((text) => Math.abs(Number.parseFloat(text) - expectedMass) < 0.01), `the title block mass should be ${expectedMass.toFixed(3)} kg: ${massTexts.join(", ")}`);
  const box = await sheet.locator('[aria-label="Frame"] text').filter({ hasText: /316L/ }).first().boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let index = 0; index < 3; index++) await page.mouse.wheel(0, -120);
    await page.waitForTimeout(400);
  }
  await shot("title-block-material");
}
