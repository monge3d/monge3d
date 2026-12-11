// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, field, file, finishSketch, frames, hoverUntil, more, okAndWait, settled, sketchOn, tab, typeDimension, viewportBox } from "./helpers.js";

/**
 * Work part in a displayed assembly: a plate and a pin, the pin made the work part by a
 * double-click in the Assembly Navigator, the plate drawn dull, the Part Navigator showing the
 * pin's history, a block made in the pin landing where the pin is, the assembly made the work part
 * again by a double-click on the root, the plate made the work part by a double-click in the
 * graphics window, and another tab displayed giving the work part back to the assembly.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function workpart(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const viewport = page.locator('[data-testid="viewport"]');
  const workPart = page.getByLabel("Work Part");
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const block = async (/** @type {string} */ name, /** @type {string[]} */ sizes) => {
    await more(page, "Block");
    await field(page, "Length (XC)", sizes[0]);
    await field(page, "Width (YC)", sizes[1]);
    await field(page, "Height (ZC)", sizes[2]);
    await okAndWait(page, "Block (1)");
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  await block("wpplate", ["60", "40", "10"]);
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block("wppin", ["10", "10", "30"]);

  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (const name of ["wpplate", "wppin"]) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name, exact: true }).last().click();
    await button(page, "OK").click();
    await row(name).waitFor();
  }
  await row("wppin").click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+X");
  await move.getByLabel("Distance").fill("80");
  await button(page, "OK").click();
  // Fit right after OK: it must frame the pin where it went, not where it was.
  await page.keyboard.press("Control+f");
  await expectStatus(page, "wppin moved");
  await settled(page);
  const bounds = async () => (await viewport.getAttribute("data-component-bounds")) ?? "";
  check((await bounds()) === "0,0,0,90,40,30", `the plate and the moved pin should span 0,0,0 to 90,40,30, they span ${await bounds()}`);
  check((await viewport.getAttribute("data-dimmed-components")) === "0", "nothing is dull while the assembly is the work part");
  await shot("assembly-work-part");

  // The pin made the work part by a double-click in the Assembly Navigator.
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await row("wppin").dblclick();
  await expectStatus(page, "wppin is the work part");
  await workPart.getByText("Work Part: wppin").waitFor();
  check((await row("wppin").getAttribute("data-work-part")) === "true", "the pin's row should be marked as the work part");
  check((await page.getByTestId("assembly-root").getAttribute("data-work-part")) === null, "the root is no longer the work part");
  check((await viewport.getAttribute("data-dimmed-components")) === "1", `the plate alone should be dull, ${await viewport.getAttribute("data-dimmed-components")} components are`);
  const selectedTab = page.getByRole("tablist", { name: "Open parts" }).getByRole("tab", { selected: true });
  check(/^wppin in /.test(await selectedTab.innerText()), `the tab should read the work part in the assembly: ${await selectedTab.innerText()}`);
  await settled(page);
  await shot("pin-work-part");

  // MB3 in empty space offers the way back, only while a component is the work part.
  const box = await viewportBox(page);
  const emptySpot = { x: box.x + 24, y: box.y + 24 };
  const popup = page.getByRole("menu", { name: "Context menu" });
  await page.mouse.click(emptySpot.x, emptySpot.y, { button: "right" });
  await popup.getByRole("menuitem", { name: "Work on Displayed Assembly" }).waitFor();
  await shot("background-menu-work-part");
  await popup.getByRole("menuitem", { name: "Work on Displayed Assembly" }).click();
  await expectStatus(page, "The assembly is the work part");
  check((await page.getByTestId("assembly-root").getAttribute("data-work-part")) === "true", "the root should be the work part again");
  await page.mouse.click(emptySpot.x, emptySpot.y, { button: "right" });
  await popup.getByRole("menuitem", { name: "Fit" }).waitFor();
  check((await popup.getByRole("menuitem", { name: "Work on Displayed Assembly" }).count()) === 0, "the entry is absent while the assembly is the work part");
  await shot("background-menu-assembly");
  await page.keyboard.press("Escape");
  await row("wppin").dblclick();
  await expectStatus(page, "wppin is the work part");

  // Emphasize Work Part switched off draws the plate in its colours again.
  await file(page, "Preferences");
  const preferences = page.getByRole("dialog", { name: "Preferences" });
  await preferences.getByLabel("Emphasize Work Part").uncheck();
  check((await viewport.getAttribute("data-dimmed-components")) === "0", "without the emphasis nothing is dull");
  await preferences.getByLabel("Emphasize Work Part").check();
  check((await viewport.getAttribute("data-dimmed-components")) === "1", "the emphasis is back");
  await preferences.getByRole("button", { name: "Close" }).last().click();

  // The Part Navigator shows the pin's history, and a block made now goes into the pin, where the pin is.
  await page.getByRole("tab", { name: "Part Navigator" }).click();
  await parts.getByText("Block (1)", { exact: true }).waitFor();
  await tab(page, "Home");
  await more(page, "Block");
  await field(page, "Length (XC)", "20");
  await field(page, "Width (YC)", "20");
  await field(page, "Height (ZC)", "5");
  await okAndWait(page, "Block (2)");
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-component-bounds") !== "0,0,0,90,40,30");
  check((await bounds()) === "0,0,0,100,40,30", `the block made in the pin should start where the pin is, at x 80: the assembly spans ${await bounds()}`);
  await settled(page);
  await shot("block-in-work-part");

  // A sketch on a face of the pin, drawn where the pin is, and extruded into the pin.
  const pinFace = /^face:([7-9]|[1-9]\d)$/;
  await sketchOn(page, pinFace);
  const face = await viewportBox(page);
  await button(page, "Circle").click();
  await clickAt(page, face.cx, face.cy);
  await page.mouse.move(face.cx + 10, face.cy + 4);
  await frames(page);
  await clickAt(page, face.cx + 14, face.cy);
  await button(page, "Quick Dimension").click();
  await clickAt(page, face.cx + 14, face.cy);
  await clickAt(page, face.cx + 80, face.cy - 60);
  await typeDimension(page, "6");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await shot("sketch-in-work-part");
  await finishSketch(page);
  await parts.getByText("Sketch (3)", { exact: true }).click();
  const beforeExtrude = await bounds();
  await button(page, "Extrude").click();
  await page.getByText("Select Curve (1)").waitFor();
  await page.getByLabel("End Distance").fill("10");
  await page.waitForTimeout(500);
  await shot("extrude-preview-in-work-part");
  await okAndWait(page, "Extrude (4)");
  // The pin, 10 x 10 x 30 and 20 x 20 x 5, gains a cylinder 6 across and 10 long: 5000 + 90 pi.
  await parts.getByTestId("volume").getByText("5282.74").waitFor();
  await page.waitForFunction((was) => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-component-bounds") !== was, beforeExtrude);
  const grown = (await bounds()).split(",").map(Number);
  check(grown[0] === 0 && grown[1] === 0 && grown[2] === 0 && grown[3] >= 100, `the cylinder should be added to the pin, the plate untouched: the assembly spans ${await bounds()}`);
  check(grown[5] === 40 || grown[3] > 100 || grown[4] > 40, `the cylinder, 10 long from a face of the pin, should stand out of the pin: the assembly spans ${await bounds()}`);
  await settled(page);
  await shot("extrude-in-work-part");

  // A change of the assembly made while the pin is the work part, then Undo twice: the move first, then the extrude, as they were made.
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await row("wpplate").click();
  await tab(page, "Assemblies");
  await button(page, "Move Component").click();
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("-Y");
  await move.getByLabel("Distance").fill("50");
  await button(page, "OK").click();
  await expectStatus(page, "wpplate moved");
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-component-bounds")?.split(",")[1] === "-50");
  await page.keyboard.press("Control+z");
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-component-bounds")?.split(",")[1] === "0");
  await page.getByRole("tab", { name: "Part Navigator" }).click();
  await parts.getByText("Extrude (4)", { exact: true }).waitFor();
  await page.keyboard.press("Control+z");
  await parts.getByText("Extrude (4)", { exact: true }).waitFor({ state: "detached" });
  check((await bounds()) === beforeExtrude, `Undo should take the extrude away after the move: the assembly spans ${await bounds()}`);
  await page.keyboard.press("Control+y");
  await parts.getByText("Extrude (4)", { exact: true }).waitFor();
  await settled(page);
  await shot("undo-in-context");
  await tab(page, "Home");

  // Back to the assembly by a double-click on the root of the Assembly Navigator.
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await page.getByTestId("assembly-root").dblclick();
  await expectStatus(page, "The assembly is the work part");
  await workPart.waitFor({ state: "detached" });
  check((await viewport.getAttribute("data-dimmed-components")) === "0", "nothing is dull once the assembly is the work part again");

  // The plate made the work part by a double-click on it in the graphics window.
  const at = await hoverUntil(page, /^face:[1-6]$/);
  await page.mouse.dblclick(at.x, at.y);
  await expectStatus(page, "wpplate is the work part");
  check((await row("wpplate").getAttribute("data-work-part")) === "true", "the plate's row should be marked as the work part");
  await settled(page);
  await shot("plate-work-part");

  // A view section made while the plate is the work part belongs to the assembly displayed: saved with it, listed in its Sections node.
  const sectionDialog = page.getByRole("dialog");
  await tab(page, "View");
  await button(page, "Edit Section").click();
  await sectionDialog.getByLabel("Section name").fill("Assembly cut");
  await sectionDialog.getByRole("button", { name: "Save Section" }).click();
  await page.getByLabel("Assembly Navigator").getByText("Assembly cut").waitFor();
  check((await viewport.getAttribute("data-clip-section")) !== "", "the assembly should be cut by its section");
  await shot("section-with-plate-work-part");
  await sectionDialog.getByRole("button", { name: "OK", exact: true }).click();
  await tab(page, "Home");

  // Another tab displayed and the assembly displayed again: the assembly is its own work part.
  const tabs = page.getByRole("tablist", { name: "Open parts" }).getByRole("tab");
  const assemblyTab = selectedTab;
  const assemblyName = (await assemblyTab.getAttribute("aria-label")) ?? "";
  await tabs.filter({ hasText: "wppin" }).first().click();
  await workPart.waitFor({ state: "detached" });
  await frames(page);
  check((await viewport.getAttribute("data-clip-section")) === "", `another part should show no section, it shows ${await viewport.getAttribute("data-clip-section")}`);
  await shot("other-part-no-section");
  await tabs.filter({ hasText: assemblyName.replace(/\*$/, "") }).first().click();
  await row("wpplate").waitFor();
  check((await row("wpplate").getAttribute("data-work-part")) === null, "the plate should no longer be the work part after another part was displayed");
  check((await viewport.getAttribute("data-dimmed-components")) === "0", "nothing is dull after coming back to the assembly");
  check((await viewport.getAttribute("data-clip-section")) !== "", "the assembly should show its own section again");
  await settled(page);
  await shot("tab-gives-back-work-part");
}
