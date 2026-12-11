// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ closing: [] as number[], finish: () => {}, asked: [] as { title: string; roots: readonly number[]; asking: boolean }[] }));

vi.mock("./controller", () => ({
  engine: {
    closeDocument: (doc: number) =>
      new Promise<void>((resolve) => {
        h.closing.push(doc);
        h.finish = resolve;
      }),
  },
  sketchInProgress: () => false,
  cancelCommand: async () => undefined,
  select: () => undefined,
  dropRotationReference: () => undefined,
  detachViewport: () => undefined,
  showNoPart: () => undefined,
}));
vi.mock("./assembly", () => ({ placedComponentDatums: () => [], workPart: () => null }));
vi.mock("./arrangements", () => ({ shownMesh: () => null }));
vi.mock("./saveParts", () => ({
  askBeforeClosing: (title: string, roots: readonly number[]) => void h.asked.push({ title, roots, asking: true }),
  saveBeforeClosing: (title: string, roots: readonly number[]) => void h.asked.push({ title, roots, asking: false }),
  openRoots: () => [2, 1],
}));

import { closePart, requestCloseAll, requestSaveAllAndClose, tabMenuItems } from "./partWindows";
import { store } from "./store";
import { NO_WINDOWS, opened } from "./windows";

describe("closing a part", () => {
  it("takes its window away before the engine has freed the part", async () => {
    store.set({
      doc: 1,
      openParts: [{ doc: 1, name: "Bracket", dirty: false, assembly: false, components: false }],
      windowLayout: opened(NO_WINDOWS, { id: 1, doc: 1 }),
      displayStack: [1],
    });
    await closePart(1);
    expect(h.closing).toEqual([1]);
    expect(store.get().openParts).toEqual([]);
    expect(store.get().windowLayout.windows).toEqual([]);
    h.finish();
  });
});

describe("Close All", () => {
  const two = () =>
    store.set({
      doc: 2,
      openParts: [
        { doc: 1, name: "Bracket", dirty: true, assembly: false, components: false },
        { doc: 2, name: "Plate", dirty: false, assembly: false, components: false },
      ],
      windowLayout: opened(opened(NO_WINDOWS, { id: 1, doc: 1 }), { id: 2, doc: 2 }),
    });

  it("asks once for every part open, the displayed one first; Save All and Close writes them without asking", () => {
    two();
    h.asked.length = 0;
    requestCloseAll();
    requestSaveAllAndClose();
    expect(h.asked).toEqual([
      { title: "Close All Parts", roots: [2, 1], asking: true },
      { title: "Save All and Close", roots: [2, 1], asking: false },
    ]);
  });

  it("asks nothing with no part open", () => {
    store.set({ doc: null, openParts: [], windowLayout: NO_WINDOWS });
    h.asked.length = 0;
    requestCloseAll();
    expect(h.asked).toEqual([]);
  });

  it("is in the menu of a tab, after Close", () => {
    two();
    const labels = tabMenuItems(2).map((each) => each.label);
    expect(labels.slice(labels.indexOf("Close"), labels.indexOf("Close") + 3)).toEqual(["Close", "Close All", "Close All Others"]);
  });
});
