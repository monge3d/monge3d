// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const sheets = [
    { id: 1, name: "Sheet 1", width: 420, height: 297 },
    { id: 2, name: "Sheet 2", width: 420, height: 297 },
  ];
  return {
    sheets,
    ui: {} as Record<string, unknown>,
    views: [] as Record<string, unknown>[],
    shownSheet: sheets[0] as { id: number; name: string; width: number; height: number },
    centres: {} as Record<number, [number, number]>,
    refuse: null as number | null,
    calls: [] as string[],
  };
});

vi.mock("./drawing", () => ({
  drawingUi: {
    get: () => h.ui,
    set: (patch: Record<string, unknown>) => {
      if ("selected" in patch && !("alsoViews" in patch)) h.ui.alsoViews = [];
      Object.assign(h.ui, patch);
    },
  },
  displayedDrawing: () => ({ doc: 1, revision: 1, drawing: { views: h.views, sheets: h.sheets } }),
  shownSheet: () => h.shownSheet,
  openSheet: (id: number) => {
    h.shownSheet = h.sheets.find((sheet) => sheet.id === id)!;
    h.ui.selected = { kind: "sheet", id };
    h.ui.alsoViews = [];
  },
  curvesForView: (_curves: unknown, _doc: number, view: { id: number; frame: { origin: [number, number] } }) => {
    const at = h.centres[view.id];
    return at ? { origin: view.frame.origin, bounds: { min: [at[0] - 10, at[1] - 10], max: [at[0] + 10, at[1] + 10] } } : undefined;
  },
  changedTogether: async (action: (doc: number) => Promise<void>) => {
    try {
      await action(1);
      return true;
    } catch (error) {
      h.calls.push(`refused: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  },
}));

vi.mock("../app/controller", () => {
  const take = (name: string) => async (_doc: number, id: number, changes?: unknown) => {
    h.calls.push(`${name} ${id} ${JSON.stringify(changes ?? {})}`);
    if (h.refuse === id) throw new Error("refused");
    return 100 + id;
  };
  return { engine: { updateDrawingView: take("update"), removeDrawingView: take("remove"), copyDrawingView: take("copy") }, refresh: async () => undefined, run: async (action: () => Promise<void>) => action() };
});

import { store } from "../app/store";
import { addViewToSelection, alignClick, clickViewNode, copyViews, cutViews, endViewPicks, pasteViews, removeViewFromSelection, removeViews, selectedViews, setAlignment, startViewAlignment, viewsForMenu, type ViewAlignCommand } from "./viewArrange";

const view = (id: number, type: string, extra: Record<string, unknown> = {}) => ({ id, name: `V${id}`, type, sheet: 1, frame: { origin: [100 * id, 100] }, ...extra });
const command = () => h.ui.command as ViewAlignCommand;
const status = () => store.get().status;

beforeEach(() => {
  h.shownSheet = h.sheets[0]!;
  h.calls.length = 0;
  h.refuse = null;
  h.ui = { selected: null, alsoViews: [], viewClipboard: null, command: null, curves: {} };
  // 1 base with a projected view 2 to its right and a base 3 elsewhere; 4 is a projected view below 3; 5 sits on sheet 2.
  h.views = [view(1, "base"), view(2, "projected", { parent: 1, side: "right" }), view(3, "base"), view(4, "projected", { parent: 3, side: "bottom" }), view(5, "base", { sheet: 2 }), view(6, "section", { parent: 1, side: "top" })];
  h.centres = { 1: [100, 200], 2: [160, 200], 3: [300, 220], 4: [300, 150], 5: [50, 50], 6: [100, 260] };
  store.set({ status: "" });
});

describe("selecting views", () => {
  it("accumulates plain clicks on the sheet, takes a view out with Shift, and keeps a view already selected", () => {
    addViewToSelection(1);
    addViewToSelection(3);
    addViewToSelection(1);
    expect(selectedViews()).toEqual([1, 3]);
    removeViewFromSelection(1);
    expect(selectedViews()).toEqual([3]);
    removeViewFromSelection(4);
    expect(selectedViews()).toEqual([3]);
    removeViewFromSelection(3);
    expect(selectedViews()).toEqual([]);
  });

  it("starts again from a plain click in the navigator, toggles with Ctrl and selects a range with Shift from the first view", () => {
    clickViewNode(1, "replace");
    clickViewNode(3, "toggle");
    expect(new Set(selectedViews())).toEqual(new Set([1, 3]));
    clickViewNode(3, "toggle");
    expect(selectedViews()).toEqual([1]);
    clickViewNode(4, "range");
    expect(new Set(selectedViews())).toEqual(new Set([1, 2, 3, 4]));
    clickViewNode(2, "range");
    expect(new Set(selectedViews())).toEqual(new Set([1, 2]));
    clickViewNode(3, "replace");
    expect(selectedViews()).toEqual([3]);
  });

  it("does not mix sheets: a view of another sheet opens it and is the whole selection", () => {
    clickViewNode(1, "replace");
    clickViewNode(2, "toggle");
    clickViewNode(5, "toggle");
    expect(h.shownSheet!.id).toBe(2);
    expect(selectedViews()).toEqual([5]);
    clickViewNode(1, "range");
    expect(h.shownSheet!.id).toBe(1);
    expect(selectedViews()).toEqual([1]);
  });

  it("acts on the selection from the menu of a view in it, and on that view alone from another", () => {
    addViewToSelection(1);
    addViewToSelection(3);
    expect(viewsForMenu(3)).toEqual([1, 3]);
    expect(viewsForMenu(4)).toEqual([4]);
    expect(selectedViews()).toEqual([4]);
  });
});

describe("View Alignment", () => {
  const start = (views: number[], method: ViewAlignCommand["method"] = "vertical") => {
    startViewAlignment(views);
    if (method !== "horizontal") setAlignment({ method });
  };
  const pickStationary = (view: number) => alignClick({ view, at: [0, 0], line: null });
  const updates = () => h.calls.filter((call) => call.startsWith("update")).map((call) => call.replace(/ \{.*/, ""));

  it("moves the views by the shift of their centres and stays open for the next stationary view", () => {
    start([3]);
    pickStationary(1);
    expect(h.calls).toEqual(['update 3 {"origin":[100,100]}']);
    expect(command().step).toBe("stationary");
    expect(command().error).toBe("");
  });

  it("does not move a view its parent, also to align, carries along", () => {
    // 1 and its projected view 2 aligned Vertical to 3: 2 goes with 1 and receives no move of its own.
    start([1, 2]);
    pickStationary(3);
    expect(h.calls).toEqual(['update 1 {"origin":[300,100]}']);
  });

  it("takes the view carried along without asking whether it takes the shift: Horizontal of a parent and its child moves the parent", () => {
    start([1, 2], "horizontal");
    pickStationary(3);
    expect(updates()).toEqual(["update 1"]);
    expect(command().error).toBe("");
  });

  it("refuses the whole alignment, moving nothing, when a view left cannot take the shift", () => {
    // 4 is projected below 3 and slides along y only; Vertical asks for a move along x.
    start([4, 1]);
    pickStationary(5);
    expect(h.calls).toEqual([]);
    expect(command().error).toContain("V4");
  });

  it("refuses a stationary view the views to align carry along", () => {
    start([1]);
    pickStationary(2);
    expect(h.calls).toEqual([]);
    expect(command().error).toContain("follows");
    pickStationary(6);
    expect(command().error).toContain("follows");
    pickStationary(1);
    expect(command().error).toContain("not one of");
  });

  it("refuses a stationary view that is not laid out yet, and a Point to Point of several views", () => {
    start([3]);
    h.centres = {};
    pickStationary(1);
    expect(command().error).toContain("not laid out");
    start([1, 3]);
    setAlignment({ alignment: "pointToPoint" });
    pickStationary(5);
    expect(command().error).toContain("one view at a time");
    expect(h.calls).toEqual([]);
  });

  it("aligns Point to Point by the points picked on each view", () => {
    start([3], "overlay");
    setAlignment({ alignment: "pointToPoint" });
    alignClick({ view: 1, at: [90, 190], line: null });
    expect(command().step).toBe("moving");
    alignClick({ view: 3, at: [310, 230], line: null });
    expect(h.calls).toEqual(['update 3 {"origin":[80,60]}']);
  });

  it("moves a view to the line square to a straight edge, and asks for the line first", () => {
    startViewAlignment([3]);
    setAlignment({ method: "perpendicular" });
    expect(command().step).toBe("line");
    alignClick({ view: null, at: [0, 0], line: null });
    expect(command().error).toContain("straight edge");
    alignClick({ view: null, at: [0, 0], line: [[0, 0], [0, 10]] });
    expect(command().step).toBe("stationary");
    pickStationary(1);
    // The line is vertical: the views are put at the height of the stationary one.
    expect(h.calls).toEqual(['update 3 {"origin":[300,80]}']);
  });

  it("forgets the line when the method leaves Perpendicular, so that coming back asks for it again", () => {
    startViewAlignment([3]);
    setAlignment({ method: "perpendicular" });
    alignClick({ view: null, at: [0, 0], line: [[0, 0], [0, 10]] });
    setAlignment({ method: "vertical" });
    expect(command().line).toBeNull();
    setAlignment({ method: "perpendicular" });
    expect(command().step).toBe("line");
  });

  it("picks the views on the sheet and goes on to the stationary view with Enter", () => {
    startViewAlignment([]);
    expect(command().step).toBe("views");
    endViewPicks();
    expect(command().error).toContain("Select the views");
    alignClick({ view: 3, at: [0, 0], line: null });
    alignClick({ view: 4, at: [0, 0], line: null });
    alignClick({ view: 4, at: [0, 0], line: null });
    expect(command().views).toEqual([3]);
    endViewPicks();
    expect(command().step).toBe("stationary");
  });

  it("starts at the stationary view when views are selected, and says where it stands", () => {
    startViewAlignment([1, 3]);
    expect(command().step).toBe("stationary");
    expect(status()).toContain("stationary view");
  });
});

describe("Delete, Cut, Copy and Paste", () => {
  it("removes the children first and several views in one action", async () => {
    removeViews([1, 2, 6]);
    await vi.waitFor(() => expect(h.calls).toHaveLength(3));
    const order = h.calls.map((call) => Number(call.split(" ")[1]));
    expect(order.indexOf(1)).toBe(2);
    expect(order).toHaveLength(3);
  });

  it("copies base and projected views, refuses a section view and says what to do", () => {
    copyViews([1, 2]);
    expect(h.ui.viewClipboard).toEqual({ doc: 1, views: [1, 2], cut: false });
    expect(status()).toBe("2 views copied: Paste puts the copy on the sheet shown");
    h.ui.viewClipboard = null;
    copyViews([1, 6]);
    expect(h.ui.viewClipboard).toBeNull();
    expect(status()).toContain("not copied alone");
  });

  it("says so when nothing is selected", () => {
    copyViews([]);
    expect(status()).toBe("Select the views to copy");
    cutViews([]);
    expect(status()).toBe("Select the views to cut");
    pasteViews();
    expect(status()).toContain("Nothing to paste");
  });

  it("pastes a copy parents first, on the sheet shown, selects the copies and keeps the clipboard", async () => {
    copyViews([2, 1]);
    h.shownSheet = h.sheets[1]!;
    pasteViews();
    await vi.waitFor(() => expect(status()).toBe("2 views pasted"));
    expect(h.calls.map((call) => call.split(" ").slice(0, 2).join(" "))).toEqual(["copy 1", "copy 2"]);
    expect(h.calls[0]).toContain('"sheet":2');
    expect(new Set(selectedViews())).toEqual(new Set([101, 102]));
    expect(h.ui.viewClipboard).not.toBeNull();
  });

  it("places a copy pasted on its own sheet beside the original", async () => {
    copyViews([3]);
    pasteViews();
    await vi.waitFor(() => expect(status()).toBe("1 view pasted"));
    expect(h.calls).toEqual(['copy 3 {"origin":[340,100]}']);
  });

  it("moves a view cut to the sheet shown, once, and the identity stays: it is updated, not copied", async () => {
    cutViews([5]);
    pasteViews();
    await vi.waitFor(() => expect(status()).toBe("1 view pasted"));
    expect(h.calls).toEqual(['update 5 {"sheet":1}']);
    expect(h.ui.viewClipboard).toBeNull();
    expect(selectedViews()).toEqual([5]);
  });

  it("refuses to paste a cut on the sheet the views are on, and counts only the views moved", async () => {
    cutViews([1]);
    pasteViews();
    expect(status()).toContain("on this sheet already");
    expect(h.calls).toEqual([]);
    h.ui.viewClipboard = { doc: 1, views: [1, 5], cut: true };
    pasteViews();
    await vi.waitFor(() => expect(status()).toBe("1 view pasted"));
    expect(h.calls).toEqual(['update 5 {"sheet":1}']);
  });

  it("drops a clipboard whose views are gone, and says so", () => {
    h.ui.viewClipboard = { doc: 1, views: [42], cut: false };
    pasteViews();
    expect(h.ui.viewClipboard).toBeNull();
    expect(status()).toContain("gone");
  });

  it("pastes in the drawing the views came from only", () => {
    h.ui.viewClipboard = { doc: 7, views: [1], cut: false };
    pasteViews();
    expect(status()).toContain("drawing they were cut or copied from");
    expect(h.calls).toEqual([]);
  });

  it("reports a refused view and keeps the clipboard", async () => {
    copyViews([1, 3]);
    h.shownSheet = h.sheets[1]!;
    h.refuse = 3;
    pasteViews();
    await vi.waitFor(() => expect(h.calls.some((call) => call.startsWith("refused"))).toBe(true));
    expect(h.calls.at(-1)).toContain("V3");
    expect(h.ui.viewClipboard).not.toBeNull();
  });
});
