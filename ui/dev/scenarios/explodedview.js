// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, expectStatus, field, file, more, okAndWait, settled } from "./helpers.js";

/**
 * Exploded views: a cap set on a base in an assembly; a new explosion, Auto-explode along Z, the cap
 * moved further by Edit Explosion; the view switched to the assembly as it is and back, Undo and Redo of
 * the move; the cap unexploded, then auto-exploded alone; Edit Explosion closed by a change of the view;
 * Move Component leaving the explosion; the assembly saved and opened again, its explosion chosen in the list; Delete Explosion
 * refusing the explosion shown, then deleting it.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function explodedview(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const attribute = async (/** @type {string} */ name, /** @type {string} */ key) => (await row(name).getAttribute(key)) ?? "";
  /** Where the component is, and where the view draws it ("" without an explosion). */
  const expectPlaces = async (/** @type {string} */ name, /** @type {string} */ at, /** @type {string} */ drawn) => {
    await page
      .waitForFunction(
        ([label, origin, value]) => [...document.querySelectorAll('[role="tree"] li[data-component-id]')].some((each) => each.textContent?.includes(label) && each.getAttribute("data-origin") === origin && (each.getAttribute("data-drawn-origin") ?? "") === value),
        [name, at, drawn],
        { timeout: 8000 },
      )
      .catch(() => undefined);
    check((await attribute(name, "data-origin")) === at, `${name} should be at ${at}, it is at ${await attribute(name, "data-origin")}`);
    check((await attribute(name, "data-drawn-origin")) === drawn, `${name} should be drawn at "${drawn}", it is drawn at "${await attribute(name, "data-drawn-origin")}"`);
  };
  const exploded = async (/** @type {string} */ item) => {
    await button(page, "Exploded Views").click();
    await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: item }).click();
  };
  const workView = () => page.getByLabel("Work View Explosion");
  const saveAs = async (/** @type {string} */ name) => {
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    return saved;
  };
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  for (const [name, length, width, height] of [
    ["base", "120", "80", "20"],
    ["cap", "40", "40", "30"],
  ]) {
    if (name !== "base") {
      await file(page, "New");
      await parts.getByText("The part is empty").waitFor();
    }
    await more(page, "Block");
    await field(page, "Length (XC)", length);
    await field(page, "Width (YC)", width);
    await field(page, "Height (ZC)", height);
    await okAndWait(page, "Block (1)");
    await (await saveAs(name)).path();
  }

  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  for (const name of ["base", "cap"]) {
    await button(page, "Add Component").click();
    await page.getByRole("dialog", { name: "Add Component" }).getByRole("option", { name }).click();
    await button(page, "OK").click();
    await row(name).waitFor();
  }
  await row("cap").click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+Z");
  await move.getByLabel("Distance").fill("20");
  await button(page, "OK").click();
  await expectPlaces("cap", "0,0,20", "");
  check(await workView().isDisabled(), "Work View Explosion should wait for an explosion");

  // New Explosion: nothing moves, the view shows it.
  await exploded("New Explosion");
  const creating = page.getByRole("dialog", { name: "New Explosion" });
  check((await creating.getByLabel("Explosion name").inputValue()) === "Explosion 1", "the first explosion should be proposed as Explosion 1");
  await button(page, "OK").click();
  await expectStatus(page, "Explosion 1 created: the view shows it");
  check((await workView().locator("option:checked").textContent()) === "Explosion 1", "the view should show Explosion 1");
  await expectPlaces("cap", "0,0,20", "0,0,20");

  // Auto-explode with nothing selected: every component, along Z, 50 apart; the base stays.
  await page.keyboard.press("Escape");
  await exploded("Auto-explode Components");
  const auto = page.getByRole("dialog", { name: "Auto-explode Components" });
  await auto.getByText("None selected: all").waitFor();
  await auto.getByLabel("Distance").fill("50");
  await auto.getByLabel("Direction").selectOption("+Z");
  await button(page, "OK").click();
  await expectStatus(page, "Every component exploded");
  await expectPlaces("cap", "0,0,20", "0,0,70");
  await expectPlaces("base", "0,0,0", "0,0,0");
  await settled(page);
  await shot("auto-exploded");

  // Edit Explosion from the menu of the cap: the handles at the cap where it is drawn, then a distance along X.
  await row("cap").click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Edit Explosion…" }).click();
  const edit = page.getByRole("dialog", { name: "Edit Explosion" });
  await edit.waitFor();
  check((await edit.getByLabel("Motion").locator("option").allTextContents()).join(",") === "Dynamic,Distance,Angle,Delta XYZ", "Edit Explosion should offer Dynamic, Distance, Angle and Delta XYZ only");
  await settled(page);
  await shot("edit-explosion-handles");
  await edit.getByLabel("Motion").selectOption("distance");
  await edit.getByLabel("Specify Vector").selectOption("+X");
  await edit.getByLabel("Distance").fill("60");
  await button(page, "OK").click();
  await expectStatus(page, "cap moved in the explosion");
  await expectPlaces("cap", "0,0,20", "60,0,70");
  await settled(page);
  await shot("cap-moved-in-explosion");

  // (No Explosion): the assembly as it is; then the explosion again.
  await workView().selectOption({ label: "(No Explosion)" });
  await expectStatus(page, "The view shows (No Explosion)");
  await expectPlaces("cap", "0,0,20", "");
  await settled(page);
  await shot("no-explosion");
  await workView().selectOption({ label: "Explosion 1" });
  await expectPlaces("cap", "0,0,20", "60,0,70");

  // Undo takes the move in the explosion back, Redo gives it again.
  const border = page.getByRole("toolbar", { name: "Top Border Bar" });
  await border.getByRole("button", { name: "Undo" }).click();
  await expectPlaces("cap", "0,0,20", "0,0,70");
  await border.getByRole("button", { name: "Redo" }).click();
  await expectPlaces("cap", "0,0,20", "60,0,70");

  // Unexplode Component on the cap selected: drawn where it is again.
  await row("cap").click();
  await exploded("Unexplode Component");
  await button(page, "OK").click();
  await expectStatus(page, "cap drawn where they are");
  await expectPlaces("cap", "0,0,20", "0,0,20");

  // Auto-explode of the selection only: the cap leaves the middle of its own box along Z; the base stays.
  await row("cap").click();
  await exploded("Auto-explode Components");
  await page.getByRole("dialog", { name: "Auto-explode Components" }).getByLabel("Distance").fill("30");
  await button(page, "OK").click();
  await expectStatus(page, "cap exploded");
  await expectPlaces("cap", "0,0,20", "0,0,50");
  await expectPlaces("base", "0,0,0", "0,0,0");

  // Edit Explosion closes once the view no longer shows its explosion.
  await row("cap").click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Edit Explosion…" }).click();
  await edit.waitFor();
  await workView().selectOption({ label: "(No Explosion)" });
  await edit.waitFor({ state: "detached" });
  await workView().selectOption({ label: "Explosion 1" });
  await expectPlaces("cap", "0,0,20", "0,0,50");

  // Move Component places components where they are: the view leaves the explosion.
  await button(page, "Move Component").click();
  await expectStatus(page, "Move Component works where the components are: the view shows (No Explosion)");
  await expectPlaces("cap", "0,0,20", "");
  await settled(page);
  await shot("move-leaves-explosion");
  await button(page, "Cancel").click();
  await workView().selectOption({ label: "Explosion 1" });
  await expectPlaces("cap", "0,0,20", "0,0,50");

  // Saved with the assembly, and there again once the file is opened.
  const saved = await saveAs("exploded");
  await expectStatus(page, "Assembly saved as exploded.mprt");
  const content = await readFile((await saved.path()) ?? "", "utf8");
  check(content.includes('"Explosion 1"'), "the assembly file should hold its explosion");
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("Part file").setInputFiles({ name: "exploded.mprt", mimeType: "application/json", buffer: Buffer.from(content) });
  await page.getByRole("alertdialog", { name: "Open" }).getByRole("button", { name: "Replace" }).click();
  await page.getByRole("tablist", { name: "Open parts" }).getByRole("tab", { name: "exploded" }).waitFor();
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await row("cap").waitFor();
  await workView().selectOption({ label: "Explosion 1" });
  await expectPlaces("cap", "0,0,20", "0,0,50");
  await settled(page);
  await shot("reopened-exploded");

  // Delete Explosion keeps the explosion shown; once the view shows the assembly, it goes.
  await exploded("Delete Explosion");
  const deleting = page.getByRole("dialog", { name: "Delete Explosion" });
  await deleting.getByRole("option", { name: /Explosion 1/ }).click();
  await deleting.getByText(/The explosion the view shows cannot be deleted/).waitFor();
  check(await button(page, "OK").isDisabled(), "OK should wait while the explosion is shown");
  await shot("delete-refused");
  await workView().selectOption({ label: "(No Explosion)" });
  await deleting.getByRole("option", { name: /Explosion 1/ }).click();
  await button(page, "OK").click();
  await expectStatus(page, "Explosion 1 deleted");
  check(await workView().isDisabled(), "Work View Explosion should have nothing to list");
}
