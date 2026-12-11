// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { journalSession, type JournalEngine, type JournalHost } from "./api";
import type { FileRequest, JournalFiles } from "./files";

const engine = { steps: async () => 0 } as unknown as JournalEngine;

const filesOf = (held: string[], accept: boolean, opens = true) => {
  const asked: FileRequest[] = [];
  const written: string[] = [];
  const files: JournalFiles = {
    exists: async (path) => held.includes(path),
    confirm: async (request) => (asked.push(request), accept),
    ...(opens ? { open: async () => ({ doc: 12, name: "bracket" }) } : {}),
    saveAs: async (_doc, path) => (written.push(path), path),
  };
  return { files, asked, written };
};
const session = (files?: JournalFiles) => {
  const host: JournalHost = { name: "plate", save: async () => {}, createPart: async () => 9, show: async () => {}, ...(files ? { files } : {}) };
  return journalSession(engine, 4, host).api;
};

describe("openFile and saveAs", () => {
  it("open a file the user accepts, which becomes the current document", async () => {
    const { files, asked } = filesOf(["bracket.stp"], true);
    const api = session(files);
    expect(await api.openFile("bracket.stp")).toEqual({ doc: 12, name: "bracket", format: "STEP" });
    expect(asked).toEqual([{ action: "open", path: "bracket.stp", format: "STEP", replaces: false }]);
    expect(await api.currentPart()).toBe(12);
  });

  it("answer the user's no in words and change nothing", async () => {
    const { files, written } = filesOf(["plate.mprt"], false);
    const api = session(files);
    expect(await api.openFile("plate.mprt")).toEqual({ declined: "the user said no: plate.mprt was not opened. Do not ask again unless they ask for it" });
    expect(await api.saveAs("plate")).toEqual({ declined: "the user said no: plate.mprt was not saved. Do not ask again unless they ask for it" });
    expect(written).toEqual([]);
    expect(await api.currentPart()).toBe(4);
  });

  it("tell the user Save As replaces a file that is there", async () => {
    const { files, asked, written } = filesOf(["plate.mprt"], true);
    expect(await session(files).saveAs("plate.mprt")).toEqual({ path: "plate.mprt", replaced: true });
    expect(asked[0]?.replaces).toBe(true);
    expect(written).toEqual(["plate.mprt"]);
  });

  it("are refused, saying what to do, for a format, a folder, a missing file or a run without files", async () => {
    const { files } = filesOf([], true);
    const api = session(files);
    await expect(api.openFile("plate.dwg")).rejects.toThrow("openFile reads Monge3D parts and assemblies (.mprt), STEP (.step, .stp), IGES (.igs, .iges) and STL (.stl) files; plate.dwg is none of them");
    await expect(api.openFile("plate.step")).rejects.toThrow("there is no file plate.step in the work folder or the search folders: ask the user for its name");
    await expect(api.saveAs("plate.step")).rejects.toThrow("saveAs writes a Monge3D part (.mprt); plate.step is an export: exportStep(fileName)");
    await expect(api.saveAs("out/plate")).rejects.toThrow("saveAs takes a file name, written in the work folder; out/plate names a folder");
    await expect(api.saveAs("")).rejects.toThrow(/is a file name or a path relative to the work folder/);
    await expect(session().saveAs("plate")).rejects.toThrow("this run reaches no file: the user opens it with File > Open, or saves with File > Save As");
    await expect(session(filesOf(["a.step"], true, false).files).openFile("a.step")).rejects.toThrow("this window opens no file by its name: the user opens it with File > Open");
  });
});
