// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, more, okAndWait, settled, tab } from "./helpers.js";

/**
 * Interpart expressions: a part holding len = 40, and a second part whose expression reads it with
 * Create Interpart Expression and drives the length of a block. len changed in the first part, the
 * block follows; len renamed there, the second part reads the new name, and an undo of the rename takes
 * it back; len deleted there, the expression keeps its last value and shows it out of date. Reading the
 * second part from the first is refused while it has never been saved, then, saved, because neither
 * value would settle.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function interpartexpression(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const expressions = page.getByRole("dialog", { name: "Expressions" });
  const windowTab = (/** @type {RegExp} */ name) => page.locator('[aria-label="Graphics windows"] [role="tab"]').filter({ hasText: name });
  const volume = parts.getByTestId("volume");
  const expectVolume = async (/** @type {string} */ value) => {
    for (let tries = 0; tries < 60 && !(await volume.innerText().catch(() => "")).includes(value); tries++) await page.waitForTimeout(250);
    check((await volume.innerText()).includes(value), `the part should be ${value} mm3, it is ${await volume.innerText()}`);
  };
  const openExpressions = async () => {
    await tab(page, "Tools");
    await button(page, "Expressions").click();
    await expressions.waitFor();
  };
  const closeExpressions = async () => {
    await expressions.getByRole("button", { name: "Close", exact: true }).last().click();
    await expressions.waitFor({ state: "detached" });
    await tab(page, "Home");
  };
  const editCell = async (/** @type {string} */ label, /** @type {string} */ text) => {
    await expressions.getByRole("button", { name: label }).dblclick();
    await expressions.getByRole("textbox", { name: label }).fill(text);
    await expressions.getByRole("textbox", { name: label }).press("Enter");
  };
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  // The first part: len = 40, saved as ipsource.
  await openExpressions();
  await expressions.getByLabel("New expression name").fill("len");
  await expressions.getByLabel("New expression formula").fill("40");
  await expressions.getByRole("button", { name: "Create", exact: true }).click();
  await expressions.getByLabel("Value of len").getByText("40").waitFor();
  await closeExpressions();
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("ipsource");
  const saved = page.waitForEvent("download");
  await button(page, "OK").click();
  await saved;

  // The second part reads it.
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await openExpressions();
  await expressions.getByRole("button", { name: "Create Interpart Expression" }).click();
  await expressions.getByLabel("Source part").selectOption({ label: "ipsource" });
  await expressions.getByLabel("Source expression").selectOption("len");
  check((await expressions.getByLabel("Interpart expression name").inputValue()) === "len", "the new expression should be named after the one it reads");
  await shot("create-interpart-expression");
  await expressions.getByRole("button", { name: "Create", exact: true }).last().click();
  await expressions.getByLabel("Value of len").getByText("40").waitFor();
  check((await expressions.getByRole("button", { name: "Formula of len" }).innerText()) === '"ipsource"::len', "the formula should read len of ipsource");
  await closeExpressions();

  await more(page, "Block");
  await field(page, "Length (XC)", "len");
  await field(page, "Width (YC)", "10");
  await field(page, "Height (ZC)", "10");
  await okAndWait(page, "Block (1)");
  await expectVolume("4000");

  // len changed in ipsource: the block of the second part follows.
  await windowTab(/^ipsource/).click();
  await settled(page);
  await openExpressions();
  await editCell("Formula of len", "60");
  await expressions.getByLabel("Value of len").getByText("60").waitFor();
  await closeExpressions();
  await windowTab(/^model/).click();
  await settled(page);
  await expectVolume("6000");
  await openExpressions();
  await expressions.getByLabel("Value of len").getByText("60").waitFor();
  check((await expressions.getByLabel("Status of len").innerText()) === "", "len should be up to date");
  await shot("source-changed-model-follows");
  await closeExpressions();

  // len renamed in ipsource: the second part follows the new name.
  await windowTab(/^ipsource/).click();
  await settled(page);
  await openExpressions();
  await editCell("Name of len", "length");
  await expressions.getByLabel("Value of length").waitFor();
  // A part never saved has no name a formula can write: it is not renamed behind the back.
  await expressions.getByRole("button", { name: "Create Interpart Expression" }).click();
  await expressions.getByLabel("Source part").selectOption({ label: "model1" });
  await expressions.getByText("has no name a formula can use yet: save it first").waitFor();
  check((await expressions.getByLabel("Interpart expression name").count()) === 0, "an unsaved source should offer no expression to create");
  await shot("unsaved-source-refused");
  await closeExpressions();
  await windowTab(/^model1/).click();
  await settled(page);
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("model1");
  const savedModel = page.waitForEvent("download");
  await button(page, "OK").click();
  await savedModel;
  await windowTab(/^ipsource/).click();
  await settled(page);
  await openExpressions();

  // Reading the second part back from ipsource would make a cycle.
  await expressions.getByRole("button", { name: "Create Interpart Expression" }).click();
  await expressions.getByLabel("Source part").selectOption({ label: "model1" });
  await expressions.getByLabel("Source expression").selectOption("len");
  await expressions.getByLabel("Interpart expression name").fill("back");
  await expressions.getByRole("button", { name: "Create", exact: true }).last().click();
  await expressions.getByText("reads expressions of this part already").waitFor();
  await shot("cycle-refused");
  await closeExpressions();

  await windowTab(/^model1/).click();
  await settled(page);
  await expectVolume("6000");
  await openExpressions();
  await expressions.getByRole("button", { name: "Formula of len" }).filter({ hasText: '"ipsource"::length' }).waitFor();
  check((await expressions.getByLabel("Status of len").innerText()) === "", "len should follow the rename and stay up to date");
  await expressions.getByLabel("Value of len").getByText("60").waitFor();
  await shot("renamed-model-follows");
  await closeExpressions();

  // The rename undone in ipsource: the second part reads len again.
  await windowTab(/^ipsource/).click();
  await settled(page);
  await page.keyboard.press("Control+z");
  await openExpressions();
  await expressions.getByLabel("Value of len", { exact: true }).waitFor();
  await closeExpressions();
  await windowTab(/^model1/).click();
  await settled(page);
  await openExpressions();
  await expressions.getByRole("button", { name: "Formula of len" }).filter({ hasText: /^"ipsource"::len$/ }).waitFor();
  check((await expressions.getByLabel("Status of len").innerText()) === "", "len should be up to date after the undo");
  await shot("rename-undone-model-follows");
  await closeExpressions();

  // len deleted in ipsource: the second part keeps 60 and says it is out of date.
  await windowTab(/^ipsource/).click();
  await settled(page);
  await openExpressions();
  await expressions.getByRole("button", { name: "Delete len", exact: true }).click();
  await expressions.getByLabel("Value of len", { exact: true }).waitFor({ state: "detached" });
  await closeExpressions();
  await windowTab(/^model1/).click();
  await settled(page);
  await expectVolume("6000");
  await openExpressions();
  await expressions.getByLabel("Status of len").getByText("Out of date").waitFor();
  check(((await expressions.getByLabel("Status of len").getAttribute("title")) ?? "").includes("has no expression named len any more"), "the status should say why len is out of date");
  await expressions.getByLabel("Value of len").getByText("60").waitFor();
  await shot("deleted-out-of-date");

  // Given a value of its own, it is up to date again.
  await editCell("Formula of len", "60");
  await expressions.getByLabel("Status of len").getByText("Out of date").waitFor({ state: "detached" });
  await closeExpressions();
  await expectVolume("6000");
}
