// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import {
  recentWindows,
  KEPT_WINDOWS,
  activated,
  closed,
  cycledWindow,
  docked,
  dockedAll,
  dockedToMain,
  floatedAll,
  floatedGroup,
  floatedTab,
  floatsOf,
  frameOfWindow,
  groupOfWindow,
  tabOrder,
  withFloatBounds,
  groupsOf,
  moved,
  newWindowId,
  NO_WINDOWS,
  opened,
  partIcon,
  pictureBehind,
  pictureCurrent,
  pictureWithoutWork,
  shownAsKept,
  resized,
  resizedPane,
  survivingLayout,
  switchOrder,
  tabLabel,
  visibleWindows,
  windowForDoc,
  windowLabel,
  withPart,
  withPreset,
  type OpenPart,
  type WindowLayout,
} from "./windows";

const part = (doc: number, name = `p${doc}`, dirty = false): OpenPart => ({ doc, name, dirty, assembly: false, components: false });

/** One group holding a window per part, in order, the last one active. */
function layoutOf(...docs: number[]): WindowLayout {
  return docs.reduce((layout, doc) => opened(layout, { id: newWindowId(layout, doc), doc }), NO_WINDOWS);
}
const tabsOf = (layout: WindowLayout) => groupsOf(layout.root).map((group) => group.tabs);

describe("tabs", () => {
  it("adds a part once and updates it in place", () => {
    expect(withPart([part(1)], part(2)).map((each) => each.doc)).toEqual([1, 2]);
    expect(withPart([part(1), part(2)], part(1, "casing", true))).toEqual([part(1, "casing", true), part(2)]);
  });

  it("marks a part changed since it was saved with an asterisk", () => {
    expect(tabLabel(part(1, "bolt", true))).toBe("bolt*");
    expect(tabLabel(part(1, "bolt"))).toBe("bolt");
  });

  it("opens a window next to the active tab and makes it active", () => {
    const layout = opened(activated(layoutOf(1, 2, 3), 1), { id: 4, doc: 4 });
    expect(tabsOf(layout)).toEqual([[1, 4, 2, 3]]);
    expect(layout.active).toBe(4);
  });

  it("cycles forward and backward around the tabs of every group", () => {
    const layout = docked(layoutOf(1, 2, 3), 3, 1, "right");
    expect(cycledWindow(layout, 1)).toBe(1);
    expect(cycledWindow(activated(layout, 2), 1)).toBe(3);
    expect(cycledWindow(activated(layout, 1), -1)).toBe(3);
    expect(cycledWindow(NO_WINDOWS, 1)).toBeNull();
  });

  it("lists the active window first for Switch Window", () => {
    expect(switchOrder(activated(layoutOf(1, 2, 3), 2))).toEqual([2, 1, 3]);
  });
});

describe("closing windows", () => {
  it("shows the tab to the right of the one closed, else the one to its left", () => {
    expect(closed(activated(layoutOf(1, 2, 3), 2), 2).active).toBe(3);
    expect(closed(layoutOf(1, 2, 3), 3).active).toBe(2);
    expect(closed(activated(layoutOf(1, 2, 3), 1), 3).active).toBe(1);
    expect(closed(layoutOf(1), 1)).toMatchObject({ root: null, active: null, windows: [] });
  });

  it("removes a group left empty and gives its share to the others", () => {
    const three = docked(docked(layoutOf(1, 2, 3), 2, 1, "right"), 3, 2, "right");
    expect(tabsOf(three)).toEqual([[1], [2], [3]]);
    const two = closed(three, 2);
    expect(tabsOf(two)).toEqual([[1], [3]]);
    expect(two.root && "split" in two.root ? two.root.sizes.reduce((sum, size) => sum + size, 0) : 0).toBeCloseTo(1);
    expect(two.active).toBe(3);
    const one = closed(two, 3);
    expect(one.root).toEqual({ group: { id: 1, tabs: [1], active: 1 } });
  });
});

