// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { URL } from "node:url";

import { button, check, field, frames, more, newFile, okAndWait, settled, tab } from "./helpers.js";

/**
 * The file commands on a part that holds a block: Ctrl+O opens the file chooser; Export opens its
 * menu under the File tab; Import STEP asks Import To, Work Part adding the bodies of an assembly file
 * to the part and New Part opening it in a tab of its own; Open of the part open already asks to
 * replace it or to open a copy, which never takes the same tab name.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function fileimportto(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const partTabs = page.locator('[aria-label="Graphics windows"] [role="tab"]');
  const tabNames = async () => (await partTabs.allTextContents()).map((each) => each.replace(/×/g, "").trim());
  const downloads = [];
  page.on("download", (each) => downloads.push(each));
  await navigator.getByText("The part is empty").waitFor({ timeout: 30000 });
  await settled(page);
  await newFile(page, "Model", "Model", { name: "bracket" });
  await navigator.getByText("The part is empty").waitFor();
  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "40");
  await field(page, "Height (ZC)", "10");
  await okAndWait(page, "Block (1)");
  await settled(page);

  const chooser = page.waitForEvent("filechooser", { timeout: 5000 }).then(() => true, () => false);
  await page.keyboard.press("Control+o");
  check(await chooser, "Ctrl+O should open the file chooser");

  await tab(page, "File");
  await button(page, "Export").click();
  const menu = page.getByRole("menu", { name: "Context menu" });
  await menu.waitFor();
  check((await page.getByRole("tab", { name: "File", exact: true }).getAttribute("aria-selected")) === "true", "the File tab should stay shown under the Export menu");
  await shot("export-menu");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });

  const rig = await readFile(new URL("../fixtures/rig.step", import.meta.url));
  await tab(page, "File");
  await page.getByLabel("STEP file").setInputFiles({ name: "rig.step", mimeType: "model/step", buffer: rig });
  const importing = page.getByRole("dialog", { name: "Import STEP" });
  await importing.waitFor();
  check((await importing.getByLabel("Import To", { exact: true }).inputValue()) === "workPart", "Import To should offer the work part first");
  await shot("import-to-dialog");
  await importing.getByRole("button", { name: "OK" }).click();
  await importing.waitFor({ state: "detached" });
  await page.waitForFunction(() => /rig\.step imported/.test(document.querySelector('[aria-label="Status"]')?.textContent ?? ""), null, { timeout: 60000 });
  await settled(page);
  const afterWorkPart = await tabNames();
  check(afterWorkPart.length === 2 && !afterWorkPart.some((each) => each.startsWith("rig")), `Import To Work Part should add to bracket without a tab, tabs: ${afterWorkPart.join(" | ")}`);
  check((await navigator.getByText("Block (1)", { exact: true }).count()) === 1, "the block should stay in the part");
  console.log(`import to work part: ${await page.getByLabel("Status", { exact: true }).innerText()}`);
  await shot("imported-into-work-part");

  await tab(page, "File");
  await page.getByLabel("STEP file").setInputFiles({ name: "rig.step", mimeType: "model/step", buffer: rig });
  await importing.waitFor();
  await importing.getByLabel("Import To", { exact: true }).selectOption("newPart");
  await importing.getByRole("button", { name: "OK" }).click();
  await partTabs.filter({ hasText: /^rig/ }).first().waitFor({ timeout: 60000 });
  await settled(page);
  check((await tabNames()).length === 3, `Import To New Part should open one tab, tabs: ${(await tabNames()).join(" | ")}`);
  await shot("imported-to-new-part");

  await partTabs.filter({ hasText: /^bracket/ }).first().click();
  await settled(page);
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => /saved as bracket\.mprt/.test(document.querySelector('[aria-label="Status"]')?.textContent ?? ""), null, { timeout: 60000 });
  const saved = downloads.find((each) => each.suggestedFilename() === "bracket.mprt");
  check(saved !== undefined, `Save should write bracket.mprt, written: ${downloads.map((each) => each.suggestedFilename()).join(", ")}`);
  const content = await readFile((await saved.path()) ?? "");
  const openAgain = async () => {
    await tab(page, "File");
    await page.getByLabel("Part file").setInputFiles({ name: "bracket.mprt", mimeType: "application/json", buffer: content });
    const asked = page.getByRole("alertdialog", { name: "Open" });
    await asked.waitFor();
    return asked;
  };
  let asked = await openAgain();
  check(/bracket is open already/.test(await asked.innerText()), `Open of a part open already should say so: ${await asked.innerText()}`);
  await shot("open-twice-asked");
  await asked.getByRole("button", { name: "Replace" }).click();
  await page.waitForFunction(() => /replaced by the file opened/.test(document.querySelector('[aria-label="Status"]')?.textContent ?? ""), null, { timeout: 60000 });
  await settled(page);
  const replaced = await tabNames();
  // The tab replaced still reads modified (bracket*): left as a known defect.
  check(replaced.filter((each) => each.startsWith("bracket")).length === 1, `Replace should leave one bracket tab, tabs: ${replaced.join(" | ")}`);
  check((await navigator.getByText("Block (1)", { exact: true }).count()) === 1, "the part replaced should hold its block");

  asked = await openAgain();
  await asked.getByRole("button", { name: "Open as Copy" }).click();
  await partTabs.filter({ hasText: /^bracket \(2\)/ }).first().waitFor({ timeout: 60000 });
  await settled(page);
  await frames(page);
  await shot("open-as-copy");
}
