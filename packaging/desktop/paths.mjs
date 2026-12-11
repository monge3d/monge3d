// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The path checks of `partFiles.mjs`, apart so that they are tested on both `path.posix` and
// `path.win32` whatever the machine. Each takes the `path` module of the platform it checks for.

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/**
 * The absolute path of a path the page gives, relative to `work`, or why it is refused: only a
 * relative path to a `.mprt` file, or of the extensions `kinds` matches, with no drive, stream (`:`),
 * NUL or reserved name of Windows.
 *
 * @param {import("node:path").PlatformPath} path
 * @param {string} work
 * @param {unknown} relative
 * @param {RegExp} [kinds]
 * @returns {{ file: string } | { error: string }}
 */
export function resolvePagePath(path, work, relative, kinds = /\.mprt$/i) {
  if (typeof relative !== "string" || relative === "" || relative.includes("\0") || relative.includes(":")) return { error: `not the path of a part file: ${String(relative)}` };
  const slashed = relative.replaceAll("\\", "/");
  if (slashed.startsWith("/") || !kinds.test(slashed)) return { error: `not the path of a part file: ${relative}` };
  if (slashed.split("/").some((part) => RESERVED.test(part.replace(/\..*$/, "")))) return { error: `${relative} uses a name Windows reserves` };
  return { file: path.resolve(work, ...slashed.split("/")) };
}

/**
 * The absolute path of a journal the page names: a plain `.js` or `.py` file name at the top of `work`, or
 * why it is refused.
 *
 * @param {import("node:path").PlatformPath} path
 * @param {string} work
 * @param {unknown} name
 * @returns {{ file: string } | { error: string }}
 */
export function resolveJournalPath(path, work, name) {
  if (typeof name !== "string" || !/^[^/\\:\0]+\.(js|py)$/i.test(name) || name.startsWith(".")) return { error: `not the name of a journal: ${String(name)}` };
  if (RESERVED.test(name.replace(/\..*$/, ""))) return { error: `${name} uses a name Windows reserves` };
  return { file: path.resolve(work, name) };
}

/**
 * Whether `file` lies strictly inside `root`; both are real paths.
 *
 * @param {import("node:path").PlatformPath} path
 * @param {string} root
 * @param {string} file
 */
export function isInside(path, root, file) {
  const relative = path.relative(root, file);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/**
 * The path of `file` relative to `work`, with `/`, or null when no relative path reaches it: another
 * drive, or another share, under Windows.
 *
 * @param {import("node:path").PlatformPath} path
 * @param {string} work
 * @param {string} file
 */
export function relativeTo(path, work, file) {
  const relative = path.relative(work, file);
  return path.isAbsolute(relative) ? null : relative.split(path.sep).join("/");
}

/**
 * The folder a search folder or a file must share with the work folder for a relative path to
 * name it.
 *
 * @param {import("node:path").PlatformPath} path
 * @param {string} work
 * @param {string} folder
 */
export function sameVolume(path, work, folder) {
  return path.parse(path.resolve(work)).root.toLowerCase() === path.parse(path.resolve(folder)).root.toLowerCase();
}

// Parts are written as `monge3d-part`; `forge3d-part`, the working name, is read as well.
const isPartFile = (/** @type {any} */ file) => file?.format === "monge3d-part" || file?.format === "forge3d-part";

/**
 * Whether the text of a file is a Monge3D part of identity `part`. Any other file at that place,
 * a file of another program with the same extension included, is never overwritten.
 *
 * @param {string} content
 * @param {string} part
 */
export function holdsPart(content, part) {
  try {
    const file = JSON.parse(content);
    return isPartFile(file) && file.id === part;
  } catch {
    return false;
  }
}

/** @param {string} content */
export function identityOf(content) {
  try {
    const file = JSON.parse(content);
    return isPartFile(file) && typeof file.id === "string" ? file.id : null;
  } catch {
    return null;
  }
}

/**
 * Whether the text of a file is a Monge3D part that is a member of a family: what the standard parts folder
 * takes.
 *
 * @param {string} content
 */
export function isMemberFile(content) {
  try {
    const file = JSON.parse(content);
    return isPartFile(file) && typeof file.member === "object" && file.member !== null && typeof file.member.template === "string";
  } catch {
    return false;
  }
}

/**
 * Whether two texts are the same member file of identity `part`, whatever their spacing: a duplicate is removed
 * only when the standard parts folder holds exactly what it held.
 *
 * @param {string} duplicate
 * @param {string} kept
 * @param {string} part
 */
export function sameMemberFile(duplicate, kept, part) {
  if (!isMemberFile(duplicate) || !holdsPart(duplicate, part) || !holdsPart(kept, part)) return false;
  return JSON.stringify(JSON.parse(duplicate)) === JSON.stringify(JSON.parse(kept));
}

/**
 * The folders a search goes through for `root`: `root` alone, or with `below` every folder under it,
 * level by level and by name within a level, so that the file of a part nearest `root` wins. Hidden
 * folders and symbolic links are left out, so that no link leads out of the folder or round a loop;
 * past `limit` folders the walk stops, so that a folder chosen too high up costs a bounded time.
 *
 * @param {(folder: string) => Promise<{ name: string, isDirectory(): boolean }[]>} list
 * @param {import("node:path").PlatformPath} path
 * @param {string} root
 * @param {boolean} below
 * @param {number} [limit]
 */
export async function foldersToSearch(list, path, root, below, limit = 4096) {
  const found = [root];
  for (let next = 0; below && next < found.length && found.length < limit; next += 1) {
    let entries;
    try {
      entries = await list(found[next]);
    } catch {
      continue;
    }
    const names = entries.filter((each) => each.isDirectory() && !each.name.startsWith(".")).map((each) => each.name).sort();
    for (const name of names.slice(0, limit - found.length)) found.push(path.join(found[next], name));
  }
  return found;
}