describe("tabs dragged", () => {
  it("moves a tab before another, within its group or into another group", () => {
    const layout = layoutOf(1, 2, 3, 4);
    expect(tabsOf(moved(layout, 4, 1, 2))).toEqual([[1, 4, 2, 3]]);
    expect(tabsOf(moved(layout, 1, 1, 3))).toEqual([[2, 3, 1, 4]]);
    expect(tabsOf(moved(layout, 1, 1, 4))).toEqual([[2, 3, 4, 1]]);
    const split = docked(layout, 4, 1, "right");
    const into = moved(split, 1, groupsOf(split.root)[1]!.id, 4);
    expect(tabsOf(into)).toEqual([[2, 3], [1, 4]]);
    expect(into.active).toBe(1);
  });

  it("removes the group a tab leaves empty", () => {
    const split = docked(layoutOf(1, 2), 2, 1, "bottom");
    expect(tabsOf(moved(split, 2, 1))).toEqual([[1, 2]]);
    expect(moved(split, 2, groupsOf(split.root)[1]!.id).root).toEqual(split.root);
  });

  it("splits a group on the side a tab is dropped, the new group sharing the group's place", () => {
    const side = docked(layoutOf(1, 2, 3), 3, 1, "left");
    expect(side.root).toMatchObject({ split: "row", sizes: [0.5, 0.5] });
    expect(tabsOf(side)).toEqual([[3], [1, 2]]);
    const again = docked(side, 2, 1, "right");
    expect(tabsOf(again)).toEqual([[3], [1], [2]]);
    expect(again.root && "split" in again.root ? again.root.sizes : []).toEqual([0.5, 0.25, 0.25]);
    const below = docked(again, 3, 2, "bottom");
    expect(below).toBe(again);
    const stacked = docked(side, 2, 1, "bottom");
    expect(stacked.root).toMatchObject({ split: "row", children: [{ group: { tabs: [3] } }, { split: "column" }] });
    expect(stacked.preset).toBeNull();
  });

  it("moves a separator inside a nested split", () => {
    const stacked = docked(docked(layoutOf(1, 2, 3), 3, 1, "left"), 2, 1, "bottom");
    const after = resizedPane(stacked, [1], 0, 0.1);
    expect(after.root && "split" in after.root && "split" in after.root.children[1]! ? after.root.children[1].sizes[0] : 0).toBeCloseTo(0.6);
  });
});

describe("Window Layout presets", () => {
  it("puts one window per group, the rest in the last group", () => {
    const layout = layoutOf(1, 2, 3, 4, 5);
    expect(tabsOf(withPreset(layout, "2-side"))).toEqual([[1], [2, 3, 4, 5]]);
    expect(withPreset(layout, "2-stacked").root).toMatchObject({ split: "column" });
    expect(tabsOf(withPreset(layout, "4"))).toEqual([[1], [2], [3], [4, 5]]);
    expect(withPreset(layout, "4").root).toMatchObject({ split: "column", children: [{ split: "row" }, { split: "row" }] });
    expect(withPreset(layout, "3-left").root).toMatchObject({ split: "row", children: [{ group: { tabs: [1] } }, { split: "column" }] });
  });

  it("makes no group without a window, and keeps the active window shown", () => {
    const two = activated(layoutOf(1, 2), 1);
    const six = withPreset(two, "6");
    expect(tabsOf(six)).toEqual([[1], [2]]);
    expect(six.root).toMatchObject({ split: "row" });
    expect(six.active).toBe(1);
    expect(visibleWindows(withPreset(layoutOf(1, 2, 3), "2-side"))).toEqual([1, 3]);
  });

  it("brings every window back into one group with Reset Layout", () => {
    const reset = withPreset(docked(layoutOf(1, 2, 3), 3, 1, "top"), "1");
    expect(tabsOf(reset)).toEqual([[3, 1, 2]]);
    expect(reset.preset).toBe("1");
  });
});

