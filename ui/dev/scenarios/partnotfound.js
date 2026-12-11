// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, expectStatus, field, file, more, okAndWait, settled, tab, unpackAll } from "./helpers.js";

/**
 * A part whose file is not found. An assembly shows a plate and a pin; the plate is closed, and the
 * assembly's own file, naming the plate and its box without holding it, is made from the save. Opening that file while the assembly is open asks first whether to
 * replace it; replaced, the plate is not open and its file not given: the Part Not Found dialog
 * names it, the plate is drawn as the dashed edges of its box and marked in the navigator. Find
 * File with the plate's file brings it back, drawn whole.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function partnotfound(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const rows = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const block = async (/** @type {string[]} */ sizes) => {
    await more(page, "Block");
    await field(page, "Length (XC)", sizes[0]);
    await field(page, "Width (YC)", sizes[1]);
    await field(page, "Height (ZC)", sizes[2]);
    await okAndWait(page, "Block (1)");
  };
  const saveAs = async (/** @type {string} */ name) => {
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    return readFile((await (await saved).path()) ?? "", "utf8");
  };
  await block(["100", "60", "10"]);
  const plateFile = await saveAs("plate");
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block(["10", "10", "40"]);
  await saveAs("pin");

  await file(page, "New Assembly");
  await unpackAll(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Add Component").click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  const list = add.getByRole("listbox", { name: "Loaded Parts" });
  await list.getByRole("option", { name: "plate", exact: true }).click();
  await list.getByRole("option", { name: "pin", exact: true }).click({ modifiers: ["Control"] });
  await button(page, "OK").click();
  await rows("pin").first().waitFor();
  await rows("plate").first().waitFor();

  // The plate closed, then the assembly saved: its file names the plate without holding it.
  await rows("plate").first().click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Context menu" });
  await menu.getByRole("menuitem", { name: /^Close\s*▸/ }).hover();
  await page.getByRole("menu", { name: "Close" }).getByRole("menuitem", { name: "Part", exact: true }).click();
  await expectStatus(page, "plate closed");
  const packed = JSON.parse(await saveAs("bench"));
  // The assembly's own file, as the installed program writes it to a work folder: its links give
  // where each part was and its box. A browser saves the single file, whose parts carry no links.
  const root = packed.parts.find((/** @type {{ id: string }} */ each) => each.id === packed.root).content;
  const benchFile = JSON.stringify({ ...root, contents: { ...(packed.contents ?? {}), ...(root.contents ?? {}) }, links: { [JSON.parse(plateFile).id]: { file: "plate.mprt", name: "plate", box: [[0, 0, 0], [100, 60, 10]] } } });

  // Opened again while it is open: replaced after the question.
  await tab(page, "File");
  const chooser = page.waitForEvent("filechooser");
  await button(page, "Open").click();
  await (await chooser).setFiles({ name: "bench.mprt", mimeType: "application/json", buffer: Buffer.from(benchFile) });
  const question = page.getByRole("alertdialog", { name: "Open" });
  await question.getByText("is open already. Replace it with the file?").waitFor();
  await shot("replace-question");
  await question.getByRole("button", { name: "Replace" }).click();

  const missing = page.getByRole("dialog", { name: "Part Not Found" });
  await missing.getByRole("list", { name: "Missing parts" }).getByText("plate", { exact: true }).waitFor();
  check((await tree.locator('[data-missing="true"]').count()) === 1, "the plate should be marked as not found in the navigator");
  await expectStatus(page, "plate was not found: it is drawn as its box");
  await settled(page);
  await shot("plate-not-found");

  const found = page.waitForEvent("filechooser");
  await missing.getByRole("button", { name: "Find File…" }).click();
  await (await found).setFiles({ name: "plate.mprt", mimeType: "application/json", buffer: Buffer.from(plateFile) });
  await missing.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelectorAll('li[data-loaded="false"]').length === 0);
  check((await tree.locator('[data-missing="true"]').count()) === 0, "no component should be marked as not found");
  await settled(page);
  await shot("plate-found");
}
