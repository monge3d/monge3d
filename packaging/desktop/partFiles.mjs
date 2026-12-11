// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Part files by path for the page. The page speaks only in paths relative to the work folder; this
// process reads only inside the work folder, the search folders and the standard parts folder, and
// writes only inside the work folder, and members of a family inside the standard parts folder, all
// chosen by the user in a system dialog and kept in `folders.json` of the user data. A file the user
// picks in an Open dialog, and a folder chosen for Export Assembly, are the exceptions: the dialog is
// the consent.
import { randomUUID } from "node:crypto";
import { promises as fs, readFileSync } from "node:fs";
import path from "node:path";

import { dialog } from "electron";

import { foldersToSearch, holdsPart, identityOf, isInside, isMemberFile, sameMemberFile, relativeTo, resolveJournalPath, resolvePagePath, sameVolume } from "./paths.mjs";

const MAX_BYTES = 256 * 1024 * 1024;
const FILTERS = [{ name: "Monge3D part", extensions: ["mprt"] }];
const MODEL_FILE = /\.(mprt|step|stp|igs|iges|stl)$/i;

/** `subfolders`: the search folders also searched below their own level. */
/** @typedef {{ work: string | null, search: string[], subfolders: string[], library: string }} Folders */

/**
 * @param {(event: Electron.IpcMainInvokeEvent) => Electron.BrowserWindow} owner
 * @param {Electron.IpcMain} ipc
 * @param {string} store
 * @param {string} defaultLibrary
 */
