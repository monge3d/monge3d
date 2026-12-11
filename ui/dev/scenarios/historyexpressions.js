// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { check, field, more, okAndWait, settled } from "./helpers.js";

/**
 * Expressions seen from the history: a unit glued to a number is refused with the notation to use,
 * Escape on the menu of a field closes the menu only, the table says which feature owns each p<n>,
 * the Details show a formula, and the user's expressions have their node in the Part Navigator.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function historyexpressions(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const history = navigator.getByRole("list", { name: "Model History" });
  const row = (/** @type {string} */ name) => history.getByText(name, { exact: true });
  const expressions = page.getByRole("dialog", { name: "Expressions" });
  const create = async (/** @type {string} */ name, /** @type {string} */ formula) => {
    await expressions.getByLabel("New expression name").fill(name);
    await expressions.getByLabel("New expression formula").fill(formula);
    await expressions.getByRole("button", { name: "Create", exact: true }).click();
    await page.waitForTimeout(300);
  };
  const close = async () => {
    await expressions.getByRole("button", { name: "Close", exact: true }).last().click();
    await page.getByRole("tab", { name: "Home", exact: true }).click();
  };
  await navigator.getByText("The part is empty").waitFor({ timeout: 60000 });
  await settled(page);

  await page.keyboard.press("Control+e");
  await expressions.waitFor();
  await create("len", "4in");
  const refused = (await expressions.getByRole("alert").allInnerTexts()).join(" ");
  check(/4\[in\]/.test(refused), `a unit glued to the number is refused without the notation: ${refused}`);
  await create("thickness", "12");
  await create("len2", "100[mm]");
  await shot("units-refused");
  await close();

  // Escape on the menu of a field: the menu closes, the dialog and what was typed stay.
  await more(page, "Block");
  await field(page, "Length (XC)", "len2");
  await field(page, "Height (ZC)", "thickness");
  await page.getByRole("dialog").getByRole("button", { name: "Formula options" }).first().click();
  await page.getByRole("menu", { name: "Formula options" }).waitFor();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  check((await page.getByRole("menu", { name: "Formula options" }).count()) === 0, "Escape does not close the menu of the field");
  check((await page.getByRole("dialog").getByLabel("Length (XC)", { exact: true }).inputValue()) === "len2", "Escape on the menu of a field closed the dialog");
  await okAndWait(page, "Block (1)");

  // The table names the owner of each p<n>; the Details show the formula.
  await page.keyboard.press("Control+e");
  await expressions.waitFor();
  const owners = await expressions.locator('[aria-label^="Source of p"]').allInnerTexts();
  check(owners.some((text) => text === "Block (1) Height (ZC)"), `the p<n> of the block do not say what they drive: ${owners.join(", ")}`);
  await shot("expression-sources");
  await close();
  await row("Block (1)").click();
  const height = await navigator.getByLabel("Height (ZC) expression").innerText();
  check(/=thickness$/.test(height), `the Details do not show the formula of the height: ${height}`);

  // The user's expressions in the Part Navigator.
  const node = navigator.getByLabel("User Expressions");
  await node.getByRole("button").click();
  check((await node.getByText("thickness = 12").count()) === 1 && (await node.getByText(/^len2 = /).count()) === 1, "the user expressions are not listed in the Part Navigator");
  await shot("user-expressions-node");
}
