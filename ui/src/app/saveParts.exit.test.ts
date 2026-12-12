// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ModifiedFile } from "./partFilesModel";

const h = vi.hoisted(() => ({
  runs: [] as Promise<void>[],
  rows: [] as ModifiedFile[] | Error,
  written: [] as number[][],
  writes: true,
  sketch: false,
  quits: 0,
  asked: null as null | (() => void),
}));

vi.mock("../desktop", () => ({
  desktop: {
    onCloseRequested: (callback: () => void) => void (h.asked = callback),
    quit: async () => void (h.quits += 1),
  },
}));
vi.mock("./controller", () => ({
  engine: {
    partDocumentState: async (doc: number) => ({ saved: false, part: { id: `part${doc}`, name: `part${doc}` }, memberEdited: false }),
    assemblyState: async () => null,
  },
  run: (action: () => Promise<void>) => {
    const done = action().catch(() => undefined);
    h.runs.push(done);
    return done;
  },
  sketchInProgress: () => h.sketch,
  refresh: async () => undefined,
  refreshSavedFlags: async () => undefined,
  showDocument: async () => undefined,
  writePartFile: async () => undefined,
}));
vi.mock("./assembly", () => ({ drawComponents: () => undefined, workPart: () => null }));
vi.mock("./partFiles", () => ({
  changedWorkFiles: async () => {
    if (h.rows instanceof Error) throw h.rows;
    return h.rows;
  },
  saveWorkFilesOf: async (_roots: number[], docs: number[]) => (h.written.push([...docs]), h.writes),
  unwrittenDocs: () => [],
}));
vi.mock("./openFile", () => ({ uniquePartName: (name: string) => name }));

import { cancelSaveParts, closeWithoutSaving, guardQuitting, saveChecked, savePartsNow, toggleRow, unsavedChanges } from "./saveParts";
import { store } from "./store";

async function settle(): Promise<void> {
  for (let seen = -1; seen !== h.runs.length; ) {
    seen = h.runs.length;
    await Promise.all(h.runs);
  }
}

const row = (doc: number, name: string): ModifiedFile => ({ doc, part: `part${doc}`, name, file: `${name}.mprt`, state: "modified" });

describe("closing the desktop window with parts open", () => {
  guardQuitting();
  const closeWindow = async () => {
    h.asked?.();
    await settle();
  };

  beforeEach(() => {
    cancelSaveParts();
    h.runs.length = 0;
    h.written.length = 0;
    h.writes = true;
    h.sketch = false;
    h.quits = 0;
    h.rows = [row(1, "Bracket"), row(3, "Housing")];
    store.set({
      doc: 2,
      openParts: [
        { doc: 1, name: "Bracket", dirty: true, assembly: false, components: false },
        { doc: 2, name: "Plate", dirty: false, assembly: false, components: false },
        { doc: 3, name: "Housing", dirty: true, assembly: false, components: false },
      ],
    });
  });

  it("listens to the shell from the start", () => {
    expect(h.asked).toBeTypeOf("function");
  });

  it("quits at once when no file has changes", async () => {
    h.rows = [];
    await closeWindow();
    expect(savePartsNow().open).toBe(false);
    expect(h.quits).toBe(1);
  });

  it("asks Exit with every file with changes checked, and quits on nothing yet", async () => {
    await closeWindow();
    const asked = savePartsNow();
    expect(asked.open).toBe(true);
    expect(asked.closing?.title).toBe("Exit");
    expect(asked.closing?.exit).toBe(true);
    expect(asked.closing?.discard).toBe(true);
    expect(asked.rows.map((each) => each.name)).toEqual(["Bracket", "Housing"]);
    expect([...asked.checked].sort()).toEqual([1, 3]);
    expect(h.quits).toBe(0);
  });

  it("Save and Exit writes the files checked, then quits", async () => {
    await closeWindow();
    toggleRow(3);
    saveChecked();
    await settle();
    expect(h.written).toEqual([[1]]);
    expect(h.quits).toBe(1);
  });

  it("a save refused or failed does not quit", async () => {
    h.writes = false;
    await closeWindow();
    saveChecked();
    await settle();
    expect(h.written).toEqual([[1, 3]]);
    expect(h.quits).toBe(0);
  });

  it("Exit Without Saving quits and writes nothing", async () => {
    await closeWindow();
    closeWithoutSaving();
    await settle();
    expect(h.written).toEqual([]);
    expect(h.quits).toBe(1);
  });

  it("Cancel keeps the program open, and a later close asks again", async () => {
    await closeWindow();
    cancelSaveParts();
    await settle();
    expect(h.quits).toBe(0);
    expect(savePartsNow().open).toBe(false);
    await closeWindow();
    expect(savePartsNow().closing?.exit).toBe(true);
  });

  it("a second close while the question is open keeps it as it stands", async () => {
    await closeWindow();
    toggleRow(1);
    await closeWindow();
    expect(savePartsNow().open).toBe(true);
    expect([...savePartsNow().checked]).toEqual([3]);
    expect(h.quits).toBe(0);
  });

  it("a list the engine cannot give still offers Exit Without Saving", async () => {
    h.rows = new Error("the engine stopped");
    await closeWindow();
    expect(savePartsNow().open).toBe(true);
    expect(savePartsNow().rows).toEqual([]);
    closeWithoutSaving();
    await settle();
    expect(h.quits).toBe(1);
  });

  it("is refused during a sketch, which has to end first", async () => {
    h.sketch = true;
    await closeWindow();
    expect(savePartsNow().open).toBe(false);
    expect(h.quits).toBe(0);
    expect(store.get().status).toBe("Finish or exit the sketch before exiting");
  });
});

describe("the browser's question when the page is left", () => {
  it("is asked when a part open has changes, by the stars of the tabs", () => {
    const parts = [
      { doc: 1, name: "Bracket", dirty: false, assembly: false, components: false },
      { doc: 2, name: "Plate", dirty: false, assembly: false, components: false },
    ];
    expect(unsavedChanges({ doc: 1, dirty: false, openParts: parts })).toBe(false);
    expect(unsavedChanges({ doc: 1, dirty: true, openParts: parts })).toBe(true);
    expect(unsavedChanges({ doc: 1, dirty: false, openParts: [parts[0]!, { ...parts[1]!, dirty: true }] })).toBe(true);
    expect(unsavedChanges({ doc: null, dirty: true, openParts: [] })).toBe(false);
  });
});