export function registerPartFiles(owner, ipc, store, defaultLibrary) {
  /** @type {Folders} */
  let folders = { work: null, search: [], subfolders: [], library: defaultLibrary };
  try {
    const read = JSON.parse(readFileSync(store, "utf8"));
    folders = {
      work: typeof read.work === "string" ? read.work : null,
      search: Array.isArray(read.search) ? read.search.filter((each) => typeof each === "string") : [],
      subfolders: Array.isArray(read.subfolders) ? read.subfolders.filter((each) => typeof each === "string") : [],
      library: typeof read.library === "string" ? read.library : defaultLibrary,
    };
  } catch {
    // No folder chosen yet.
  }
  /** The folder of the last file picked for File > Open, which becomes the work folder once it is open. */
  let pending = /** @type {string | null} */ (null);
  /** Identity of each file read during a search, while its size and date stay. */
  const identities = new Map();

  const keep = () => fs.writeFile(store, JSON.stringify(folders));
  const chooseFolder = async (/** @type {Electron.BrowserWindow} */ window, /** @type {string} */ title) => {
    const result = await dialog.showOpenDialog(window, { title, properties: ["openDirectory", "createDirectory"] });
    return result.canceled || !result.filePaths[0] ? null : fs.realpath(result.filePaths[0]);
  };
  const work = () => {
    if (!folders.work) throw new Error("no work folder is chosen");
    return folders.work;
  };
  const absolute = (/** @type {unknown} */ relative, kinds = /\.mprt$/i) => {
    const resolved = resolvePagePath(path, work(), relative, kinds);
    if ("error" in resolved) throw new Error(resolved.error);
    return resolved.file;
  };
  const relativeOf = (/** @type {string} */ file) => {
    const relative = relativeTo(path, work(), file);
    if (relative === null) throw new Error(`${file} is on another drive than the work folder ${work()}: a part there cannot be linked`);
    return relative;
  };
  /** Symbolic links are followed before the check, so that none leads out of the folders. */
  const inside = async (/** @type {string} */ file, /** @type {string[]} */ roots) => {
    const real = await fs.realpath(file);
    return roots.some((root) => real === root || isInside(path, root, real));
  };
  /** The nearest folder above `file` that exists, so that nothing is created before it is checked. */
  const existingAbove = async (/** @type {string} */ file) => {
    for (let folder = path.dirname(file); ; folder = path.dirname(folder)) {
      try {
        await fs.stat(folder);
        return folder;
      } catch {
        if (path.dirname(folder) === folder) return folder;
      }
    }
  };
  const readSmall = async (/** @type {string} */ file) => {
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error(`${path.basename(file)} is not a part file that can be read`);
    return fs.readFile(file, "utf8");
  };
  /** `libraryLink`: the standard parts folder as the page names it, null when no relative path reaches it. */
  const shown = () => ({ ...folders, libraryLink: folders.work ? relativeTo(path, folders.work, folders.library) : null });
  const reply = (/** @type {string | undefined} */ refused = undefined) => ({ ...shown(), ...(refused ? { refused } : {}) });
  const writeFile = async (/** @type {string} */ file, /** @type {string} */ content) => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temporary = path.join(path.dirname(file), `.${randomUUID()}.tmp`);
    const handle = await fs.open(temporary, "wx");
    try {
      await handle.writeFile(content, "utf8");
      await handle.close();
      await fs.rename(temporary, file);
    } catch (error) {
      await handle.close().catch(() => undefined);
      await fs.rm(temporary, { force: true });
      throw error;
    }
  };

  ipc.handle("monge3d:folders", (event) => (owner(event), shown()));
  ipc.handle("monge3d:choose-work-folder", async (event) => {
    const chosen = await chooseFolder(owner(event), "Work Folder");
    if (chosen) {
      folders = { ...folders, work: chosen };
      pending = null;
      await keep();
    }
    return shown();
  });
  ipc.handle("monge3d:choose-library-folder", async (event) => {
    const chosen = await chooseFolder(owner(event), "Standard Parts Folder");
    if (chosen) {
      folders = { ...folders, library: chosen };
      await keep();
    }
    return shown();
  });
  ipc.handle("monge3d:add-search-folder", async (event) => {
    const chosen = await chooseFolder(owner(event), "Add Search Folder");
    if (!chosen) return shown();
    if (folders.work && !sameVolume(path, folders.work, chosen)) return reply(`${chosen} is on another drive than the work folder: a part there cannot be linked`);
    if (!folders.search.includes(chosen)) {
      folders = { ...folders, search: [...folders.search, chosen] };
      await keep();
    }
    return shown();
  });
  ipc.handle("monge3d:remove-search-folder", async (event, folder) => {
    owner(event);
    folders = { ...folders, search: folders.search.filter((each) => each !== folder), subfolders: folders.subfolders.filter((each) => each !== folder) };
    await keep();
    return shown();
  });
  ipc.handle("monge3d:set-search-subfolders", async (event, folder, below) => {
    owner(event);
    if (!folders.search.includes(folder)) return shown();
    folders = { ...folders, subfolders: [...folders.subfolders.filter((each) => each !== folder), ...(below === true ? [folder] : [])] };
    await keep();
    return shown();
  });

  ipc.handle("monge3d:read-part", async (event, relative) => {
    owner(event);
    const file = absolute(relative);
    try {
      if (!(await inside(file, [work(), ...folders.search, folders.library]))) throw new Error(`${relative} is outside the work folder and the search folders`);
      return await readSmall(file);
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") return null;
      throw error;
    }
  });

  // What the Assistant's Open reads: any size, as bytes, since an STL may be binary and a STEP far above
  // MAX_BYTES; only the formats File > Open takes, inside the same folders as read-part.
  const model = async (/** @type {unknown} */ relative) => {
    if (typeof relative !== "string" || !MODEL_FILE.test(relative)) throw new Error(`${String(relative)} is not a part, STEP, IGES or STL file`);
    const file = absolute(relative, MODEL_FILE);
    if (!(await inside(file, [work(), ...folders.search, folders.library]))) throw new Error(`${relative} is outside the work folder and the search folders`);
    return file;
  };
  ipc.handle("monge3d:model-info", async (event, relative) => {
    owner(event);
    try {
      const stat = await fs.stat(await model(relative));
      return stat.isFile() ? { size: stat.size } : null;
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") return null;
      throw error;
    }
  });
  ipc.handle("monge3d:read-model", async (event, relative) => {
    owner(event);
    const file = await model(relative);
    if (!(await fs.stat(file)).isFile()) throw new Error(`${String(relative)} is not a file`);
    return new Uint8Array(await fs.readFile(file));
  });

  // One pass over the folders for every part looked for; the file named after a part comes first.
  // `searchFolders` false keeps to the work folder: From Folder of the load options.
  ipc.handle("monge3d:find-parts", async (event, wanted, options) => {
    owner(event);
    if (!Array.isArray(wanted)) throw new Error("no parts to look for");
    const left = new Map(wanted.filter((each) => typeof each?.part === "string" && /^[0-9a-f]{32}$/.test(each.part)).map((each) => [each.part, `${String(each.name ?? "").replace(/[^\w.-]/g, "_")}.mprt`.toLowerCase()]));
    const named = new Set(left.values());
    /** @type {Record<string, { path: string, content: string }>} */
    const found = {};
    const listed = (/** @type {string} */ folder) => fs.readdir(folder, { withFileTypes: true });
    const searched = [];
    for (const folder of folders.search) searched.push(...(await foldersToSearch(listed, path, folder, folders.subfolders.includes(folder))));
    for (const root of options?.searchFolders === false ? [work(), folders.library] : [work(), ...searched, folders.library]) {
      if (left.size === 0) break;
      if (relativeTo(path, work(), root) === null) continue;
      let entries;
      try {
        entries = await fs.readdir(root, { withFileTypes: true });
      } catch {
        continue;
      }
      const files = entries.filter((each) => each.isFile() && /\.mprt$/i.test(each.name)).sort((a, b) => Number(named.has(b.name.toLowerCase())) - Number(named.has(a.name.toLowerCase())));
      for (const each of files) {
        if (left.size === 0) break;
        const file = path.join(root, each.name);
        try {
          const stat = await fs.stat(file);
          const stamp = `${stat.size}:${stat.mtimeMs}`;
          const cached = identities.get(file);
          if (cached && cached.stamp === stamp && !left.has(cached.id)) continue;
          const content = await readSmall(file);
          const id = identityOf(content);
          identities.set(file, { stamp, id });
          if (id !== null && left.has(id)) {
            found[id] = { path: relativeOf(file), content };
            left.delete(id);
          }
        } catch {
          // An unreadable file is not the part.
        }
      }
    }
    return found;
  });

  const pick = async (/** @type {Electron.BrowserWindow} */ window, /** @type {unknown} */ title) => {
    const result = await dialog.showOpenDialog(window, { title: typeof title === "string" ? title : undefined, filters: FILTERS, properties: ["openFile"] });
    return result.canceled || !result.filePaths[0] ? null : fs.realpath(result.filePaths[0]);
  };
  // A part found outside the folders makes its folder a search folder, so that it is found again
  // at the next open of the assembly that now names it.
  ipc.handle("monge3d:pick-part", async (event, title) => {
    const file = await pick(owner(event), title);
    if (!file) return null;
    const relative = relativeOf(file);
    const content = await readSmall(file);
    const folder = path.dirname(file);
    if (await inside(file, [work(), ...folders.search])) return { path: relative, content };
    folders = { ...folders, search: [...folders.search, folder] };
    await keep();
    return { path: relative, content, added: folder };
  });
  // The folder of a file opened is only proposed: the page makes it the work folder once the file
  // is open, and only when no part saved elsewhere is open.
  const read = async (/** @type {string} */ file) => {
    const content = await readSmall(file);
    const inWork = folders.work !== null && (await inside(file, [folders.work]));
    pending = inWork ? null : path.dirname(file);
    return { path: inWork ? relativeOf(file) : path.basename(file), content, inWork, folder: path.dirname(file), file };
  };
  ipc.handle("monge3d:open-part", async (event, title) => {
    const file = await pick(owner(event), title);
    return file ? read(file) : null;
  });
  // A file dropped on the window: no dialog, so only an existing `.mprt` file is read.
  ipc.handle("monge3d:open-path", async (event, file) => {
    owner(event);
    if (typeof file !== "string" || !path.isAbsolute(file) || !/\.mprt$/i.test(file)) throw new Error("only a Monge3D part file (.mprt) can be opened by a drop");
    return read(await fs.realpath(file));
  });
  ipc.handle("monge3d:adopt-opened-folder", async (event) => {
    owner(event);
    if (pending) {
      folders = { ...folders, work: pending };
      pending = null;
      await keep();
    }
    return shown();
  });

  // Everything is checked before anything is written, and the files go leaves first, the root
  // last: a failure never leaves an assembly naming a file that is not there.
  const journal = (/** @type {unknown} */ name) => {
    const resolved = resolveJournalPath(path, work(), name);
    if ("error" in resolved) throw new Error(resolved.error);
    return resolved.file;
  };
  ipc.handle("monge3d:list-journals", async (event) => {
    owner(event);
    const entries = await fs.readdir(work(), { withFileTypes: true });
    return entries.filter((entry) => entry.isFile() && !("error" in resolveJournalPath(path, work(), entry.name))).map((entry) => entry.name).sort();
  });
  ipc.handle("monge3d:read-journal", async (event, name) => {
    owner(event);
    const file = journal(name);
    if (!(await inside(file, [work()]))) throw new Error(`${name} is outside the work folder`);
    return readSmall(file);
  });
  ipc.handle("monge3d:write-journal", async (event, name, content) => {
    owner(event);
    const file = journal(name);
    if (typeof content !== "string" || content.length > MAX_BYTES) throw new Error(`${name} has no content to write`);
    const held = await fs.realpath(file).catch(() => file);
    if (!isInside(path, work(), held)) throw new Error(`${name} is outside the work folder`);
    await fs.writeFile(file, content, "utf8");
  });
  ipc.handle("monge3d:write-parts", async (event, files) => {
    owner(event);
    if (!Array.isArray(files)) throw new Error("no files to write");
    const root = work();
    /** @type {string[]} */
    const written = [];
    try {
      const planned = [];
      for (const each of files) {
        const file = absolute(each?.path);
        const common = isInside(path, folders.library, file);
        if (!common && !isInside(path, root, file)) throw new Error(`${each.path} is outside the work folder`);
        if (typeof each.content !== "string" || each.content.length > MAX_BYTES || typeof each.part !== "string") throw new Error(`${each.path} has no content to write`);
        if (common && !isMemberFile(each.content)) throw new Error(`${each.path} is not a family member: the standard parts folder holds members only`);
        if (common) await fs.mkdir(folders.library, { recursive: true });
        if (!(await inside(await existingAbove(file), [common ? await fs.realpath(folders.library) : root]))) throw new Error(`${each.path} is outside the work folder`);
        const held = await readSmall(file).catch((error) => (error.code === "ENOENT" ? null : ""));
        if (held !== null && !holdsPart(held, each.part)) throw new Error(`${each.path} holds another part or a file of another program: it is not overwritten. Give the part another name with Save As`);
        planned.push({ file, relative: each.path, content: each.content });
      }
      for (const { file, relative, content } of planned.reverse()) {
        await writeFile(file, content);
        written.push(relative);
      }
      return { written };
    } catch (error) {
      return { written, error: error instanceof Error ? error.message : String(error) };
    }
  });

  // Export Assembly: the folder chosen in the dialog takes the files, paths relative to it; a file there that
  // holds another part is never overwritten.
  ipc.handle("monge3d:export-parts", async (event, files) => {
    if (!Array.isArray(files)) throw new Error("no files to write");
    const folder = await chooseFolder(owner(event), "Export Assembly");
    if (!folder) return null;
    /** @type {string[]} */
    const written = [];
    try {
      const planned = [];
      for (const each of files) {
        const resolved = resolvePagePath(path, folder, each?.path);
        if ("error" in resolved) throw new Error(resolved.error);
        if (!isInside(path, folder, resolved.file)) throw new Error(`${each.path} is outside the folder chosen`);
        if (typeof each.content !== "string" || each.content.length > MAX_BYTES || typeof each.part !== "string") throw new Error(`${each.path} has no content to write`);
        const held = await readSmall(resolved.file).catch((error) => (error.code === "ENOENT" ? null : ""));
        if (held !== null && !holdsPart(held, each.part)) throw new Error(`${each.path} in ${folder} holds another part: nothing was exported`);
        planned.push({ file: resolved.file, relative: each.path, content: each.content });
      }
      for (const { file, relative, content } of planned.reverse()) {
        await writeFile(file, content);
        written.push(relative);
      }
      return { folder, written };
    } catch (error) {
      return { folder, written, error: error instanceof Error ? error.message : String(error) };
    }
  });

  // A duplicate of a member relinked to the standard parts folder: removed from the work folder only, and only
  // while it holds the same member as its copy `kept` in the standard parts folder, so that nothing is lost.
  ipc.handle("monge3d:remove-parts", async (event, files) => {
    owner(event);
    if (!Array.isArray(files)) throw new Error("no files to remove");
    /** @type {string[]} */
    const removed = [];
    for (const each of files) {
      const file = absolute(each?.path);
      if (!isInside(path, work(), file) || isInside(path, folders.library, file) || !(await inside(file, [work()]).catch(() => false))) continue;
      const kept = absolute(each?.kept);
      if (!isInside(path, folders.library, kept)) continue;
      const held = await readSmall(file).catch(() => null);
      const copy = await readSmall(kept).catch(() => null);
      if (held === null || copy === null || !sameMemberFile(held, copy, String(each.part))) continue;
      await fs.rm(file);
      removed.push(each.path);
    }
    return { removed };
  });
}
