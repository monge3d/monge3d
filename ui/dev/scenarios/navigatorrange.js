// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { URL } from "node:url";

import { check, expectStatus, settled, status, unpackAll } from "./helpers.js";

/**
 * Range selection in the Assembly Navigator: Shift selects the visible rows from the last plain or Ctrl
 * click to the one clicked, a packed row counting as one row for all its components and the children of
 * a closed row leaving none; Ctrl toggles a row and Shift with Ctrl adds the range. The count is read in
 * the Status line and the rows highlighted in the navigator. A double-click on a packed row makes the
 * first of its components the work part.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function navigatorrange(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  const content = await readFile(new URL("../fixtures/rig.step", import.meta.url));
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("STEP file").setInputFiles({ name: "rig.step", mimeType: "model/step", buffer: content });
  await expectStatus(page, "rig.step opened as an assembly of 3 parts placed by 8 components; 1 subassembly");
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  const tree = page.getByRole("tree", { name: "Components" });
  const rows = tree.getByRole("treeitem");
  await rows.filter({ hasText: "base plate" }).waitFor();
  const selectedRows = () => tree.locator('li[aria-selected="true"]').count();
  const background = async (/** @type {string} */ entry) => {
    await page.getByLabel("Assembly Navigator").getByTestId("navigator-columns").click({ button: "right" });
    await page.getByRole("menuitem", { name: entry, exact: true }).click();
  };

  // Packed: the plate, one row for the two bolt pairs, the spacer.
  const packed = rows.filter({ hasText: /bolt pair x 2/ });
  await packed.waitFor();
  check((await rows.count()) === 3, `the rig should open with three rows, it shows ${await rows.count()}`);
  await rows.first().click();
  await rows.last().click({ modifiers: ["Shift"] });
  check((await selectedRows()) === 3, `Shift from the first to the last row should select three rows, ${await selectedRows()} are selected`);
  await expectStatus(page, "4 components selected");
  await shot("range-packed");

  // Ctrl on a packed row takes all its components out; Ctrl again puts them back.
  await packed.click({ modifiers: ["Control"] });
  check((await selectedRows()) === 2 && (await packed.getAttribute("aria-selected")) === "false", "Ctrl on the packed row should take it out of the selection");
  await packed.click({ modifiers: ["Control"] });
  check((await selectedRows()) === 3, "Ctrl again should add the packed row back");

  // Ctrl sets the anchor; Shift with Ctrl adds the range from it to the row clicked, the rest kept.
  await rows.first().click();
  await rows.last().click({ modifiers: ["Control"] });
  check((await selectedRows()) === 2, "Ctrl click should hold the first and the last row");
  await packed.click({ modifiers: ["Control", "Shift"] });
  check((await selectedRows()) === 3, "Shift with Ctrl should add the range from the anchor to the packed row");
  await rows.first().click();
  check((await selectedRows()) === 1, "a plain click should select one row");

  // Unpacked and closed: the bolts inside each pair leave no row, so the range holds four.
  await unpackAll(page);
  check((await rows.count()) === 4, `unpacked, the rig should show four rows, it shows ${await rows.count()}`);
  await rows.first().click();
  await rows.last().click({ modifiers: ["Shift"] });
  check((await selectedRows()) === 4, "Shift should select the four rows shown");
  await expectStatus(page, "4 components selected");
  await rows.filter({ hasText: "bolt pair" }).first().getByRole("button", { name: /^Expand/ }).click();
  const withBolts = await rows.count();
  check(withBolts > 4, "opening a pair should show its bolts");
  await rows.first().click();
  await rows.last().click({ modifiers: ["Shift"] });
  check((await selectedRows()) === withBolts, `the open pair should add its bolts to the range, ${await selectedRows()} of ${withBolts} rows are selected`);
  await expectStatus(page, "6 components selected");
  await shot("range-unpacked-open");

  // The range reaches the graphics window: a plain click on one row leaves one component selected.
  await rows.first().click();
  check((await status(page)).includes("base plate"), `one row selected should name its component, the status reads ${await status(page)}`);

  // Double-click on a packed row: the first component is the work part, as on a single row.
  await background("Pack All");
  await packed.waitFor();
  await packed.dblclick();
  await expectStatus(page, /is the work part/);
  check((await packed.getAttribute("data-work-part")) === "true", "the packed row should show the work part");
  await shot("packed-work-part");
  await background("Unpack All");
  const pairs = rows.filter({ hasText: "bolt pair" });
  await pairs.nth(1).waitFor();
  check((await pairs.nth(0).getAttribute("data-work-part")) === "true", "the first pair should be the work part");
  check((await pairs.nth(1).getAttribute("data-work-part")) === null, "the second pair should not be the work part");
}
