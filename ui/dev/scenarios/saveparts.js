// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, more, settled, unpackAll } from "./helpers.js";

/**
 * Saving some files only, in the installed program, whose shell is stood in for by one that keeps
 * the files written in memory. An assembly of a plate and a pin, all three saved; then the pin
 * changed as the work part and the plate changed in its own tab. Save Parts lists the three files
 * with what changed; Save Work Part Only writes pin.mprt alone; Save Parts then lists the plate and
 * the assembly, and with the assembly unchecked writes plate.mprt alone; closing the assembly's tab
 * asks with the assembly listed, and Cancel keeps it. Last, a new part never saved added to the
 * assembly: Save Parts with the assembly alone checked writes the new part's file too, which the
 * assembly links to, and says so. Work Folders then has a search folder searched below its level.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function saveparts(page, shot) {
  await page.addInitScript(() => {
    /** @type {{ work: string, search: string[], subfolders: string[] }} */
    const folders = { work: "/work", search: ["/library"], subfolders: [] };
    /** @type {string[][]} */
    const writes = [];
    Object.assign(window, { __writes: writes });
    Object.assign(window, {
      monge3dDesktop: {
        platform: "linux",
        openFile: async () => null,
        saveFile: async () => null,
        folders: async () => folders,
        chooseWorkFolder: async () => folders,
        addSearchFolder: async () => folders,
        removeSearchFolder: async () => folders,
        setSearchSubfolders: async (/** @type {string} */ folder, /** @type {boolean} */ below) => {
          folders.subfolders = below ? [folder] : [];
          return { ...folders };
        },
        readPart: async () => null,
        findParts: async () => ({}),
        pickPart: async () => null,
        openPart: async () => null,
        adoptOpenedFolder: async () => folders,
        writeParts: async (/** @type {{ path: string }[]} */ files) => {
          writes.push(files.map((each) => each.path).sort());
          return { written: files.map((each) => each.path) };
        },
      },
    });
  });
  await page.reload();
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name }).first();
  const partTab = (/** @type {string} */ name) => page.getByRole("tablist", { name: "Open parts" }).getByRole("tab", { name: new RegExp(`^${name}`) });
  /** @returns {Promise<string[][]>} */
  const writes = () => page.evaluate(() => /** @type {any} */ (window).__writes);
  const lastWrite = async () => (await writes()).at(-1) ?? [];
  const writeCount = async () => (await writes()).length;
  const waitWrites = (/** @type {number} */ count) => page.waitForFunction((n) => /** @type {any} */ (window).__writes.length >= n, count);
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const block = async (/** @type {string[]} */ sizes) => {
    await more(page, "Block");
    await field(page, "Length (XC)", sizes[0]);
    await field(page, "Width (YC)", sizes[1]);
    await field(page, "Height (ZC)", sizes[2]);
    await button(page, "OK").click();
    await settled(page);
  };
  const saveAs = async (/** @type {string} */ name) => {
    const before = await writeCount();
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    await button(page, "OK").click();
    await waitWrites(before + 1);
    await settled(page);
  };
  await block(["100", "60", "10"]);
  await saveAs("plate");
  check((await lastWrite()).join(",") === "plate.mprt", `Save As should write plate.mprt, not ${await lastWrite()}`);
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block(["10", "10", "30"]);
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
  await row("pin").waitFor();
  await settled(page);
  await saveAs("asm");
  check((await lastWrite()).includes("asm.mprt"), `Save As should write asm.mprt, not ${await lastWrite()}`);

  // The plate changed in its own tab, then the pin as the work part: displaying another part gives the assembly
  // back its own work part, so the pin is made the work part once the assembly is displayed again.
  await partTab("plate").click();
  await parts.getByText("Block (1)").waitFor();
  await block(["20", "20", "20"]);
  await partTab("asm").click();
  await row("pin").waitFor();
  await settled(page);
  await row("pin").click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Make Work Part", exact: true }).click();
  await page.getByText("pin is the work part").first().waitFor();
  await settled(page);
  await page.getByRole("tab", { name: "Home", exact: true }).click();
  await block(["4", "4", "40"]);
  await shot("work-part-and-plate-changed");

  // Save Parts: the three files, each checked, with its path and what changed.
  const dialog = page.getByRole("dialog", { name: "Save Parts" });
  const listed = dialog.getByRole("list", { name: "Files with changes" });
  const names = async () => (await listed.getByRole("checkbox").evaluateAll((all) => all.map((each) => each.getAttribute("aria-label") ?? ""))).sort().join(",");
  await file(page, "Save Parts");
  await listed.getByRole("checkbox").first().waitFor();
  check((await names()) === "asm,pin,plate", `Save Parts should list asm, pin and plate, not ${await names()}`);
  for (const name of ["asm", "pin", "plate"]) check(await listed.getByRole("checkbox", { name, exact: true }).isChecked(), `${name} should be checked at first`);
  await listed.getByText("pin.mprt").waitFor();
  await listed.getByText("Modified").first().waitFor();
  await shot("save-parts-list");
  await dialog.getByRole("button", { name: "Select None" }).click();
  check(await dialog.getByRole("button", { name: "Save", exact: true }).isDisabled(), "Save should be off with nothing checked");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "detached" });

  // Save Work Part Only: pin.mprt alone.
  let before = await writeCount();
  await file(page, "Save Work Part Only");
  await waitWrites(before + 1);
  await settled(page);
  check((await lastWrite()).join(",") === "pin.mprt", `Save Work Part Only should write pin.mprt alone, not ${await lastWrite()}`);
  await shot("work-part-only-saved");

  // Save Parts again: the plate and the assembly are left; the assembly unchecked, plate.mprt alone.
  await file(page, "Save Parts");
  await listed.getByRole("checkbox").first().waitFor();
  check((await names()) === "asm,plate", `after Save Work Part Only, the plate and the assembly should be left, not ${await names()}`);
  await listed.getByRole("checkbox", { name: "asm", exact: true }).uncheck();
  await shot("save-parts-plate-checked");
  before = await writeCount();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await waitWrites(before + 1);
  await settled(page);
  check((await lastWrite()).join(",") === "plate.mprt", `Save with the assembly unchecked should write plate.mprt alone, not ${await lastWrite()}`);

  // Closing the assembly's tab asks, with the assembly listed and checked; Cancel keeps it.
  await partTab("asm").getByRole("button", { name: /^Close / }).click();
  const closing = page.getByRole("alertdialog", { name: "Close" });
  await closing.getByRole("list", { name: "Files with changes" }).waitFor();
  check((await closing.getByRole("checkbox").evaluateAll((all) => all.map((each) => each.getAttribute("aria-label")))).join(",") === "asm", "the question at Close should list the assembly alone");
  for (const name of ["Save and Close", "Close Without Saving", "Cancel"]) await closing.getByRole("button", { name, exact: true }).waitFor();
  await shot("close-asks-with-list");
  await closing.getByRole("button", { name: "Cancel" }).click();
  await closing.waitFor({ state: "detached" });
  await partTab("asm").waitFor();

  // A part never saved, added to the assembly: written with the assembly that links to it, unchecked as it is.
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block(["5", "5", "5"]);
  await partTab("asm").click();
  await row("pin").waitFor();
  await settled(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Add Component").click();
  const fresh = list.getByRole("option").filter({ hasNotText: /^(plate|pin|asm)$/ }).first();
  await fresh.waitFor();
  const freshName = ((await fresh.textContent()) ?? "").trim();
  await fresh.click();
  await button(page, "OK").click();
  await row(freshName).waitFor();
  await settled(page);
  await file(page, "Save Parts");
  await listed.getByRole("checkbox").first().waitFor();
  check((await names()) === ["asm", freshName].sort().join(","), `with a new part added, Save Parts should list asm and ${freshName}, not ${await names()}`);
  await listed.getByText("New").first().waitFor();
  await listed.getByRole("checkbox", { name: freshName, exact: true }).uncheck();
  before = await writeCount();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await waitWrites(before + 1);
  await settled(page);
  const pair = ["asm.mprt", `${freshName}.mprt`].sort().join(",");
  check((await lastWrite()).join(",") === pair, `the assembly should be written with the new part it links to (${pair}), not ${await lastWrite()}`);
  await page.getByText(`${freshName} included`).first().waitFor();
  await shot("new-component-included");

  // A search folder searched below its own level.
  await file(page, "Work Folders");
  const work = page.getByRole("dialog", { name: "Work Folders" });
  const below = work.getByRole("list", { name: "Search folders" }).getByRole("checkbox", { name: "Subfolders" });
  await below.check();
  check(await below.isChecked(), "the search folder should be searched below its own level");
  await shot("search-subfolders");
  await work.getByRole("button", { name: "Close", exact: true }).last().click();
}
