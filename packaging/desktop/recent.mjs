// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The recently opened part files: kept in the user's data folder, told to the system's own recent
// documents (the Windows taskbar jump list, the macOS dock menu), and read for the picture each file carries.
import { promises as fs } from "node:fs";

/** What a reader of the head of a part file sees; decision 231 fixes the layout. */
const HEAD = 4 * 1024 * 1024;
const THUMBNAIL = /^{\s*"thumbnail"\s*:\s*"([A-Za-z0-9+/=]*)"/;
export const KEPT = 20;

/** The base64 picture a part file's text begins with, or null. */
export function thumbnailOf(head) {
  return THUMBNAIL.exec(head)?.[1] || null;
}

/** The absolute `.mprt` paths of a saved list, at most `KEPT`, in order. */
export function pathsOf(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const paths = parsed.map((each) => each?.path).filter((each) => typeof each === "string" && /\.mprt$/i.test(each) && /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(each));
  return paths.slice(0, KEPT);
}

async function head(file) {
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.alloc(HEAD);
    const { bytesRead } = await handle.read(buffer, 0, HEAD, 0);
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await handle.close();
  }
}

export function registerRecent(owner, ipc, store, system) {
  ipc.handle("monge3d:recent-read", async (event) => (owner(event), fs.readFile(store, "utf8").catch(() => null)));
  ipc.handle("monge3d:recent-write", async (event, text) => {
    owner(event);
    if (typeof text !== "string" || text.length > 1_000_000) throw new Error("the recent files list is not text");
    const paths = pathsOf(text);
    await fs.writeFile(store, text);
    system.clearRecentDocuments();
    // The system shows the last added first: oldest first.
    for (const each of [...paths].reverse()) system.addRecentDocument(each);
  });
  ipc.handle("monge3d:recent-info", async (event, paths) => {
    owner(event);
    if (!Array.isArray(paths)) throw new Error("no files to look at");
    return Promise.all(
      paths.slice(0, KEPT).filter((each) => typeof each === "string").map(async (each) => {
        try {
          return { path: each, missing: false, thumbnail: thumbnailOf(await head(each)) };
        } catch {
          return { path: each, missing: true, thumbnail: null };
        }
      }),
    );
  });
}
