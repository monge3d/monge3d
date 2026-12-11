// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ written: [] as string[], runs: [] as Promise<void>[], saved: new Set<number>() }));

vi.mock("../desktop", () => ({ desktop: undefined }));
vi.mock("./controller", () => ({
  engine: {
    partDocumentState: async (doc: number) => ({ saved: h.saved.has(doc), part: { id: `part${doc}`, name: `part${doc}` }, memberEdited: false }),
    assemblyState: async () => null,
  },
  run: (action: () => Promise<void>) => {
    const done = action();
    h.runs.push(done);
    return done;
  },
  refresh: async () => undefined,
  refreshSavedFlags: async () => undefined,
  showDocument: async () => undefined,
  writePartFile: async (_doc: number, name: string) => void h.written.push(name),
}));
vi.mock("./assembly", () => ({ drawComponents: () => undefined, workPart: () => null }));
vi.mock("./partFiles", () => ({ changedWorkFiles: async () => [], saveWorkFilesOf: async () => true, unwrittenDocs: () => [] }));
vi.mock("./openFile", () => ({ uniquePartName: (name: string) => name }));

import { askBeforeClosing, cancelSaveParts, closeWithoutSaving, openRoots, saveBeforeClosing, saveChecked, savePartsNow } from "./saveParts";
import { store } from "./store";

/** Every `run` started, the ones they start included, finished. */
async function settle(): Promise<void> {
  for (let seen = -1; seen !== h.runs.length; ) {
    seen = h.runs.length;
    await Promise.all(h.runs);
  }
}

describe("Close All with parts that have changes", () => {
  let closed = 0;
  const closeAll = async () => void (closed += 1);

  beforeEach(() => {
    closed = 0;
    h.written.length = 0;
    h.runs.length = 0;
    // Bracket and Housing have changes, Plate has none.
    h.saved = new Set([2]);
    store.set({
      doc: 2,
      openParts: [
        { doc: 1, name: "Bracket", dirty: true, assembly: false, components: false },
        { doc: 2, name: "Plate", dirty: false, assembly: false, components: false },
        { doc: 3, name: "Housing", dirty: true, assembly: false, components: false },
      ],
    });
  });

  const ask = async () => {
    askBeforeClosing("Close All Parts", openRoots(), closeAll);
    await settle();
  };

  it("asks once, listing every file with changes checked, and offers to close without saving", async () => {
    expect(openRoots()).toEqual([2, 1, 3]);
    await ask();
    const asked = savePartsNow();
    expect(asked.open).toBe(true);
    expect(asked.closing?.title).toBe("Close All Parts");
    expect(asked.rows.map((each) => each.name)).toEqual(["Bracket", "Housing"]);
    expect([...asked.checked].sort()).toEqual([1, 3]);
    expect(asked.closing?.discard).toBe(true);
    expect(closed).toBe(0);
  });

  it("Save and Close writes the files checked, then closes every part", async () => {
    await ask();
    saveChecked();
    await settle();
    expect(h.written).toEqual(["Bracket", "Housing"]);
    expect(closed).toBe(1);
    expect(savePartsNow().open).toBe(false);
  });

  it("Close Without Saving closes every part and writes nothing", async () => {
    await ask();
    closeWithoutSaving();
    await settle();
    expect(h.written).toEqual([]);
    expect(closed).toBe(1);
  });

  it("Cancel keeps every part open and writes nothing", async () => {
    await ask();
    cancelSaveParts();
    await settle();
    expect(h.written).toEqual([]);
    expect(closed).toBe(0);
    expect(savePartsNow().open).toBe(false);
  });

  it("closes at once when no file has changes", async () => {
    h.saved = new Set([1, 2, 3]);
    store.set({ openParts: store.get().openParts.map((each) => ({ ...each, dirty: false })) });
    await ask();
    expect(savePartsNow().open).toBe(false);
    expect(closed).toBe(1);
  });

  it("Save All and Close writes every file with changes without a question, then closes", async () => {
    saveBeforeClosing("Save All and Close", openRoots(), closeAll);
    await settle();
    expect(savePartsNow().open).toBe(false);
    expect(h.written).toEqual(["Bracket", "Housing"]);
    expect(closed).toBe(1);
  });
});
