// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, hoverUntil, more, okAndWait, orient, settled, unpackAll, viewportBox, typePoint } from "./helpers.js";

/**
 * Component Properties. Two components of one pin, 50 apart. The menu of a pin in the graphics window opens
 * the dialog on it: an empty name is refused with a line, a new name is applied. From the Assembly Navigator
 * the second pin cannot take the name of the first. The first pin is given a colour, a translucency and
 * Reference Only, which the dialog shows again when reopened from the Command Search; it is suppressed from
 * the Parameters tab, then unsuppressed, and the Weight tab gives its volume.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function componentproperties(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const rows = (/** @type {string} */ name) => tree.locator("li[data-component-id]").filter({ has: page.getByRole("checkbox", { name: `Show ${name}`, exact: true }) });
  const dialog = page.getByRole("dialog", { name: "Component Properties" });
  const tabOf = (/** @type {string} */ name) => dialog.getByRole("tab", { name, exact: true });
  const names = async () => (await tree.locator("li[data-component-id] input[type=checkbox]").evaluateAll((each) => each.map((box) => box.getAttribute("aria-label")?.slice(5)))).sort().join(",");
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Cylinder");
  await field(page, "Diameter", "10");
  await field(page, "Height", "30");
  await typePoint(page, "Specify Point", [null, null, null], page.getByRole("dialog", { name: "Cylinder" }));
  await okAndWait(page, "Cylinder (1)");
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("cppin");
  const saved = page.waitForEvent("download");
  await button(page, "OK").click();
  await saved;

  await file(page, "New Assembly");
  await unpackAll(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (let added = 0; added < 2; added++) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name: "cppin", exact: true }).click();
    await add.getByLabel("Assembly Location").selectOption("absolute");
    await button(page, "OK").click();
    await add.waitFor({ state: "detached" });
  }
  await page.waitForFunction(() => document.querySelectorAll("li[data-component-id]").length === 2);
  await rows("cppin").nth(1).click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+X");
  await move.getByLabel("Distance").fill("50");
  await button(page, "OK").click();
  await move.waitFor({ state: "detached" });
  await page.waitForFunction(() => [...document.querySelectorAll("li[data-component-id]")].some((li) => li.getAttribute("data-origin") === "50,0,0"));
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await settled(page);

  // From the menu of the first pin in the graphics window: an empty name is refused, a new one applied.
  const on = await hoverUntil(page, /^component:cppin:face:\d+$/, 12);
  await page.mouse.click(on.x, on.y, { button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Properties" }).click();
  await dialog.waitFor();
  const name = dialog.getByLabel("Component Name");
  check((await name.inputValue()) === "cppin", `the dialog should show the name cppin: ${await name.inputValue()}`);
  check((await dialog.getByLabel("Part Name").textContent()) === "cppin", "the part name should be cppin");
  await name.fill("");
  await dialog.getByText("Enter a component name").waitFor();
  check(await dialog.getByRole("button", { name: "OK" }).isDisabled(), "OK should be unavailable with an empty name");
  await name.fill("left pin");
  await settled(page);
  await shot("general");
  await dialog.getByRole("button", { name: "Apply" }).click();
  await page.waitForFunction(() => document.querySelectorAll('li[data-component-id] input[aria-label="Show left pin"]').length === 1);
  check((await names()) === "cppin,left pin", `one pin should be renamed: ${await names()}`);
  await button(page, "Cancel").click();
  await dialog.waitFor({ state: "detached" });

  // From the Assembly Navigator, the second pin cannot take the name of the first.
  await rows("cppin").click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Properties" }).click();
  await dialog.waitFor();
  await dialog.getByLabel("Component Name").fill("LEFT PIN");
  await dialog.getByText("Another component of this assembly is called left pin: choose another name").waitFor();
  await button(page, "Cancel").click();
  await dialog.waitFor({ state: "detached" });

  // Colour, translucency and Reference Only of the first pin, as one change.
  await rows("left pin").click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Properties" }).click();
  await tabOf("Assembly").click();
  await dialog.getByRole("checkbox", { name: "Reference Only" }).check();
  await dialog.getByRole("checkbox", { name: "Color Override" }).check();
  await dialog.getByLabel("Override Color").fill("#d03030");
  await dialog.getByLabel("Translucency").fill("30");
  await settled(page);
  await shot("assembly-tab");
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await page.waitForFunction(() => /Properties of left pin changed/.test(document.body.textContent ?? ""));
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width - 40, box.y + box.height - 40);
  await settled(page);
  await shot("coloured");

  // Reopened from the Command Search with the pin selected: the dialog shows what was stored.
  await rows("left pin").click();
  const finder = page.getByRole("combobox", { name: "Command Search" });
  await finder.click();
  await finder.fill("reference only");
  await page.getByRole("listbox", { name: "Commands found" }).getByRole("option", { name: "Component Properties" }).first().click();
  await dialog.waitFor();
  await tabOf("Assembly").click();
  check(await dialog.getByRole("checkbox", { name: "Reference Only" }).isChecked(), "Reference Only should be stored");
  check((await dialog.getByLabel("Override Color").inputValue()) === "#d03030", `the colour should be stored: ${await dialog.getByLabel("Override Color").inputValue()}`);
  check((await dialog.getByLabel("Translucency").inputValue()) === "30", "the translucency should be stored");

  // Suppressed from the Parameters tab, then unsuppressed.
  await tabOf("Parameters").click();
  await dialog.getByLabel("Suppression State").selectOption("always");
  await dialog.getByRole("button", { name: "Apply" }).click();
  await page.waitForFunction(() => document.querySelector('li[data-component-id] input[aria-label="Show left pin"]')?.hasAttribute("disabled") === true);
  await tabOf("Weight").click();
  await dialog.getByText("A suppressed component is left out of the assembly").waitFor();
  await settled(page);
  await shot("suppressed");
  await tabOf("Parameters").click();
  await dialog.getByLabel("Suppression State").selectOption("never");
  await dialog.getByRole("button", { name: "Apply" }).click();
  await page.waitForFunction(() => document.querySelector('li[data-component-id] input[aria-label="Show left pin"]')?.hasAttribute("disabled") === false);

  // The Weight tab: the pin is 10 across and 30 high.
  await tabOf("Weight").click();
  const volume = dialog.getByLabel("Volume");
  await volume.waitFor();
  const measured = Number((await volume.textContent())?.split(" ")[0]);
  check(Math.abs(measured - 2356.1945) < 0.5, `the volume should be about 2356.19 mm³: ${measured}`);
  await tabOf("Part File").click();
  check((await dialog.getByLabel("Units").textContent()) === "Millimeters", "the units should be millimetres");
  await tabOf("Weight").click();
  await settled(page);
  await shot("weight");
  await button(page, "Cancel").click();
  await dialog.waitFor({ state: "detached" });
}
