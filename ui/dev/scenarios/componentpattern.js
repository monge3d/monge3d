// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, hoverUntil, more, okAndWait, settled, unpackAll, typePoint } from "./helpers.js";

/**
 * Pattern Component. A plate and a bolt standing at its corner. From the menu of the bolt in the
 * navigator, Pattern Component takes the bolt; a face of the plate picked in the graphics window gives
 * Direction 1, then the X axis of the list replaces it: 3 bolts 30 apart. The Component Patterns folder
 * shows the pattern and the instances follow it. From the ribbon, a Circular pattern of the same bolt
 * round the vertical axis through the middle of the plate, 6 over a full turn. A double-click on the
 * linear pattern edits it to 4 bolts. The circular pattern is deleted with its instances; Undo brings it
 * back. The linear pattern is deleted with its instances kept, which stay where they were; Undo makes
 * them instances again. The Command Search finds the command.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function componentpattern(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const folder = page.getByRole("tree", { name: "Component Patterns" });
  const dialog = page.getByRole("dialog", { name: "Pattern Component" });
  const count = async () => tree.locator("li[data-component-id]").count();
  const waitCount = async (/** @type {number} */ n) => page.waitForFunction((expected) => document.querySelectorAll('[aria-label="Components"] li[data-component-id]').length === expected, n);
  const origins = async () => (await tree.locator("li[data-pattern]").evaluateAll((each) => each.map((li) => li.getAttribute("data-origin")))).sort().join(" ");
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const saveAs = async (/** @type {string} */ name) => {
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "100");
  await field(page, "Height (ZC)", "10");
  await okAndWait(page, "Block (1)");
  await saveAs("plate");
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await more(page, "Cylinder");
  await field(page, "Diameter", "10");
  await field(page, "Height", "20");
  await typePoint(page, "Specify Point", [null, null, null], page.getByRole("dialog", { name: "Cylinder" }));
  await okAndWait(page, "Cylinder (1)");
  await saveAs("bolt");

  await file(page, "New Assembly");
  await unpackAll(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (const name of ["plate", "bolt"]) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name, exact: true }).click();
    await add.getByLabel("Assembly Location").selectOption("absolute");
    await button(page, "OK").click();
    await add.waitFor({ state: "detached" });
  }
  await waitCount(2);
  const bolt = tree.locator("li[data-component-id]").filter({ has: page.getByRole("checkbox", { name: "Show bolt", exact: true }) }).first();
  // The bolt stands 10 in from the corner, on the plate.
  await bolt.click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  // The Distance arrow stands on the bolt along the vector, its value box following the field.
  await move.getByLabel("Distance").fill("25");
  await page.getByTestId("handle-label").filter({ hasText: "Distance 25" }).waitFor();
  await shot("move-distance-handle");
  await move.getByLabel("Motion").selectOption("angle");
  await move.getByLabel("Angle").fill("30");
  await page.getByTestId("handle-label").filter({ hasText: "Angle 30" }).waitFor();
  await shot("move-angle-handle");
  await move.getByLabel("Motion").selectOption("distance");
  for (const [axis, distance] of [["+X", "10"], ["+Y", "10"], ["+Z", "10"]]) {
    await move.getByLabel("Specify Vector").selectOption(axis);
    await move.getByLabel("Distance").fill(distance);
    await button(page, "Apply").click();
    await settled(page);
  }
  await button(page, "Cancel").click();
  await move.waitFor({ state: "detached" });
  check((await bolt.getAttribute("data-origin")) === "10,10,10", `the bolt should stand at 10,10,10: ${await bolt.getAttribute("data-origin")}`);
  await shot("before");

  // From the menu of the bolt in the navigator: a face of the plate, then the X axis of the list.
  await bolt.click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Pattern Component…" }).click();
  await dialog.getByText("Component bolt").waitFor();
  const on = await hoverUntil(page, /^component:plate:face:\d+$/, 12);
  await page.mouse.click(on.x, on.y);
  await dialog.getByText("Direction 1: Face of plate").waitFor();
  await dialog.getByLabel("Direction 1 Vector").selectOption("+X");
  await dialog.getByText("Direction 1: Specify Vector (face, edge, datum)").waitFor();
  await dialog.getByLabel("Direction 1 Count").fill("3");
  await dialog.getByLabel("Direction 1 Pitch Distance").fill("30");
  await settled(page);
  await shot("linear-dialog");
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await waitCount(4);
  await folder.getByText("Linear Pattern of bolt x 3").waitFor();
  check((await origins()) === "40,10,10 70,10,10", `the instances should stand 30 apart along X: ${await origins()}`);
  await expectStatus(page, "Pattern of bolt, 3 components");
  await settled(page);
  await shot("linear");

  // From the ribbon, the bolt selected: 6 round the vertical axis through the middle of the plate.
  await bolt.click();
  await button(page, "Pattern Component").click();
  await dialog.getByText("Component bolt").waitFor();
  await dialog.getByLabel("Layout").selectOption("circular");
  await dialog.getByLabel("Axis Point X").fill("50");
  await dialog.getByLabel("Axis Point Y").fill("50");
  await dialog.getByLabel("Count").fill("6");
  await settled(page);
  await shot("circular-dialog");
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await waitCount(9);
  await folder.getByText("Circular Pattern of bolt x 6").waitFor();
  check((await origins()).split(" ").includes("90,90,10"), `one bolt should stand opposite the seed: ${await origins()}`);
  await settled(page);
  await shot("circular");

  // A double-click on the linear pattern edits it: 4 bolts.
  await folder.getByText("Linear Pattern of bolt x 3").dblclick();
  const edit = page.getByRole("dialog", { name: "Edit Component Pattern" });
  await edit.waitFor();
  check((await edit.getByLabel("Direction 1 Count").inputValue()) === "3", "the edit should show the count of the pattern");
  await edit.getByLabel("Direction 1 Count").fill("4");
  await button(page, "OK").click();
  await edit.waitFor({ state: "detached" });
  await waitCount(10);
  await folder.getByText("Linear Pattern of bolt x 4").waitFor();
  check((await origins()).split(" ").includes("100,10,10"), `a fourth bolt should stand at the end of the plate: ${await origins()}`);
  await settled(page);
  await shot("edited");

  // The circular pattern deleted with its instances; Undo brings them back.
  await folder.getByText("Circular Pattern of bolt x 6").click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Delete" }).click();
  const ask = page.getByRole("alertdialog", { name: "Delete Component Pattern" });
  await ask.getByText("has 5 instances").waitFor();
  await shot("delete-ask");
  await ask.getByRole("button", { name: "Delete Instances" }).click();
  await waitCount(5);
  check((await folder.getByRole("treeitem").count()) === 1, "one pattern should be left");
  await settled(page);
  await shot("deleted");
  await page.keyboard.press("Control+z");
  await waitCount(10);
  await folder.getByText("Circular Pattern of bolt x 6").waitFor();
  await settled(page);
  await shot("undone");

  // The linear pattern deleted with its instances kept: they stay where they are as ordinary components.
  await folder.getByText("Linear Pattern of bolt x 4").click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Delete" }).click();
  await ask.getByText("has 3 instances").waitFor();
  await ask.getByRole("button", { name: "Keep Instances" }).click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Components"] li[data-pattern]').length === 5);
  check((await count()) === 10, `the instances should stay as components: ${await count()}`);
  check((await folder.getByRole("treeitem").count()) === 1, "only the circular pattern should be left");
  const kept = await tree.locator("li[data-component-id]:not([data-pattern])").evaluateAll((each) => each.map((li) => li.getAttribute("data-origin")).sort().join(" "));
  check(kept.includes("100,10,10") && kept.includes("40,10,10"), `the kept bolts should stand where the pattern put them: ${kept}`);
  await settled(page);
  await shot("kept");
  await page.keyboard.press("Control+z");
  await folder.getByText("Linear Pattern of bolt x 4").waitFor();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Components"] li[data-pattern]').length === 8);

  // From the Command Search.
  const finder = page.getByRole("combobox", { name: "Command Search" });
  await finder.click();
  await finder.fill("component array");
  await page.getByRole("listbox", { name: "Commands found" }).getByRole("option", { name: "Pattern Component" }).first().click();
  await dialog.waitFor();
  await button(page, "Cancel").click();
  await dialog.waitFor({ state: "detached" });
  check((await count()) === 10, `nothing should have changed: ${await count()}`);
}
