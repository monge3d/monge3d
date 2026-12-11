// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, file, settled, tab } from "./helpers.js";

/**
 * The standard parts folder and Export Assembly, in the installed program, whose shell is stood in for by one
 * that keeps its files in the page's session storage. A screw of the reuse library added to an assembly is
 * written to the standard parts folder, which the assembly links to; Export Assembly writes the assembly and
 * the screw into one folder, the screw under Standard Parts. That folder moved elsewhere and opened as the work
 * folder shows every component, and its copy of the screw is offered to be relinked: Relink Standard Parts
 * writes it to the standard parts folder, saves the assembly and removes the copy.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function exportassembly(page, shot) {
  await page.addInitScript(() => {
    const LIBRARY = "/home/user/Documents/Monge3D/Standard Parts";
    /** @type {{ work: string, files: Record<string, string> }} */
    const disk = JSON.parse(window.sessionStorage.getItem("exportassembly") ?? JSON.stringify({ work: "/home/user/project", files: {} }));
    const keep = () => window.sessionStorage.setItem("exportassembly", JSON.stringify(disk));
    const normal = (/** @type {string} */ path) => {
      const parts = [];
      for (const each of path.split("/")) {
        if (each === "..") parts.pop();
        else if (each !== "" && each !== ".") parts.push(each);
      }
      return `/${parts.join("/")}`;
    };
    const relative = (/** @type {string} */ from, /** @type {string} */ to) => {
      const a = from.split("/").filter(Boolean);
      const b = to.split("/").filter(Boolean);
      let common = 0;
      while (common < a.length && a[common] === b[common]) common++;
      return [...a.slice(common).map(() => ".."), ...b.slice(common)].join("/");
    };
    const at = (/** @type {string} */ path) => normal(`${disk.work}/${path}`);
    const folders = () => ({ work: disk.work, search: [], library: LIBRARY, libraryLink: relative(disk.work, LIBRARY) });
    const idOf = (/** @type {string} */ content) => JSON.parse(content).id;
    Object.assign(window, {
      __disk: disk,
      monge3dDesktop: {
        platform: "linux",
        // Each load is a new start of the program, which opens an empty part rather than the previous load's windows.
        launch: async () => window.crypto.randomUUID(),
        openFile: async () => null,
        saveFile: async () => null,
        folders: async () => folders(),
        chooseWorkFolder: async () => folders(),
        chooseLibraryFolder: async () => folders(),
        addSearchFolder: async () => folders(),
        removeSearchFolder: async () => folders(),
        readPart: async (/** @type {string} */ path) => disk.files[at(path)] ?? null,
        findParts: async (/** @type {{ part: string }[]} */ wanted) => {
          /** @type {Record<string, { path: string, content: string }>} */
          const found = {};
          for (const [path, content] of Object.entries(disk.files)) {
            const id = idOf(content);
            if (wanted.some((each) => each.part === id) && (path.startsWith(`${disk.work}/`) || path.startsWith(`${LIBRARY}/`))) found[id] = { path: relative(disk.work, path), content };
          }
          return found;
        },
        pickPart: async () => null,
        openPart: async () => ({ path: "frame.mprt", content: disk.files[at("frame.mprt")], inWork: true, folder: disk.work, file: at("frame.mprt") }),
        adoptOpenedFolder: async () => folders(),
        writeParts: async (/** @type {{ path: string, content: string }[]} */ files) => {
          for (const each of files) disk.files[at(each.path)] = each.content;
          keep();
          return { written: files.map((each) => each.path) };
        },
        exportParts: async (/** @type {{ path: string, content: string }[]} */ files) => {
          for (const each of files) disk.files[normal(`/home/user/export/${each.path}`)] = each.content;
          keep();
          return { folder: "/home/user/export", written: files.map((each) => each.path) };
        },
        removeParts: async (/** @type {{ path: string, kept: string }[]} */ files) => {
          const same = (/** @type {{ path: string, kept: string }} */ each) => JSON.stringify(JSON.parse(disk.files[at(each.path)] ?? "null")) === JSON.stringify(JSON.parse(disk.files[at(each.kept)] ?? "0"));
          const removed = files.filter((each) => same(each) && delete disk.files[at(each.path)]).map((each) => each.path);
          keep();
          return { removed };
        },
      },
    });
  });
  await page.evaluate(() => window.sessionStorage.removeItem("exportassembly"));
  await page.reload();
  /** @returns {Promise<string[]>} */
  const onDisk = () => page.evaluate(() => Object.keys(/** @type {any} */ (window).__disk.files).sort());
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);

  await file(page, "New Assembly");
  await tab(page, "Assemblies");
  await page.getByRole("tab", { name: "Reuse Library" }).click();
  const library = page.getByLabel("Reuse Library", { exact: true });
  await library.getByLabel("Category").selectOption("Screws");
  await library.getByLabel("Standard").selectOption("ISO 4762");
  await library.getByLabel("Size").selectOption("M6");
  const member = library.getByRole("listbox", { name: "Members" }).getByRole("option").first();
  const screw = (await member.innerText()).trim();
  await member.click();
  await library.getByRole("button", { name: "Add Component" }).click();
  await page.getByRole("dialog", { name: "Add Component" }).getByRole("button", { name: "OK" }).click();
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  const tree = page.getByRole("tree", { name: "Components" });
  await tree.getByRole("treeitem").filter({ hasText: screw }).first().waitFor();
  await settled(page);
  const common = `/home/user/Documents/Monge3D/Standard Parts/${screw}.mprt`;
  check((await onDisk()).join(",") === common, `the screw should be written to the standard parts folder alone, the disk holds ${await onDisk()}`);

  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("frame");
  await button(page, "OK").click();
  await expectStatus(page, /^Saved/);
  check((await onDisk()).includes("/home/user/project/frame.mprt"), `Save As should write frame.mprt, the disk holds ${await onDisk()}`);

  await file(page, "Export");
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Export Assembly…" }).click();
  await expectStatus(page, "Exported to /home/user/export: 2 files");
  const exported = (await onDisk()).filter((each) => each.startsWith("/home/user/export/"));
  check(exported.join(",") === `/home/user/export/Standard Parts/${screw}.mprt,/home/user/export/frame.mprt`, `the export should hold the assembly and the screw, it holds ${exported}`);
  await page.getByRole("dialog", { name: "Information" }).getByText(`Standard Parts/${screw}.mprt`).waitFor();
  await settled(page);
  await shot("exported");

  // The exported folder moved to another place, the standard parts folder emptied, then opened as the work folder.
  await page.evaluate(() => {
    const stored = JSON.parse(window.sessionStorage.getItem("exportassembly") ?? "{}");
    /** @type {Record<string, string>} */
    const files = {};
    for (const [path, content] of Object.entries(stored.files)) if (path.startsWith("/home/user/export/")) files[path.replace("/home/user/export/", "/media/stick/frame/")] = String(content);
    window.sessionStorage.setItem("exportassembly", JSON.stringify({ work: "/media/stick/frame", files }));
  });
  // A new start of the program has an engine of its own: one kept from the first start would still hold the screw open and its file where that start left it.
  check((await page.evaluate(() => window.fetch("/engine/restart", { method: "POST" }).then((response) => response.status))) === 204, "the bench could not stop the engine");
  await page.reload();
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await file(page, "Open");
  await expectStatus(page, "1 standard part outside the standard parts folder");
  await tab(page, "Assemblies");
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await tree.getByRole("treeitem").filter({ hasText: screw }).first().waitFor();
  await tab(page, "File");
  check((await button(page, "Find Missing Parts").count()) === 0, "every component of the exported folder should be found");
  await settled(page);
  await shot("opened-moved");

  await shot("relink-offered");
  await button(page, "Relink Standard Parts").click();
  await expectStatus(page, "1 standard part relinked, 1 copy removed");
  const after = await onDisk();
  check(after.includes(common) && !after.includes(`/media/stick/frame/Standard Parts/${screw}.mprt`), `the screw should move to the standard parts folder, the disk holds ${after}`);
  const frame = await page.evaluate(() => /** @type {any} */ (window).__disk.files["/media/stick/frame/frame.mprt"]);
  const links = Object.values(JSON.parse(frame).links).map((each) => /** @type {any} */ (each).file);
  check(links.join(",") === `../../../home/user/Documents/Monge3D/Standard Parts/${screw}.mprt`, `the assembly should name the screw in the standard parts folder, it names ${links}`);
  await tab(page, "File");
  check((await button(page, "Relink Standard Parts").count()) === 0, "Relink Standard Parts is absent once nothing is left to relink");
  await settled(page);
  await shot("relinked");
}
