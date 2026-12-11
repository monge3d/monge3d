// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, more, okAndWait, orient, settled, tab, unpackAll } from "./helpers.js";

/**
 * Part families. A block len x 10 x 5 with len = 10 becomes a template: Part Families takes len as a column,
 * three members B10, B20 and B30 and a row of -5 that Verify Part says fails; Create Parts makes the three.
 * In a new assembly, Add Component of the template opens Choose Family Member: picking len = 20 leaves B20,
 * which is added. Made the work part, B20 takes a block; Save asks for another name, and the component shows the new part.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function partfamilies(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const expressions = page.getByRole("dialog", { name: "Expressions" });
  const families = page.getByRole("dialog", { name: "Part Families" });
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  await tab(page, "Tools");
  await button(page, "Expressions").click();
  await expressions.getByLabel("New expression name").fill("len");
  await expressions.getByLabel("New expression formula").fill("10");
  await expressions.getByRole("button", { name: "Create", exact: true }).click();
  await expressions.getByLabel("Value of len").getByText("10").waitFor();
  await expressions.getByRole("button", { name: "Close", exact: true }).last().click();
  await expressions.waitFor({ state: "detached" });
  await tab(page, "Home");
  await more(page, "Block");
  await field(page, "Length (XC)", "len");
  await field(page, "Width (YC)", "10");
  await field(page, "Height (ZC)", "5");
  await okAndWait(page, "Block (1)");
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("fpblock");
  const saved = page.waitForEvent("download");
  await button(page, "OK").click();
  await saved;

  await tab(page, "Tools");
  await button(page, "Part Families").click();
  await families.waitFor();
  await families.getByLabel("Available Columns").getByRole("button", { name: /^len = 10/ }).click();
  await families.getByRole("button", { name: "Add Column", exact: true }).click();
  await families.getByLabel("Chosen Columns").getByText("len", { exact: true }).waitFor();
  await families.getByLabel("Rows to paste").fill("B10\tBlock 10\t10\nB20\tBlock 20\t20\nB30\tBlock 30\t30\nBad\tNegative\t-5");
  await families.getByRole("button", { name: "Paste Rows", exact: true }).click();
  await families.getByLabel("Member name 4").waitFor();
  check((await families.getByLabel("len 2").inputValue()) === "20", "the pasted rows fill the len column");
  await shot("table");

  await families.getByRole("button", { name: "Verify Part", exact: true }).click();
  const report = families.getByLabel("Family report");
  await report.getByText("B10: valid").waitFor();
  await report.getByText(/^Bad: fails/).waitFor();
  await shot("verified");

  await families.getByLabel("Select row 4").check();
  await families.getByRole("button", { name: "Delete Row", exact: true }).click();
  await families.getByRole("button", { name: "Create Parts", exact: true }).click();
  await report.getByText(/^B30: made/).waitFor();
  check((await report.getByText(/^Bad/).count()) === 0, "the deleted row is not made");
  await shot("created");
  await families.getByRole("button", { name: "Close", exact: true }).last().click();
  await families.waitFor({ state: "detached" });

  await file(page, "New Assembly");
  await unpackAll(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  const chooser = page.getByRole("dialog", { name: "Choose Family Member" });
  await button(page, "Add Component").click();
  await add.getByRole("option", { name: "fpblock", exact: true }).click();
  await chooser.waitFor();
  check((await chooser.getByLabel("Matching Members").getByRole("option").count()) === 3, "every member matches before a value is picked");
  await chooser.getByLabel("Criterion len").selectOption("20");
  await chooser.getByLabel("Matching Members").getByRole("option", { name: /^B20/ }).waitFor();
  check((await chooser.getByLabel("Matching Members").getByRole("option").count()) === 1, "len = 20 leaves one member");
  await shot("chooser");
  await chooser.getByLabel("Expression len").fill("Largest(< 25)");
  await chooser.getByLabel("Matching Members").getByRole("option").nth(1).waitFor();
  check((await chooser.getByLabel("Matching Members").getByRole("option").count()) === 2, "len < 25 leaves B10 and B20");
  check((await chooser.getByRole("option", { name: /^B20/ }).getAttribute("aria-selected")) === "true", "Largest chooses B20");
  await shot("chooser-largest");
  await chooser.getByRole("button", { name: "OK", exact: true }).click();
  await chooser.waitFor({ state: "detached" });
  await add.getByLabel("Assembly Location").selectOption("absolute");
  await add.getByRole("button", { name: "OK", exact: true }).click();
  await add.waitFor({ state: "detached" });
  const tree = page.getByRole("tree", { name: "Components" });
  await tree.getByText("B20").first().waitFor();
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await settled(page);
  await shot("member-added");

  // The component keeps its criteria: the Family Report says they still choose B20.
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await page.locator('button[title="More"]').first().click();
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Family Report", exact: true }).click();
  const familyReport = page.getByRole("alertdialog", { name: "Family Report" });
  await familyReport.getByText("B20: B20 of fpblock, up to date; criteria len Largest(< 25); criteria hold").waitFor();
  await shot("family-report");
  await familyReport.getByRole("button", { name: "Close", exact: true }).first().click();
  await familyReport.waitFor({ state: "detached" });

  // The member made the work part takes a block; Save offers Save As, and the component then shows the new part.
  await tree.getByRole("treeitem").filter({ hasText: "B20" }).first().click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Make Work Part", exact: true }).click();
  await page.getByText("B20 is the work part").first().waitFor();
  await settled(page);
  await tab(page, "Home");
  await more(page, "Block");
  await field(page, "Length (XC)", "4");
  await field(page, "Width (YC)", "4");
  await field(page, "Height (ZC)", "30");
  await button(page, "OK").click();
  await settled(page);
  await page.keyboard.press("Control+s");
  const saveMember = page.getByRole("dialog", { name: "Save Member As" });
  await saveMember.waitFor();
  check((await saveMember.getByLabel("Part Name").inputValue()) === "B20 2", "the new part is named after the member");
  await saveMember.getByLabel("Part Name").fill("B20 long");
  await shot("member-save-as");
  await saveMember.getByRole("button", { name: "Save As", exact: true }).click();
  await saveMember.waitFor({ state: "detached" });
  await tree.getByText("B20 long").first().waitFor();
  await settled(page);
  await shot("member-saved-as");
}
