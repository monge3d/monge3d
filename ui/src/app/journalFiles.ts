// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { desktop } from "../desktop";
import type { FileRequest, JournalFiles } from "../macro/files";
import { openFileNow, savePart } from "./controller";
import { openPartFile } from "./partFiles";
import { store } from "./store";

const nameOf = (path: string) => path.replace(/^.*[\\/]/, "");

/** Yes or No in the window's confirmation; closing it any other way is No. */
export function askUser(request: FileRequest): Promise<boolean> {
  const name = nameOf(request.path);
  return new Promise((resolve) => {
    let accepted = false;
    const asked = {
      title: request.action === "open" ? "Open" : "Save As",
      message: `${request.action === "open" ? "Open" : "Save as"} ${request.path} (${request.format})?`,
      lines: request.replaces ? [`${name} is replaced.`] : [],
      listLabel: "File",
      accept: request.action === "open" ? "Open" : "Save",
      action: () => void (accepted = true),
    };
    store.set({ confirm: asked });
    const stop = store.subscribe(() => {
      if (store.get().confirm === asked) return;
      stop();
      // `Confirm` closes the box before it calls `action`: the answer is read once both happened.
      queueMicrotask(() => resolve(accepted));
    });
  });
}

/** The files of a journal in the window: the work folder on the desktop, the downloads of a browser, which open nothing by name. */
export function windowFiles(): JournalFiles {
  const shell = desktop;
  const readModel = shell?.readModel?.bind(shell);
  return {
    exists: async (path) => (shell?.modelInfo ? (await shell.modelInfo(path).catch(() => null)) !== null : false),
    confirm: askUser,
    ...(readModel
      ? {
          open: async (path: string) => {
            const bytes = new Uint8Array(await readModel(path));
            const before = store.get().doc;
            store.set({ alert: null });
            if (/\.mprt$/i.test(path)) await openPartFile(new TextDecoder().decode(bytes), nameOf(path), path);
            else await openFileNow(new File([bytes], nameOf(path)));
            const { doc, fileName, alert } = store.get();
            if (doc === null || doc === before) throw new Error(alert ?? `${path} was not opened: it may be open already`);
            return { doc, name: fileName };
          },
        }
      : {}),
    saveAs: async (doc, path) => {
      if (store.get().doc !== doc) throw new Error("the document is no longer displayed: usePart(doc) of it first");
      const name = nameOf(path).replace(/\.mprt$/i, "");
      store.set({ alert: null });
      await savePart(name, false);
      const { fileName, alert } = store.get();
      if (fileName !== name) throw new Error(alert ?? `${path} was not written`);
      return path;
    },
  };
}
