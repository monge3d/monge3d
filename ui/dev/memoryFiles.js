// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Files of a journal held in memory, for tests and the evaluation on the real engine: the user's answer
// to each confirmation is `accept`, and what was asked is kept in `asked`.
import { TextEncoder } from "node:util";

const nameOf = (path) => path.replace(/^.*[\\/]/, "").replace(/\.[^.]*$/, "");
const textOf = (content) => (typeof content === "string" ? content : new TextDecoder().decode(content));

export function memoryFiles(client, { accept = true, shown } = {}) {
  const stored = new Map();
  const asked = [];
  return {
    stored,
    /** What a case starts with, for a check that nothing was written over. */
    given: new Map(),
    asked,
    exists: async (path) => stored.has(path),
    confirm: async (request) => {
      asked.push(request);
      return typeof accept === "function" ? accept(request) : accept;
    },
    open: async (path) => {
      const content = stored.get(path);
      const name = nameOf(path);
      let doc;
      if (/\.mprt$/i.test(path)) doc = (await client.openFile(textOf(content))).doc;
      else {
        doc = (await client.createPart(name)).doc;
        if (/\.stl$/i.test(path)) await client.importStl(doc, typeof content === "string" ? new TextEncoder().encode(content) : content);
        else await client.importStepFile(doc, textOf(content), name, /\.(igs|iges)$/i.test(path) ? "iges" : "step");
      }
      shown?.push(doc);
      return { doc, name };
    },
    saveAs: async (doc, path) => {
      stored.set(path, await client.saveToFile(doc));
      return path;
    },
    /** As `JournalHost.download`: an export kept as a file of the work folder. */
    download: (name, content) => void stored.set(name, content),
  };
}
