// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, field, file, more, okAndWait, orient, pick, settled, tab } from "./helpers.js";

/**
 * Datum feature symbols and feature control frames on a block of 40 x 25 x 20. A linear dimension is
 * made on an edge first. Datum Feature Symbol on a face takes the letter A on a leader to it; the
 * next one takes B and marks the dimension as a feature of size. A feature control frame on a face
 * refers to datum A, offered from the symbols of the part; a second one is stacked under the
 * dimension. All are listed in the PMI Navigator; a symbol is edited by double-click, a letter taken
 * refused and its own kept, the edit undone, and a frame deleted. The dimension deleted, the symbol on
 * it is retained, drawn where it was, until the deletion is undone. Exported to STEP, the part is written
 * in AP242 with its PMI by default. A datum target area is put on a face, and a composite frame with CZ
 * and all around on another.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function pmiannotation(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "25");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await orient(page, "Front");
  await settled(page);
  await tab(page, "Application");
  await button(page, "PMI").click();
  const navigator = page.getByLabel("PMI Navigator", { exact: true });
  await navigator.getByText("Trimetric (Work)").waitFor();

  await button(page, "Rapid").click();
  const rapid = page.getByRole("dialog", { name: "Rapid Dimension" });
  await pick(page, /^edge:/, 8);
  await page.waitForFunction(() => /^(40|25|20)$/.test(document.querySelector('[aria-label="Measured value"]')?.textContent ?? ""));
  await rapid.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("treeitem", { name: /^Linear \(1\)/ }).waitFor();
  await orient(page, "Isometric");
  await settled(page);

  await tab(page, "PMI");
  await button(page, "Datum Feature Symbol").click();
  const datum = page.getByRole("dialog", { name: "Datum Feature Symbol" });
  check((await datum.getByLabel("Letter").inputValue()) === "A", "the first datum feature symbol should take the letter A");
  await pick(page, /^face:/, 8);
  await datum.getByLabel("Annotation plane").waitFor();
  await settled(page);
  await shot("datum-on-face");
  await datum.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("treeitem", { name: "Datum Feature Symbol (1) (A)" }).waitFor();

  await tab(page, "PMI");
  await button(page, "Datum Feature Symbol").click();
  await datum.waitFor();
  check((await datum.getByLabel("Letter").inputValue()) === "B", "the next datum feature symbol should take the letter B");
  await datum.getByLabel("Feature of Size").selectOption("Linear (1)");
  await settled(page);
  await shot("datum-feature-of-size");
  await datum.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("treeitem", { name: "Datum Feature Symbol (2) (B)" }).waitFor();

  await tab(page, "PMI");
  await button(page, "Feature Control Frame").click();
  const frame = page.getByRole("dialog", { name: "Feature Control Frame" });
  await pick(page, /^face:/, 8);
  await frame.getByLabel("Characteristic").selectOption("perpendicularity");
  await frame.getByLabel("Tolerance Value").fill("0.05");
  await frame.getByLabel("Primary Datum", { exact: true }).fill("A");
  const offered = await page.locator("#pmi-datum-letters option").evaluateAll((options) => options.map((option) => option.getAttribute("value")));
  check(offered.join(",") === "A,B", `the datums offered should be the letters of the symbols, not ${offered.join(",")}`);
  await frame.getByLabel("Annotation plane").waitFor();
  await settled(page);
  await shot("frame-on-face");
  await frame.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("treeitem", { name: "Feature Control Frame (1) (Perpendicularity 0.05 | A)" }).waitFor();

  await tab(page, "PMI");
  await button(page, "Feature Control Frame").click();
  await frame.waitFor();
  await frame.getByLabel("Stack Under").selectOption("Linear (1)");
  await frame.getByLabel("Characteristic").selectOption("position");
  await frame.getByLabel("Zone Shape").selectOption("diameter");
  await frame.getByLabel("Tolerance Value").fill("0.2");
  await frame.getByLabel("Material Condition").selectOption("M");
  await frame.getByLabel("Primary Datum", { exact: true }).fill("A");
  await frame.getByLabel("Secondary Datum", { exact: true }).fill("B");
  await settled(page);
  await shot("frame-stacked");
  await frame.getByRole("button", { name: "OK" }).click();
  const stacked = navigator.getByRole("treeitem", { name: "Feature Control Frame (2) (Position Ø0.2 M | A | B)" });
  await stacked.waitFor();
  await settled(page);
  await shot("all-kept");

  await tab(page, "PMI");
  await button(page, "Datum Target").click();
  const target = page.getByRole("dialog", { name: "Datum Target" });
  check((await target.getByLabel("Datum Letter").inputValue()) === "A", "a datum target should take the first datum letter of the part");
  await pick(page, /^face:/, 8);
  await target.getByRole("combobox", { name: "Type" }).selectOption("area");
  await target.getByLabel("Diameter").fill("8");
  await target.getByRole("button", { name: "OK" }).and(page.locator(":enabled")).waitFor();
  check((await target.getByText("Alternate Plane").count()) === 0, "a datum target lies on its face: it has no annotation plane to alternate");
  await settled(page);
  await shot("datum-target");
  await target.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("treeitem", { name: "Datum Target (1) (A1)" }).waitFor();

  await tab(page, "PMI");
  await button(page, "Feature Control Frame").click();
  await frame.waitFor();
  await pick(page, /^face:/, 8);
  await frame.getByLabel("Characteristic").selectOption("position");
  await frame.getByLabel("Zone Shape").selectOption("diameter");
  await frame.getByLabel("Tolerance Value").fill("0.2");
  await frame.getByLabel("Primary Datum", { exact: true }).fill("A");
  await frame.getByLabel("Common Zone (CZ)").check();
  await frame.getByRole("combobox", { name: "Frame" }).selectOption("composite");
  await frame.getByLabel("Row 2 Tolerance").fill("0.05");
  await frame.getByLabel("Row 2 Datum 1").fill("A");
  await frame.getByRole("combobox", { name: "All Around" }).selectOption("allAround");
  await frame.getByLabel("Annotation plane").waitFor();
  await settled(page);
  await shot("frame-composite");
  await frame.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("treeitem", { name: /^Feature Control Frame \(3\)/ }).waitFor();

  await navigator.getByRole("treeitem", { name: "Datum Feature Symbol (1) (A)" }).dblclick();
  const editing = page.getByRole("dialog", { name: "Datum Feature Symbol (1)" });
  await editing.getByLabel("Letter").fill("B");
  await editing.getByRole("alert").filter({ hasText: "already a datum feature" }).waitFor();
  await editing.getByLabel("Letter").fill("A");
  await editing.getByRole("alert").waitFor({ state: "detached" });
  await editing.getByLabel("Letter").fill("D");
  await editing.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("treeitem", { name: "Datum Feature Symbol (1) (D)" }).waitFor();
  await page.keyboard.press("Control+z");
  await navigator.getByRole("treeitem", { name: "Datum Feature Symbol (1) (A)" }).waitFor();

  await stacked.click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Delete" }).click();
  await stacked.waitFor({ state: "detached" });
  await settled(page);
  await shot("frame-deleted");

  await navigator.getByRole("treeitem", { name: /^Linear \(1\)/ }).click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Delete" }).click();
  const orphan = navigator.getByRole("treeitem", { name: /^Datum Feature Symbol \(2\) \(B\)/ });
  await orphan.getByText("retained", { exact: true }).waitFor();
  await navigator.getByRole("group", { name: "Retained" }).waitFor();
  await settled(page);
  await shot("symbol-retained");
  await page.keyboard.press("Control+z");
  await navigator.getByRole("treeitem", { name: /^Linear \(1\)/ }).waitFor();
  await orphan.getByText("retained", { exact: true }).waitFor({ state: "detached" });

  await file(page, "Export");
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "STEP…" }).click();
  const exporting = page.getByRole("dialog", { name: "Export STEP" });
  check((await exporting.getByLabel("Export As").inputValue()) === "ap242", "a part with PMI should be exported as AP242 by default");
  check(await exporting.getByLabel("Include PMI").isChecked(), "Include PMI should be on for AP242");
  await shot("step-export-pmi");
  const download = page.waitForEvent("download");
  await exporting.getByRole("button", { name: "OK" }).click();
  const step = await readFile(await (await download).path(), "utf8");
  check(step.includes("AP242_MANAGED_MODEL_BASED_3D_ENGINEERING"), "the file should be written in the AP242 schema");
  check(step.includes("DATUM_FEATURE") && step.includes("DIMENSIONAL_") && step.includes("_TOLERANCE"), "the file should hold the dimension, the datum features and the frame");
  await tab(page, "Home");
}
