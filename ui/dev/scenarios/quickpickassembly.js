// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, expectStatus, field, file, frames, hoverUntil, more, okAndWait, orient, settled, typePoint } from "./helpers.js";

/**
 * QuickPick in a nested assembly: a disc and a subassembly holding a pin and a cap, seen from the
 * top. Resting over the pin lists the pin, its subassembly and the geometry under the cursor, each named with its
 * owner; the Components button keeps only the components; hovering the subassembly highlights all
 * of it; choosing the pin selects it alone, and the Assembly Navigator follows. Move Component takes
 * the subassembly for a click on the pin; in Assembly Constraints the list holds only faces and edges. A
 * right-click on the nested row of the navigator opens the menu of that component, without the
 * edits that belong to its parent assembly; Hide and Delete say so and keep it selected.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function quickpickassembly(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: new RegExp(`^\\s*${name}\\b`) });
  const quickPick = page.getByRole("dialog", { name: "Pick List" });
  const rows = quickPick.getByRole("listitem");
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
  await settled(page);

  /** Rests over the pin until the cursor tells several objects are there, then opens QuickPick. */
  const hoverComponent = () => page.locator('[data-testid="viewport"]').getAttribute("data-hover-component");
  const openOverPin = async (what = "face") => {
    // The probe names the top-level component; the pin is the part of the subassembly nearest the centre.
    let at = await hoverUntil(page, /^component:sub:face:/, 8);
    // Its rim: outwards from the face, pixel by pixel, until an edge is under the cursor.
    for (let step = 0; what === "edge" && step < 80 && !/:edge:/.test((await hoverComponent()) ?? ""); step++) {
      at = { x: at.x + 1, y: at.y };
      await page.mouse.move(at.x, at.y);
      await frames(page);
    }
    check(new RegExp(`^sub:${what}:`).test((await hoverComponent()) ?? ""), `a ${what} of the pin should be under the cursor, not ${await hoverComponent()}`);
    await expectCue(page, "Several objects are here");
    await clickAt(page, at.x, at.y);
    await quickPick.waitFor();
    return at;
  };
  const listed = async () => (await rows.allInnerTexts()).map((text) => text.replace(/^\d+\s*/, "").trim());

  // Plain selection: every level of the assembly path, then the geometry under the cursor.
  await openOverPin();
  const all = await listed();
  check(all[0] === "Component pin (component of sub)", `the pin should come first, named with its subassembly: ${all.join(" | ")}`);
  check(all.includes("Component sub"), `the subassembly should be listed: ${all.join(" | ")}`);
  check(all.some((text) => /^Face( of .+)? in pin \(component of sub\)$/.test(text)), `a face of the pin should be named with its owner: ${all.join(" | ")}`);
  await shot("list");

  await quickPick.getByRole("button", { name: "Components", exact: true }).click();
  const components = await listed();
  check(components.length === 2 && components.every((text) => text.startsWith("Component ")), `the Components button should keep only components: ${components.join(" | ")}`);
  await quickPick.getByRole("button", { name: "Body Objects", exact: true }).click();
  const geometry = await listed();
  check(geometry.length > 0 && geometry.every((text) => /^(Face|Edge|Vertex)\b/.test(text)), `Body Objects should keep only faces, edges and vertices: ${geometry.join(" | ")}`);
  await quickPick.getByRole("button", { name: "All Objects", exact: true }).click();

  // Hovering the subassembly row highlights the whole of it, pin and cap.
  await quickPick.getByRole("button", { name: /Component sub$/ }).hover();
  await frames(page);
  await shot("hover-subassembly");

  await quickPick.getByRole("button", { name: /Component pin \(component of sub\)$/ }).click();
  await quickPick.waitFor({ state: "detached" });
  await expectStatus(page, "Component pin (component of sub)");
  check((await row("pin").getAttribute("aria-selected")) === "true", "the Assembly Navigator should select the nested pin");
  check((await row("sub").getAttribute("aria-selected")) === "false", "the subassembly should not be selected with its pin");
  await frames(page);
  await shot("pin-chosen");
  await page.keyboard.press("Escape");

  // Move Component: its first step takes the components of the displayed assembly only, so a click
  // on the pin, which offers nothing else to choose from, gives its subassembly.
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.waitFor();
  const onPin = await hoverUntil(page, /^component:sub:face:/, 8);
  await clickAt(page, onPin.x, onPin.y);
  await move.getByText("Select Components (1)").waitFor();
  check(!(await quickPick.isVisible()), "with one component to take, Move Component should not open Pick List");
  await frames(page);
  await shot("move-takes-subassembly");
  await button(page, "Cancel").click();
  await move.waitFor({ state: "detached" });

  // Assembly Constraints, Touch Align: faces and edges of the components, no component.
  await button(page, "Assembly Constraints").click();
  const constraints = page.getByRole("dialog", { name: "Assembly Constraints" });
  await constraints.waitFor();
  await openOverPin("edge");
  const objects = await listed();
  check(objects.length > 0 && objects.every((text) => !text.startsWith("Component ")), `Touch Align should list geometry only: ${objects.join(" | ")}`);
  await shot("constraint-step");
  const face = objects.find((text) => /^Face( of .+)? in pin \(component of sub\)$/.test(text));
  check(face !== undefined, `a face of the nested pin should be offered: ${objects.join(" | ")}`);
  await quickPick.getByRole("button", { name: face, exact: false }).first().click();
  await quickPick.waitFor({ state: "detached" });
  // The dialog names the object by the component of the displayed assembly that holds it.
  await constraints.getByText("Face of sub (1)").waitFor();
  await button(page, "Cancel").click();
  await constraints.waitFor({ state: "detached" });

  // A right-click on the nested row: its own menu, the edits of its parent assembly disabled.
  await row("pin").click({ button: "right" });
  await menu.waitFor();
  check((await row("pin").getAttribute("aria-selected")) === "true", "the right-click should select the nested pin");
  const entries = await menu.getByRole("menuitem").allInnerTexts();
  check(entries.some((text) => /Make Work Part/.test(text)), `the nested menu should offer Make Work Part: ${entries.join(" | ")}`);
  for (const name of ["Delete", "Move…", "Rename"]) check(await menu.getByRole("menuitem", { name, exact: true }).isDisabled(), `${name} edits the parent assembly and should be disabled on the nested pin`);
  await shot("nested-menu");
  await page.keyboard.press("Escape");
  await row("cap").click();
  check((await row("cap").getAttribute("aria-selected")) === "true" && (await row("pin").getAttribute("aria-selected")) === "false", "a click on a nested row should select it alone");

  // Ctrl+B hides a nested component from here; Delete leaves it to its parent assembly and keeps it selected.
  await page.locator('[data-testid="viewport"]').hover({ position: { x: 20, y: 20 } });
  await page.keyboard.press("Control+b");
  await expectStatus(page, "cap (component of sub) hidden");
  check(!(await row("cap").locator("input[type=checkbox]").isChecked()), "Ctrl+B should hide the nested cap");
  await row("cap").click();
  await page.locator('[data-testid="viewport"]').hover({ position: { x: 20, y: 20 } });
  await page.keyboard.press("Delete");
  await expectStatus(page, "cap (component of sub): edited in sub; open that assembly to change it");
  check((await row("cap").getAttribute("aria-selected")) === "true", "Delete should keep the nested cap selected");
  check((await tree.getByRole("treeitem").count()) === 4, "Delete should remove nothing");
}
