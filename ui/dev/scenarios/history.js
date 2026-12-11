// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, expectStatus, field, file, more, okAndWait, pick, settled, typePoint } from "./helpers.js";

/**
 * Expressions driving a part, the Details and Dependencies of the Part Navigator, the current
 * feature and reordering, Mirror Feature, Information, Measure, the display of bodies, and the
 * files: Save As, Export, Import.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function history(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const volume = navigator.getByTestId("volume");
  const dialog = page.getByRole("dialog");
  const menu = page.getByRole("menu", { name: "Context menu" });
  const tab = (/** @type {string} */ name) => page.getByRole("tab", { name }).click();
  const order = async () => (await navigator.getByRole("list", { name: "Model History" }).locator("li button.truncate").allInnerTexts()).join(" | ");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // Expressions: created in the dialog, then used in the fields of a feature.
  await tab("Tools");
  await button(page, "Expressions").click();
  const expressions = page.getByRole("dialog", { name: "Expressions" });
  await expressions.getByLabel("New expression name").fill("h");
  await expressions.getByLabel("New expression formula").fill("40");
  await expressions.getByRole("button", { name: "Create", exact: true }).click();
  await expressions.getByLabel("Value of h").getByText("40").waitFor();
  await expressions.getByLabel("New expression name").fill("w");
  await expressions.getByLabel("New expression formula").fill("h*2 - 20");
  await expressions.getByRole("button", { name: "Create", exact: true }).click();
  await expressions.getByLabel("Value of w").getByText("60").waitFor();
  // A formula that cannot have a value is refused with the reason.
  await expressions.getByLabel("New expression name").fill("bad");
  await expressions.getByLabel("New expression formula").fill("nothing + 1");
  await expressions.getByRole("button", { name: "Create", exact: true }).click();
  await expressions.getByRole("alert").waitFor();
  await shot("expressions");
  await expressions.getByRole("button", { name: "Close", exact: true }).last().click();
  await tab("Home");

  // A field takes a formula and shows what it comes to; "name=formula" creates the expression.
  await more(page, "Block");
  await field(page, "Length (XC)", "len=100");
  await field(page, "Width (YC)", "w");
  await field(page, "Height (ZC)", "h/2 + 20");
  await dialog.getByText("= 40").waitFor();
  await page.waitForTimeout(500);
  await shot("formulas-in-fields");
  await okAndWait(page, "Block (1)");
  await volume.getByText("240000.00").waitFor();

  // Details: the parameters of the selected feature, each with the expression the engine named; a value is edited in place.
  await row("Block (1)").click();
  const details = navigator.getByLabel("Details");
  const lengthShown = (await details.getByRole("button", { name: "Length (XC) expression" }).innerText()).trim();
  check(/^p\d+(=.*)?$/.test(lengthShown), `every value typed in a feature should be an expression named p<n>: ${lengthShown}`);
  const lengthName = lengthShown.split("=")[0];
  await details.getByLabel("Width (YC) value").dblclick();
  await details.getByLabel("Width (YC) value").fill("50");
  await details.getByLabel("Width (YC) value").press("Enter");
  await volume.getByText("200000.00").waitFor();
  await shot("details-edited");
  // The expression column renames the expression; a formula is still typed in the value column.
  await details.getByRole("button", { name: "Width (YC) expression" }).click();
  await details.getByLabel("Name of Width (YC) expression").fill("width");
  await details.getByLabel("Name of Width (YC) expression").press("Enter");
  await details.getByRole("button", { name: "Width (YC) expression" }).getByText("width", { exact: true }).waitFor();
  await details.getByLabel("Width (YC) value").dblclick();
  await details.getByLabel("Width (YC) value").fill("len/4");
  await details.getByLabel("Width (YC) value").press("Enter");
  await volume.getByText("100000.00").waitFor();
  await shot("details-expression-renamed");
  await details.getByLabel("Width (YC) value").dblclick();
  await details.getByLabel("Width (YC) value").fill("50");
  await details.getByLabel("Width (YC) value").press("Enter");
  await volume.getByText("200000.00").waitFor();
  await details.getByRole("button", { name: "Width (YC) expression" }).getByText("width", { exact: true }).waitFor();
  await details.getByRole("button", { name: "Details" }).click();
  await details.getByLabel("Parameters").waitFor({ state: "detached" });
  await shot("details-collapsed");
  await details.getByRole("button", { name: "Details" }).click();

  // Changing an expression drives the part; one in use cannot be deleted.
  await tab("Tools");
  await button(page, "Expressions").click();
  await expressions.getByLabel("Formula of h").dblclick();
  await expressions.getByLabel("Formula of h").fill("60");
  await expressions.getByLabel("Formula of h").press("Enter");
  await volume.getByText("250000.00").waitFor();
  await expressions.getByLabel("Delete h").click();
  await expressions.getByRole("alert").waitFor();
  await shot("expression-in-use");
  await expressions.getByLabel("Name of len").dblclick();
  await expressions.getByLabel("Name of len").fill("length");
  await expressions.getByLabel("Name of len").press("Enter");
  await expressions.getByLabel("Value of length").waitFor();
  // The expression of the Length parameter follows the rename in its formula.
  await expressions.getByLabel(`Formula of ${lengthName}`, { exact: true }).getByText("length", { exact: true }).waitFor();
  await expressions.getByLabel("Show", { exact: true }).selectOption("named");
  check((await expressions.getByLabel(`Formula of ${lengthName}`, { exact: true }).count()) === 0, "Named Expressions should leave out the names the engine gave");
  await expressions.getByLabel("Formula of width").waitFor();
  await expressions.getByLabel("Show", { exact: true }).selectOption("all");
  await expressions.getByRole("button", { name: "Close", exact: true }).last().click();
  await tab("Home");
  await row("Block (1)").click();
  await details.getByRole("button", { name: "Length (XC) expression" }).getByText(`${lengthName}=length`, { exact: true }).waitFor();

  // A pocket near one end, and a blend.
  await more(page, "Cylinder");
  await field(page, "Diameter", "20");
  await field(page, "Height", "h");
  await typePoint(page, "Specify Point", ["25", "25", null], dialog);
  await dialog.getByLabel("Boolean", { exact: true }).selectOption("subtract");
  await okAndWait(page, "Cylinder (2)");
  await button(page, "Edge Blend").click();
  await pick(page, /^edge:edge\(box:1:xmax\|box:1:ymin\)/, 8);
  await okAndWait(page, "Edge Blend (3)");

  // Mirror Feature: the pocket again on the other side of a datum plane in the middle of the block.
  await button(page, "Datum Plane").click();
  await dialog.getByLabel("Type", { exact: true }).selectOption("yczc");
  await field(page, "Distance", "length/2");
  await okAndWait(page, "Datum Plane (4)");
  await more(page, "Mirror Feature");
  await row("Cylinder (2)").click();
  await dialog.getByText("Select Feature (1)").waitFor();
  await pick(page, /^datum:feature:4/, 12);
  await dialog.getByText("Select Plane (1)").waitFor();
  await page.waitForTimeout(500);
  await shot("mirror-feature");
  await okAndWait(page, "Mirror Feature (5)");
  const whole = await volume.innerText();

  // Dependencies of the selected feature.
  await row("Cylinder (2)").click();
  await navigator.getByRole("list", { name: "Children" }).getByText("Mirror Feature (5)").waitFor();
  await navigator.getByRole("list", { name: "Parents" }).getByText("Block (1)").waitFor();
  await shot("dependencies");

  // Make Current Feature: what comes after is inactive, and a new feature is inserted there.
  await row("Cylinder (2)").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Make Current Feature" }).click();
  await navigator.locator('li[data-state="inactive"]').getByText("Mirror Feature (5)").waitFor();
  await navigator.locator('li[aria-current="step"]').getByText("Cylinder (2)").waitFor();
  await button(page, "Chamfer").click();
  await pick(page, /^edge:edge\(box:1:xmin\|box:1:ymin\)/, 8);
  await okAndWait(page, "Chamfer (6)");
  await shot("inserted-after-the-current-feature");
  check((await order()).startsWith("Block (1) | Cylinder (2) | Chamfer (6) | Edge Blend (3)"), `the chamfer should come right after the current feature, the history reads ${await order()}`);
  await navigator.getByLabel("Make Last Feature Current").click();
  await navigator.locator('li[data-state="up to date"]').getByText("Mirror Feature (5)").waitFor();

  // The rollback bar, dragged two rows up, makes the feature above it current; dragged to the
  // bottom, it replays the whole history.
  const replayed = await volume.innerText();
  const featureRow = (/** @type {string} */ name) => navigator.locator("li[data-feature-id]").filter({ hasText: name });
  const bar = navigator.getByRole("separator", { name: "Rollback Bar" }).locator("div").first();
  const barBox = await bar.boundingBox();
  const datumBox = await featureRow("Datum Plane (4)").boundingBox();
  check(barBox !== null && datumBox !== null, "the rollback bar and the rows should be on screen");
  if (barBox && datumBox) {
    await page.mouse.move(barBox.x + barBox.width / 2, barBox.y + barBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(barBox.x + barBox.width / 2, datumBox.y + 2, { steps: 8 });
    await shot("rollback-bar-dragging");
    await page.mouse.up();
  }
  await navigator.locator('li[aria-current="step"]').getByText("Edge Blend (3)").waitFor();
  await navigator.getByRole("img", { name: "Mirror Feature (5) rolled back" }).waitFor();
  await navigator.getByRole("img", { name: "Datum Plane (4) rolled back" }).waitFor();
  check((await navigator.getByLabel("Suppress Edge Blend (3)").count()) === 1, "the current feature keeps its check box");
  check((await volume.innerText()) !== replayed, "rolled back before the mirror, the part should lose the mirrored pocket");
  await page.mouse.move(0, 0);
  await shot("rollback-bar-dropped");
  const rolledBar = await bar.boundingBox();
  const lastBox = await featureRow("Mirror Feature (5)").boundingBox();
  if (rolledBar && lastBox) {
    await page.mouse.move(rolledBar.x + rolledBar.width / 2, rolledBar.y + rolledBar.height / 2);
    await page.mouse.down();
    await page.mouse.move(rolledBar.x + rolledBar.width / 2, lastBox.y + lastBox.height + 12, { steps: 8 });
    await page.mouse.up();
  }
  await navigator.locator('li[data-state="up to date"]').getByText("Mirror Feature (5)").waitFor();
  check((await volume.innerText()) === replayed, `the bar back at the bottom should replay the whole part, the volume reads ${await volume.innerText()}`);

  // Reorder: only where the feature may go is offered, and what the engine refuses is said.
  await row("Chamfer (6)").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Reorder After…" }).click();
  check((await menu.getByRole("menuitem", { name: "Cylinder (2)" }).count()) === 0, "a feature cannot be offered the place where it already is");
  await shot("reorder-after");
  await menu.getByRole("menuitem", { name: "Edge Blend (3)" }).click();
  await expectStatus(page, "Chamfer (6) moved after Edge Blend (3)");
  check((await order()).startsWith("Block (1) | Cylinder (2) | Edge Blend (3) | Chamfer (6)"), `the chamfer should now follow the blend, the history reads ${await order()}`);
  await row("Mirror Feature (5)").click({ button: "right" });
  // The mirror uses the datum plane just before it: there is nowhere earlier it may go.
  check(await menu.getByRole("menuitem", { name: "Reorder Before…" }).isDisabled(), "a feature cannot be moved before one it uses");
  await page.keyboard.press("Escape");

  // Delete names what would go with the feature; Information describes it.
  await row("Cylinder (2)").click();
  await page.keyboard.press("Delete");
  await page.getByRole("alertdialog", { name: "Delete" }).getByRole("listitem").getByText("Mirror Feature (5)", { exact: true }).waitFor();
  await page.getByRole("alertdialog", { name: "Delete" }).getByRole("button", { name: "Cancel" }).click();
  await row("Cylinder (2)").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Information" }).click();
  const information = page.getByRole("dialog", { name: "Information" });
  await information.getByText("Type: Cylinder").waitFor();
  await information.getByText("Children: Mirror Feature (5)").waitFor();
  await shot("information");
  await information.getByRole("button", { name: "Close", exact: true }).last().click();

  // Measure: two opposite faces give their distance and the angle of their normals.
  await tab("Analysis");
  await button(page, "Measure").click();
  await pick(page, /^face:box:1:zmax/);
  const measure = page.getByRole("dialog", { name: "Measure" });
  await measure.getByLabel("Results", { exact: true }).getByText(/mm²$/).waitFor();
  await pick(page, /^face:box:1:xmax/);
  await measure.getByLabel("Results", { exact: true }).getByText("90 deg").waitFor();
  await page.getByRole("status", { name: "Measurement" }).waitFor();
  await shot("measure");
  await page.keyboard.press("Escape");

  // Display: Wireframe with dim hidden edges, a translucent colour, Hide and Show All.
  await tab("View");
  await button(page, "Wireframe with Dim Edges").click();
  await settled(page);
  await shot("wireframe");
  await button(page, "Shaded with Edges").click();
  await page.getByLabel("Type Filter").selectOption("body");
  await pick(page, /^face:box:1:zmax/);
  await expectStatus(page, 'Solid Body "Block (1)"');
  await page.getByRole("group", { name: "Visualization" }).getByRole("button", { name: "Edit Object Display" }).click();
  const display = page.getByRole("dialog", { name: "Edit Object Display" });
  await display.getByLabel("Blue", { exact: true }).click();
  await display.getByLabel("Translucency").fill("50");
  await settled(page);
  await shot("object-display");
  await display.getByRole("button", { name: "Close", exact: true }).last().click();
  // The dialog let the selection go once the colour was changed (decision 242): the body is picked again to hide it.
  await pick(page, /^face:box:1:zmax/);
  await expectStatus(page, 'Solid Body "Block (1)"');
  await page.keyboard.press("Control+b");
  await expectStatus(page, "Hidden");
  await shot("body-hidden");
  await page.keyboard.press("Control+Shift+U");
  await expectStatus(page, "Everything is shown");
  // Multiple Types: Solid Body and Edge ticked; a face is taken as its body, the first of the two that takes it.
  await page.getByLabel("Type Filter").selectOption("multiple");
  const types = page.getByRole("dialog", { name: "Multiple Types" });
  await types.getByLabel("Solid Body").check();
  await types.getByLabel("Edge").check();
  await shot("multiple-types");
  await types.getByRole("button", { name: "OK" }).click();
  await page.waitForFunction(() => /** @type {HTMLSelectElement | null} */ (document.querySelector('[aria-label="Type Filter"]'))?.selectedOptions[0]?.textContent === "Multiple Types");
  await pick(page, /^face:box:1:zmax/);
  await expectStatus(page, 'Solid Body "Block (1)"');
  await shot("multiple-types-body");
  await page.getByLabel("Type Filter").selectOption("none");
  await tab("Home");

  // Files: Save As under a name, Export STL with its options, then the STEP export imported back as a body.
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("bracket");
  const saved = page.waitForEvent("download");
  await button(page, "OK").click();
  check((await saved).suggestedFilename() === "bracket.mprt", "the part was not saved under the name given");
  await expectStatus(page, "Part saved as bracket.mprt");
  await file(page, "Export");
  await menu.getByRole("menuitem", { name: "STL…" }).click();
  const stl = page.getByRole("dialog", { name: "STL Export" });
  await stl.getByLabel("Output File Type").selectOption("text");
  await stl.getByLabel("Chordal Tolerance").fill("0.2");
  await shot("stl-export");
  const exported = page.waitForEvent("download");
  await button(page, "OK").click();
  check((await readFile(await (await exported).path(), "utf8")).startsWith("solid"), "the STL exported as text does not start as a text STL does");
  await file(page, "Export");
  await menu.getByRole("menuitem", { name: "STEP…" }).click();
  const step = page.waitForEvent("download");
  await button(page, "OK").click();
  const stepFile = await (await step).path();
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("STEP file").setInputFiles({ name: "bracket.step", mimeType: "model/step", buffer: await readFile(stepFile) });
  await page.getByRole("dialog", { name: "Import STEP" }).getByRole("button", { name: "OK" }).click();
  await row("Body (7)").waitFor();
  await navigator.getByTestId("bodies").getByText("2", { exact: true }).waitFor();
  await expectStatus(page, "bracket.step imported as a body");
  check(Number.parseFloat(await volume.innerText()) > 1.9 * Number.parseFloat(whole), "the imported body should double the volume of the part");

  // Closing the tab of a part with changes no file holds asks first.
  await page.getByRole("tablist", { name: "Open parts" }).getByRole("tab", { selected: true }).getByRole("button", { name: /^Close / }).click();
  await page.getByRole("alertdialog", { name: "Close" }).getByRole("list", { name: "Files with changes" }).waitFor();
  await page.getByRole("alertdialog", { name: "Close" }).getByRole("button", { name: "Cancel" }).click();
}
