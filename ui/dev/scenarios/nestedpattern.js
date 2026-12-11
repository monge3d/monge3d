// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, more, okAndWait, orient, settled, tab, unpackAll, typePoint } from "./helpers.js";

/**
 * A pattern of a pattern. A bolt 40 along X; a linear pattern makes a row of 3, 30 apart. An instance of
 * the row picked for Pattern Component carries the whole row (Repeat): 4 round the vertical axis make 12
 * bolts, and the Component Patterns folder names the circular pattern after the row. The row edited to 4
 * bolts: every quarter turn takes the new one. Deleting the row asks, saying for each button what goes with it
 * and how many components are deleted or kept; Undo brings both back.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function nestedpattern(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const folder = page.getByRole("tree", { name: "Component Patterns" });
  const dialog = page.getByRole("dialog", { name: "Pattern Component" });
  const waitCount = async (/** @type {number} */ n) => page.waitForFunction((expected) => document.querySelectorAll('[aria-label="Components"] li[data-component-id]').length === expected, n);
  const origins = async () => (await tree.locator("li[data-component-id]").evaluateAll((each) => each.map((li) => li.getAttribute("data-origin")))).sort();
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Cylinder");
  await field(page, "Diameter", "10");
  await field(page, "Height", "20");
  await typePoint(page, "Specify Point", [null, null, null], page.getByRole("dialog", { name: "Cylinder" }));
  await okAndWait(page, "Cylinder (1)");
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("bolt");
  const saved = page.waitForEvent("download");
  await button(page, "OK").click();
  await saved;

  await file(page, "New Assembly");
  await unpackAll(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  await button(page, "Add Component").click();
  await add.getByRole("option", { name: "bolt", exact: true }).click();
  await add.getByLabel("Assembly Location").selectOption("absolute");
  await button(page, "OK").click();
  await add.waitFor({ state: "detached" });
  await waitCount(1);
  const bolt = tree.locator("li[data-component-id]").first();
  await bolt.click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+X");
  await move.getByLabel("Distance").fill("40");
  await button(page, "OK").click();
  await move.waitFor({ state: "detached" });
  await settled(page);
  check((await bolt.getAttribute("data-origin")) === "40,0,0", `the bolt should stand at 40,0,0: ${await bolt.getAttribute("data-origin")}`);

  // The row: 3 bolts 30 apart along X.
  await bolt.click();
  await button(page, "Pattern Component").click();
  await dialog.getByText("Component bolt").waitFor();
  check((await dialog.getByLabel("Repeat").count()) === 0, "a component of no pattern has nothing to carry");
  await dialog.getByLabel("Direction 1 Count").fill("3");
  await dialog.getByLabel("Direction 1 Pitch Distance").fill("30");
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await waitCount(3);
  await folder.getByText("Linear Pattern of bolt x 3", { exact: true }).waitFor();

  // An instance of the row picked: the whole row is carried, 4 round the vertical axis.
  await tree.locator("li[data-pattern]").first().click();
  await button(page, "Pattern Component").click();
  await dialog.getByText("Component bolt").waitFor();
  const repeat = dialog.getByLabel("Repeat");
  check((await repeat.locator("option:checked").textContent()) === "All of Linear Pattern of bolt x 3", `the row should be carried: ${await repeat.locator("option:checked").textContent()}`);
  await dialog.getByLabel("Layout").selectOption("circular");
  await settled(page);
  await shot("dialog");
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await waitCount(12);
  await expectStatus(page, "Pattern of bolt, 12 components");
  await folder.getByText("Circular Pattern of [Linear Pattern of bolt x 3] x 4").waitFor();
  const ring = await origins();
  for (const at of ["0,40,0", "0,100,0", "-70,0,0", "0,-100,0"]) check(ring.includes(at), `a bolt should stand at ${at}: ${ring.join(" ")}`);
  await page.keyboard.press("Escape");
  await orient(page, "Trimetric");
  await page.getByRole("button", { name: "Fit", exact: true }).click();
  await tab(page, "Assemblies");
  await settled(page);
  await shot("ring");

  // The row edited to 4: every quarter turn takes the new bolt.
  await folder.getByText("Linear Pattern of bolt x 3", { exact: true }).dblclick();
  const edit = page.getByRole("dialog", { name: "Edit Component Pattern" });
  await edit.waitFor();
  await edit.getByLabel("Direction 1 Count").fill("4");
  await button(page, "OK").click();
  await edit.waitFor({ state: "detached" });
  await waitCount(16);
  await folder.getByText("Circular Pattern of [Linear Pattern of bolt x 4] x 4").waitFor();
  const longer = await origins();
  for (const at of ["130,0,0", "0,130,0", "-130,0,0", "0,-130,0"]) check(longer.includes(at), `a bolt should stand at ${at}: ${longer.join(" ")}`);
  await settled(page);
  await shot("edited");

  // Deleting the row names what goes with it; Undo brings both back.
  await page.getByRole("button", { name: "Fit", exact: true }).click();
  await settled(page);
  await shot("fitted");
  await folder.getByText("Linear Pattern of bolt x 4", { exact: true }).click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Delete" }).click();
  const ask = page.getByRole("alertdialog", { name: "Delete Component Pattern" });
  await ask.getByText("Delete Instances deletes Circular Pattern of [Linear Pattern of bolt x 4] x 4, deletes 15 components").waitFor();
  await ask.getByText("Keep Instances deletes Circular Pattern of [Linear Pattern of bolt x 4] x 4, keeps 15 components where they are").waitFor();
  await shot("delete-ask");
  await ask.getByRole("button", { name: "Delete Instances" }).click();
  await waitCount(1);
  check((await folder.count()) === 0, "no pattern should be left");
  await page.keyboard.press("Control+z");
  await waitCount(16);
  await folder.getByText("Circular Pattern of [Linear Pattern of bolt x 4] x 4").waitFor();
  await settled(page);
  await shot("undone");
}
