// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, dialogAside, expectStatus, field, file, hoverUntil, more, okAndWait, orient, settled, viewportBox, typePoint } from "./helpers.js";

/**
 * Selection in a nested assembly: a disc and a subassembly holding a pin and a cap, seen from the
 * top. Hovering the pin preselects the pin itself, the lowest component under the cursor, and a click
 * selects it alone. A rectangle round everything under the Component filter selects the disc, the pin
 * and the cap. With the disc as the work part, Assign Materials sets the Type Filter to Component and
 * Solid Body only, on Solid Body: a click on the disc gives its body a material; under Component, a
 * click on the pin gives a material to the body of the pin's part. Closing the dialog gives the Type
 * Filter back.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function assemblyselection(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: new RegExp(`^\\s*${name}\\b`) });
  const selected = async (/** @type {string} */ name) => (await row(name).getAttribute("aria-selected")) === "true";
  const filter = page.getByLabel("Type Filter");
  const menu = page.getByRole("menu", { name: "Context menu" });
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const saveAs = async (/** @type {string} */ name) => {
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  const cylinder = async (/** @type {string} */ name, /** @type {string} */ diameter, /** @type {string} */ height) => {
    await more(page, "Cylinder");
    await field(page, "Diameter", diameter);
    await field(page, "Height", height);
    await typePoint(page, "Specify Point", [null, null, null], page.getByRole("dialog", { name: "Cylinder" }));
    await okAndWait(page, "Cylinder (1)");
    await saveAs(name);
  };
  await cylinder("disc", "80", "10");
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await cylinder("pin", "12", "40");
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await more(page, "Block");
  await field(page, "Length (XC)", "25");
  await field(page, "Width (YC)", "25");
  await field(page, "Height (ZC)", "6");
  await okAndWait(page, "Block (1)");
  await saveAs("cap");

  const add = async (/** @type {string[]} */ names, /** @type {number} */ expected) => {
    await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
    await button(page, "Add Component").click();
    const list = page.getByRole("dialog", { name: "Add Component" }).getByRole("listbox", { name: "Loaded Parts" });
    for (const [index, name] of names.entries()) await list.getByRole("option", { name, exact: true }).first().click({ modifiers: index === 0 ? [] : ["Control"] });
    await button(page, "OK").click();
    await page.waitForFunction((n) => document.querySelectorAll('[role="tree"][aria-label="Components"] [role="treeitem"]').length >= n, expected, { timeout: 20000 });
    await settled(page);
  };
  await file(page, "New Assembly");
  await add(["pin", "cap"], 2);
  await saveAs("sub");
  await file(page, "New Assembly");
  await add(["disc", "sub"], 2);
  await tree.getByRole("button", { name: "Expand sub" }).click();
  await page.waitForFunction(() => document.querySelectorAll('[role="tree"][aria-label="Components"] [role="treeitem"]').length >= 4);
  await row("pin").waitFor();
  await orient(page, "Top");
  await button(page, "Fit").click();
  await settled(page);

  // Preselection: the pin, a component of the subassembly, not the subassembly.
  const onPin = await hoverUntil(page, /^component:sub:face:/, 8);
  await expectStatus(page, "Component pin (component of sub)");
  await shot("preselect-lowest");
  await clickAt(page, onPin.x, onPin.y);
  check(await selected("pin"), "a click on the pin should select the pin");
  check(!(await selected("sub")), "a click on the pin should not select its subassembly");
  await shot("select-lowest");
  await page.keyboard.press("Escape");

  // A rectangle round everything, Type Filter Component: every component it holds, at the lowest level.
  await filter.selectOption("component");
  const box = await viewportBox(page);
  await page.mouse.move(box.x + box.width - 30, box.y + box.height - 30);
  await page.mouse.down();
  await page.mouse.move(box.x + 30, box.y + 30, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  await shot("rectangle-components");
  for (const name of ["disc", "pin", "cap"]) check(await selected(name), `the rectangle should select ${name}`);
  await expectStatus(page, "3 objects selected");
  await page.keyboard.press("Escape");
  await filter.selectOption("none");

  // Assign Materials with the disc as the work part.
  await row("disc").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Make Work Part", exact: true }).click();
  await expectStatus(page, /is the work part$/);
  await settled(page);
  await page.getByRole("tab", { name: "Tools" }).click();
  await button(page, "Assign Materials").click();
  const assign = page.getByRole("dialog", { name: "Assign Materials" });
  await assign.getByRole("table", { name: "Materials" }).getByText("Steel S235JR").waitFor();
  const options = (await filter.locator("option").allInnerTexts()).join("|");
  check(options === "Component|Solid Body", `the Type Filter should offer what the step takes, Component first: ${options}`);
  check((await filter.inputValue()) === "body", "with a component as the work part the step should start on Solid Body");

  // Solid Body: a click on the disc gives its body. The dialog opens over the disc.
  await dialogAside(page, "Assign Materials");
  const onDisc = await hoverUntil(page, /^component:disc:face:/, 12);
  await clickAt(page, onDisc.x, onDisc.y);
  await assign.getByText("Select Body or Component (1)").waitFor();
  await assign.getByRole("row", { name: /Steel S235JR/ }).click();
  await shot("assign-work-part-body");
  await assign.getByRole("button", { name: "Apply" }).click();
  await expectStatus(page, /^Steel S235JR assigned to /);
  await assign.getByRole("row", { name: /Steel S235JR.*✓/ }).waitFor();

  // Component: a click on the pin gives the body of its part.
  await filter.selectOption("component");
  const onPinAgain = await hoverUntil(page, /^component:sub:face:/, 8);
  await clickAt(page, onPinAgain.x, onPinAgain.y);
  await assign.getByText("Select Body or Component (1)").waitFor();
  await assign.getByRole("list", { name: "Bodies" }).getByText(/^pin\b.*: body /).waitFor();
  await assign.getByLabel("Category").selectOption("Aluminium");
  await assign.getByRole("row", { name: /Aluminium 6061-T6/ }).click();
  await shot("assign-component");
  await assign.getByRole("button", { name: "Apply" }).click();
  await expectStatus(page, /^Aluminium 6061-T6 assigned to /);

  await assign.getByRole("button", { name: "Cancel" }).click();
  await assign.waitFor({ state: "detached" });
  check((await filter.inputValue()) === "none", "closing the dialog should give the Type Filter back");
  check((await filter.locator("option").count()) > 2, "closing the dialog should list every type again");
}