describe("New Window", () => {
  it("gives the same part a second window, numbered, renumbered once one closes", () => {
    const parts = [part(1, "casing", true), part(2, "bolt")];
    let layout = layoutOf(1, 2);
    expect(windowLabel(layout, parts, 1)).toBe("casing*");
    const id = newWindowId(layout, 1);
    expect(id).not.toBe(1);
    layout = opened(activated(layout, 1), { id, doc: 1 });
    expect(windowLabel(layout, parts, 1)).toBe("casing: 1*");
    expect(windowLabel(layout, parts, id)).toBe("casing: 2*");
    expect(windowForDoc(layout, 1)).toBe(id);
    layout = closed(layout, 1);
    expect(windowLabel(layout, parts, id)).toBe("casing*");
    expect(newWindowId(layout, 1)).toBe(1);
  });
});

describe("windows after a reload", () => {
  it("keeps the groups of the parts still open", () => {
    const saved = docked(layoutOf(1, 2, 3), 3, 1, "right");
    const back = survivingLayout(JSON.parse(JSON.stringify(saved)) as WindowLayout, [1, 3]);
    expect(tabsOf(back)).toEqual([[1], [3]]);
    expect(back.active).toBe(3);
  });

  it("gives a window to a part without one, and one group to an arrangement not understood", () => {
    expect(tabsOf(survivingLayout(layoutOf(1), [1, 2]))).toEqual([[1, 2]]);
    expect(tabsOf(survivingLayout({ arrangement: "vertical", shown: [1, 2], sizes: [0.5, 0.5] } as unknown as WindowLayout, [1, 2]))).toEqual([[1, 2]]);
    expect(survivingLayout(undefined, [])).toMatchObject({ root: null, active: null });
  });
});

describe("separators", () => {
  it("moves a separator between its two neighbours only, within the smallest share", () => {
    const sizes = resized([0.3, 0.3, 0.4], 0, 0.1);
    expect(sizes[0]).toBeCloseTo(0.4);
    expect(sizes[1]).toBeCloseTo(0.2);
    expect(sizes[2]).toBeCloseTo(0.4);
    const clamped = resized([0.5, 0.5], 0, 0.9);
    expect(clamped[0]).toBeCloseTo(0.88);
    expect(clamped[1]).toBeCloseTo(0.12);
    expect(resized([0.5, 0.5], 1, 0.1)).toEqual([0.5, 0.5]);
  });
});

describe("the picture of a part not displayed", () => {
  const known = new Map([
    [2, 7],
    [3, 4],
  ]);

  it("is behind once the displayed part gives another revision of the part or of one of its components", () => {
    expect(pictureBehind({ document: { revision: 6 } }, 2, known)).toBe(true);
    expect(pictureBehind({ document: { revision: 7 } }, 2, known)).toBe(false);
    expect(pictureBehind({ document: { revision: 1, assembly: { parts: [{ doc: 3, revision: 3 }] } } }, 5, known)).toBe(true);
    expect(pictureBehind({ document: { revision: 1, assembly: { parts: [{ doc: 3, revision: 4 }] } } }, 5, known)).toBe(false);
  });

  it("is not behind for a revision the displayed part does not give", () => {
    expect(pictureBehind({ document: { revision: 1, assembly: { parts: [{ doc: 9, revision: 1 }] } } }, 8, known)).toBe(false);
    expect(pictureBehind({ document: { revision: 1 } }, 8, new Map())).toBe(false);
  });

  it("is current only when the engine gives the part and its components at the revisions drawn", () => {
    const drawn = { document: { revision: 4, assembly: { parts: [{ doc: 3, revision: 2 }] } } };
    expect(pictureCurrent(drawn, 5, { revision: 4, assembly: { parts: [{ doc: 3, revision: 2 }] } })).toBe(true);
    // A part read again for an expression of another part moves on without the page displaying it.
    expect(pictureCurrent({ document: { revision: 4 } }, 5, { revision: 9 })).toBe(false);
    expect(pictureCurrent(drawn, 5, { revision: 4, assembly: { parts: [{ doc: 3, revision: 7 }] } })).toBe(false);
  });

  it("is shown as kept, with no round trip, only while no call that may change the engine was made since it was read", () => {
    expect(shownAsKept(12, 12)).toBe(true);
    // An edit in another window, a Make Work Part, an expression read again: the state is asked first.
    expect(shownAsKept(12, 13)).toBe(false);
    // A picture whose reading the page does not know of, as one left while a component was the work part.
    expect(shownAsKept(undefined, 12)).toBe(false);
  });

  it("of an assembly left with a component as its work part keeps its bodies only at the revision they were read", () => {
    const whole = { document: { revision: 6 }, mesh: "bodies", names: "names", wire: null };
    const document = { revision: 6, assembly: { parts: [{ doc: 3, revision: 2 }] } };
    expect(pictureWithoutWork(whole, document, "wire")).toEqual({ ...whole, document, wire: "wire" });
    expect(pictureWithoutWork(whole, { revision: 7 }, "wire")).toBeNull();
  });
});

describe("the icon of a tab", () => {
  it("follows the components of the document, not the mode it was opened in", () => {
    expect(partIcon({ ...part(1), assembly: true })).toBe("part");
    expect(partIcon({ ...part(1), assembly: false, components: true })).toBe("assembly");
    expect(partIcon(part(1), true)).toBe("drawing");
  });
});

describe("floating frames", () => {
  const frameTabs = (layout: WindowLayout) => floatsOf(layout).map((frame) => groupsOf(frame.root).map((group) => group.tabs));
  const at = { x: 1700, y: 80, width: 900, height: 640 };

  it("floats a tab alone in a new frame, active, and leaves a lone tab of a frame where it is", () => {
    const layout = floatedTab(activated(layoutOf(1, 2, 3), 1), 2, at);
    expect(tabsOf(layout)).toEqual([[1, 3]]);
    expect(frameTabs(layout)).toEqual([[[2]]]);
    expect(floatsOf(layout)[0]!.bounds).toEqual(at);
    expect(layout.active).toBe(2);
    expect(frameOfWindow(layout, 2)).toBe(floatsOf(layout)[0]!.id);
    expect(frameOfWindow(layout, 1)).toBeNull();
    expect(floatedTab(layout, 2)).toBe(layout);
  });

  it("floats a whole group, its shown window active, and Float All keeps the arrangement of the main frame", () => {
    const split = docked(layoutOf(1, 2, 3), 3, 1, "right");
    const group = groupOfWindow(split, 3)!;
    const floated = floatedGroup(activated(split, 1), group.id);
    expect(tabsOf(floated)).toEqual([[1, 2]]);
    expect(frameTabs(floated)).toEqual([[[3]]]);
    expect(floated.active).toBe(3);
    expect(floatedGroup(floated, group.id)).toBe(floated);
    const all = floatedAll(split);
    expect(all.root).toBeNull();
    expect(floatsOf(all)[0]!.root).toEqual(split.root);
    expect(tabOrder(all)).toEqual(tabOrder(split));
  });

  it("docks a frame back: as it was arranged into an empty main frame, else as tabs of the last group", () => {
    const split = docked(layoutOf(1, 2, 3), 3, 1, "right");
    const all = floatedAll(split);
    expect(dockedToMain(all, floatsOf(all)[0]!.id).root).toEqual(split.root);
    const floated = floatedTab(floatedTab(activated(layoutOf(1, 2, 3), 1), 2), 3);
    expect(frameTabs(floated)).toEqual([[[2]], [[3]]]);
    const back = dockedToMain(floated, floatsOf(floated)[0]!.id);
    expect(tabsOf(back)).toEqual([[1, 2]]);
    expect(groupsOf(back.root)[0]!.active).toBe(1);
    expect(back.active).toBe(3);
    expect(tabsOf(dockedAll(floated))).toEqual([[1, 2, 3]]);
    expect(floatsOf(dockedAll(floated))).toEqual([]);
  });

  it("keeps one active window across frames, and closing the active one in a frame gives way to the main frame", () => {
    const layout = floatedTab(layoutOf(1, 2, 3), 1);
    expect(activated(layout, 2).active).toBe(2);
    expect(activated(activated(layout, 2), 1).active).toBe(1);
    expect(visibleWindows(activated(layout, 2))).toEqual([2, 1]);
    const gone = closed(layout, 1);
    expect(floatsOf(gone)).toEqual([]);
    expect(gone.active).toBe(3);
    expect(cycledWindow(activated(layout, 3), 1)).toBe(1);
  });

  it("moves and docks tabs between frames with the tab strip and docking control", () => {
    const layout = floatedTab(layoutOf(1, 2, 3), 1);
    const floatingGroup = groupOfWindow(layout, 1)!.id;
    expect(frameTabs(moved(layout, 2, floatingGroup))).toEqual([[[1, 2]]]);
    const split = docked(layout, 3, floatingGroup, "left");
    expect(frameTabs(split)).toEqual([[[3], [1]]]);
    expect(tabsOf(split)).toEqual([[2]]);
    expect(floatsOf(moved(layout, 1, groupOfWindow(layout, 2)!.id))).toEqual([]);
  });

  it("opens a new window next to the active tab in its frame, and a preset gathers every frame", () => {
    const layout = floatedTab(layoutOf(1, 2), 1);
    expect(frameTabs(opened(layout, { id: 5, doc: 5 }))).toEqual([[[1, 5]]]);
    expect(floatsOf(withPreset(layout, "1"))).toEqual([]);
    expect(tabsOf(withPreset(layout, "1"))).toEqual([[2, 1]]);
  });

  it("remembers where a frame was moved, and brings the frames back after a reload only on the desktop", () => {
    const layout = withFloatBounds(floatedTab(layoutOf(1, 2), 1), 1, at);
    expect(floatsOf(layout)[0]!.bounds).toEqual(at);
    expect(withFloatBounds(layout, 1, { ...at })).toBe(layout);
    const saved = JSON.parse(JSON.stringify(layout)) as WindowLayout;
    expect(frameTabs(survivingLayout(saved, [1, 2], true))).toEqual([[[1]]]);
    const browser = survivingLayout(saved, [1, 2]);
    expect(floatsOf(browser)).toEqual([]);
    expect(tabsOf(browser)).toEqual([[2, 1]]);
    expect(frameTabs(survivingLayout(floatedAll(layoutOf(1, 2)), [2], true))).toEqual([[[2]]]);
  });

  it("maximizes in the main frame only, the floating frames still drawn", () => {
    const layout = { ...activated(floatedTab(layoutOf(1, 2, 3), 1), 2), maximized: true };
    expect(visibleWindows(layout)).toEqual([2, 1]);
  });
});

describe("scenes kept behind the tab shown", () => {
  it("puts the active window first and keeps the ones left after it", () => {
    let recent = recentWindows([], 1, [1, 2, 3]);
    recent = recentWindows(recent, 2, [1, 2, 3]);
    recent = recentWindows(recent, 3, [1, 2, 3]);
    expect(recentWindows(recent, 1, [1, 2, 3])).toEqual([1, 3, 2]);
  });

  it("forgets closed windows and keeps at most the cap", () => {
    const open = Array.from({ length: KEPT_WINDOWS + 3 }, (_, k) => k + 1);
    let recent: number[] = [];
    for (const id of open) recent = recentWindows(recent, id, open);
    expect(recent).toHaveLength(KEPT_WINDOWS);
    expect(recent[0]).toBe(open.at(-1));
    expect(recentWindows(recent, recent[1]!, open.slice(0, -1))).toEqual(recent.slice(1));
  });

  it("gives back the same list when nothing changed, so that a render changes nothing", () => {
    const recent = recentWindows([], 4, [4, 5]);
    expect(recentWindows(recent, 4, [4, 5])).toBe(recent);
  });
});
