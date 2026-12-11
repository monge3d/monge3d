// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from "vitest";
import type { AssemblyComponent } from "../engine/types";
import { componentMenuItems, memberVisibility, showAllChanges, showOnlyChanges, showOnlyMembers, type ComponentMenuActions, type ComponentMenuContext } from "./componentMenuModel";
import { pickRow } from "./rangeSelect";
import type { MenuItem } from "./store";

const node = (path: number[], name: string, children: AssemblyComponent[] = [], extra: Partial<AssemblyComponent> = {}): AssemblyComponent =>
  ({ id: path.at(-1)!, path, name, partName: name, part: name, doc: path.length, loaded: true, suppressed: false, visible: true, children, ...extra }) as unknown as AssemblyComponent;

// frame (1) holds shaft (1/1), a hidden washer (1/2) and hub (1/3), which holds key (1/3/1); bolt (2) beside it, cover (3) hidden.
const key = node([1, 3, 1], "key");
const hub = node([1, 3], "hub", [key]);
const washer = node([1, 2], "washer", [], { visible: false });
const shaft = node([1, 1], "shaft");
const frame = node([1], "frame", [shaft, washer, hub]);
const bolt = node([2], "bolt");
const cover = node([3], "cover", [], { visible: false });
const tree = [frame, bolt, cover];

function setup(found: AssemblyComponent, extra: Partial<ComponentMenuContext> = {}) {
  const actions = Object.fromEntries(
    ["makeWorkPart", "makeDisplayed", "displayParent", "makeUnique", "replace", "editReusable", "constraints", "move", "pattern", "editPattern", "editExplosion", "unexplode", "setSuppressed", "setSuppressedMany", "setVisible", "showOccurrences", "rename", "cut", "copy", "paste", "remove", "removeMany", "selectAssembly", "freedoms", "properties", "objectDisplay", "deform", "setLoadState"].map((name) => [name, vi.fn()]),
  ) as unknown as { [K in keyof ComponentMenuActions]: ReturnType<typeof vi.fn> };
  const items = componentMenuItems(found, { tree, parents: [], freedomsShown: [], exploded: false, windowItems: [{ label: "Open in Window" }], loadItems: [{ label: "Open", children: [] }, { label: "Close", children: [] }], setItems: [{ label: "Replace Display Set", children: [] }, { label: "Individually Positioned" }, { label: "", separator: true }], clipboard: null, representationOf: () => "exact", actions: actions as unknown as ComponentMenuActions, ...extra });
  const item = (label: string): MenuItem => {
    const found = items.find((each) => each.label === label);
    expect(found, label).toBeDefined();
    return found!;
  };
  return { items, item, actions };
}

const labels = (items: MenuItem[]) => items.filter((each) => !each.separator).map((each) => each.label);

describe("the context menu of a component", () => {
  it("cuts and copies a first-level component and pastes what the clipboard holds into the work part", () => {
    const empty = setup(bolt);
    expect(empty.item("Cut").shortcut).toBe("Ctrl+X");
    expect(empty.item("Copy").shortcut).toBe("Ctrl+C");
    expect(empty.item("Paste").disabled).toBe(true);
    expect(empty.item("Paste").disabled).toBe(true);

    const held = setup(bolt, { clipboard: "bracket" });
    expect(held.item("Paste").disabled).toBeFalsy();
    expect(held.item("Paste").shortcut).toBe("Ctrl+V");
    held.item("Paste").action!();
    expect(held.actions.paste).toHaveBeenCalledWith();

    // Below the first level, Cut changes the parent and Copy takes from the displayed assembly; Paste still goes to the work part.
    const nested = setup(key, { clipboard: "bracket" });
    expect(nested.item("Cut").disabled).toBe(true);
    expect(nested.item("Cut").disabled).toBe(true);
    expect(nested.item("Copy").disabled).toBe(true);
    expect(nested.item("Copy").disabled).toBe(true);
    expect(nested.item("Paste").disabled).toBeFalsy();
  });

  it("lists the entries in the order of the reference, the same at every depth", () => {
    const order = ["Make Work Part", "Make Displayed Part", "Open in Window", "Display Parent", "Open", "Close", "Replace Display Set", "Individually Positioned", "Make Unique…", "Replace Component…", "Deform Component…", "Assembly Constraints…", "Move…", "Pattern Component…", "Suppress", "Hide", "Show Only", "Show Lightweight", "Cut", "Copy", "Paste", "Delete", "Rename", "Select Assembly", "Show Degrees of Freedom", "Edit Display", "Properties"];
    expect(labels(setup(bolt).items)).toEqual(order);
    expect(labels(setup(key).items)).toEqual(order);
  });

  it("offers Edit Reusable Component on a member of the reuse library at any depth", () => {
    const { items, item, actions } = setup(bolt, { reusable: true });
    expect(labels(items).indexOf("Edit Reusable Component…")).toBe(labels(items).indexOf("Replace Component…") + 1);
    item("Edit Reusable Component…").action!();
    expect(actions.editReusable).toHaveBeenCalledWith([2]);
    expect(labels(setup(bolt).items)).not.toContain("Edit Reusable Component…");
    const nested = setup(key, { reusable: true });
    expect(nested.item("Edit Reusable Component…").disabled).toBeFalsy();
    nested.item("Edit Reusable Component…").action!();
    expect(nested.actions.editReusable).toHaveBeenCalledWith(key.path);
  });

  it("acts on a first-level component in place", () => {
    const { item, actions } = setup(bolt);
    for (const [label, action, args] of [
      ["Make Work Part", "makeWorkPart", [[2]]],
      ["Make Displayed Part", "makeDisplayed", [[2]]],
      ["Make Unique…", "makeUnique", [2]],
      ["Replace Component…", "replace", [2]],
      ["Deform Component…", "deform", [[2]]],
      ["Assembly Constraints…", "constraints", []],
      ["Move…", "move", [2]],
      ["Pattern Component…", "pattern", [2]],
      ["Suppress", "setSuppressed", [2, true]],
      ["Hide", "setVisible", [2, false]],
      ["Cut", "cut", [2]],
      ["Copy", "copy", [2]],
      ["Delete", "remove", [2]],
      ["Rename", "rename", [2]],
      ["Show Degrees of Freedom", "freedoms", [2, false]],
      ["Edit Display", "objectDisplay", [[2]]],
      ["Properties", "properties", [[2]]],
    ] as const) {
      expect(item(label).disabled, label).toBeFalsy();
      item(label).action!();
      expect(actions[action], label).toHaveBeenCalledWith(...args);
    }
    expect(item("Hide").shortcut).toBe("Ctrl+B");
    expect(item("Edit Display").shortcut).toBe("Ctrl+J");
    // Its assembly is the displayed part: there is no assembly to select.
    expect(item("Select Assembly").disabled).toBe(true);
    expect(item("Select Assembly").disabled).toBe(true);
  });

  it("hides, shows, isolates, selects, displays and inspects a component below the first level", () => {
    const { item, actions } = setup(key);
    item("Make Work Part").action!();
    expect(actions.makeWorkPart).toHaveBeenCalledWith([1, 3, 1]);
    item("Make Displayed Part").action!();
    expect(actions.makeDisplayed).toHaveBeenCalledWith([1, 3, 1]);
    item("Hide").action!();
    expect(actions.showOccurrences).toHaveBeenLastCalledWith([{ path: [1, 3, 1], visible: false }], "key hidden");
    expect(item("Hide").shortcut).toBe("Ctrl+B");
    item("Show Only").action!();
    expect(actions.showOccurrences).toHaveBeenLastCalledWith(
      [
        { path: [2], visible: false },
        { path: [1, 1], visible: false },
      ],
      "Only key shown",
    );
    item("Select Assembly").action!();
    expect(actions.selectAssembly).toHaveBeenCalledWith([1, 3]);
    item("Properties").action!();
    expect(actions.properties).toHaveBeenCalledWith([1, 3, 1]);
    expect(setup(washer).item("Show").action).toBeDefined();
    setup(washer).item("Show").action!();
  });

  it("disables what edits the parent assembly of a component below the first level, saying why", () => {
    const { item, actions } = setup(key);
    for (const label of ["Replace Display Set", "Individually Positioned", "Make Unique…", "Replace Component…", "Deform Component…", "Assembly Constraints…", "Move…", "Pattern Component…", "Suppress", "Delete", "Rename"]) {
      expect(item(label).disabled, label).toBe(true);
      expect(item(label).disabled, label).toBe(true);
      expect(item(label).action, label).toBeUndefined();
    }
    for (const name of ["makeUnique", "replace", "constraints", "move", "pattern", "setSuppressed", "remove", "rename", "freedoms"] as const) expect(actions[name]).not.toHaveBeenCalled();
    // Showing the degrees of freedom changes nothing; the constraints it draws are those of the parent.
    expect(item("Show Degrees of Freedom")).toMatchObject({ disabled: true });
    // Its display override is kept by the displayed assembly, so it is edited from here.
    expect(item("Edit Display").disabled).toBeFalsy();
    item("Edit Display").action!();
    expect(actions.objectDisplay).toHaveBeenCalledWith([1, 3, 1]);
  });

  it("greys the explosion entries below the first level instead of leaving them out", () => {
    const exploded = setup(key, { exploded: true });
    for (const label of ["Edit Explosion…", "Unexplode"]) expect(exploded.item(label)).toMatchObject({ disabled: true });
    expect(setup(bolt, { exploded: true }).item("Unexplode").disabled).toBeFalsy();
  });

  it("says why Make Unique is disabled for a part that is not loaded", () => {
    expect(setup(node([2], "bolt", [], { loaded: false })).item("Make Unique…")).toMatchObject({ disabled: true });
  });

  it("goes back up through the assemblies displayed before, the nearest first", () => {
    const { item, actions } = setup(key, { parents: ["subframe", "machine"] });
    const cascade = item("Display Parent").children!;
    expect(cascade.map((each) => each.label)).toEqual(["subframe", "machine"]);
    cascade[1]!.action!();
    expect(actions.displayParent).toHaveBeenCalledWith(1);
    const none = setup(bolt).item("Display Parent");
    expect(none.disabled).toBe(true);
    expect(none.children).toBeUndefined();
    expect(none.disabled).toBe(true);
  });

  it("refuses to work in or isolate what cannot be, saying why", () => {
    const unloaded = node([1, 1], "shaft", [], { loaded: false });
    expect(setup(unloaded).item("Make Work Part")).toMatchObject({ disabled: true });
    expect(setup(unloaded).item("Make Displayed Part")).toMatchObject({ disabled: true });
    const suppressed = node([2], "bolt", [], { suppressed: true });
    expect(setup(suppressed).item("Show Only")).toMatchObject({ disabled: true });
    expect(setup(suppressed).item("Unsuppress").disabled).toBeFalsy();
    const freedoms = setup(bolt, { freedomsShown: [2] });
    freedoms.item("Hide Degrees of Freedom").action!();
    expect(freedoms.actions.freedoms).toHaveBeenCalledWith(2, true);
    expect(labels(setup(bolt, { exploded: true }).items)).toEqual(expect.arrayContaining(["Edit Explosion…", "Unexplode"]));
    expect(labels(setup(key, { exploded: true }).items)).toContain("Edit Explosion…");
  });
});

describe("Show All", () => {
  it("lists every hidden component at any depth", () => {
    expect(showAllChanges(tree)).toEqual([
      { path: [1, 2], visible: true },
      { path: [3], visible: true },
    ]);
    expect(showAllChanges([bolt])).toEqual([]);
  });
});

describe("Show Only", () => {
  it("shows the chain of assemblies down to the component and hides what is beside it at each level", () => {
    expect(showOnlyChanges(tree, [1, 2])).toEqual([
      { path: [2], visible: false },
      { path: [1, 1], visible: false },
      { path: [1, 2], visible: true },
      { path: [1, 3], visible: false },
    ]);
    // What lies under the component keeps its state; a hidden parent is shown again.
    const hiddenFrame = { ...frame, visible: false };
    expect(showOnlyChanges([hiddenFrame, bolt, cover], [1])).toEqual([
      { path: [1], visible: true },
      { path: [2], visible: false },
    ]);
    expect(showOnlyChanges(tree, [9])).toEqual([]);
  });

  it("leaves suppressed components alone", () => {
    expect(showOnlyChanges([bolt, node([4], "spare", [], { suppressed: true })], [2])).toEqual([]);
  });
});

describe("the context menu of identical siblings", () => {
  const nut = (id: number, extra: Partial<AssemblyComponent> = {}) => node([id], "nut", [], { referenceSet: "model", ...extra });
  const nuts = [nut(5), nut(6, { visible: false }), nut(7)];
  const packTree = [...tree, ...nuts];

  it("offers Pack on a component with identical siblings, Unpack on a packed row, before Select Assembly", () => {
    const toggle = vi.fn();
    const unpacked = labels(setup(nuts[0]!, { tree: packTree, pack: { packed: false, members: nuts, toggle } }).items);
    expect(unpacked.slice(unpacked.indexOf("Delete"), unpacked.indexOf("Delete") + 4)).toEqual(["Delete", "Pack", "Rename", "Select Assembly"]);
    setup(nuts[0]!, { tree: packTree, pack: { packed: false, members: nuts, toggle } }).item("Pack").action!();
    expect(toggle).toHaveBeenCalled();
    expect(setup(nuts[0]!, { tree: packTree, pack: { packed: true, members: nuts, toggle } }).item("Unpack").disabled).toBeFalsy();
    expect(labels(setup(bolt).items)).not.toContain("Pack");
  });

  it("acts on every component of a packed row, or says to unpack to choose one", () => {
    const { item, actions } = setup(nuts[0]!, { tree: packTree, pack: { packed: true, members: nuts, toggle: vi.fn() } });
    for (const label of ["Move…", "Delete", "Rename", "Suppress", "Make Unique…", "Replace Component…", "Show Degrees of Freedom", "Replace Display Set"]) {
      expect(item(label).disabled, label).toBe(true);
      expect(item(label).disabled, label).toBe(true);
    }
    expect(item("Make Work Part").disabled).toBeFalsy();
    item("Show").action!();
    expect(actions.showOccurrences).toHaveBeenCalledWith([{ path: [6], visible: true }], "3 nut shown");
    item("Show Only").action!();
    const [changes] = actions.showOccurrences.mock.calls[1]!;
    expect(changes).toEqual(expect.arrayContaining([{ path: [6], visible: true }, { path: [1], visible: false }, { path: [2], visible: false }]));
    expect(changes).not.toContainEqual({ path: [7], visible: false });
  });

  it("hides and shows a packed row by its members that are not suppressed, as its check box does", () => {
    const members = [nut(5), nut(6, { suppressed: true, visible: false }), nut(7)];
    expect(memberVisibility(members)).toEqual({ shown: true, targets: [members[0], members[2]] });
    expect(memberVisibility([nut(5), nut(7, { visible: false })]).shown).toBe(false);
    expect(memberVisibility([nut(5, { suppressed: true })])).toEqual({ shown: false, targets: [] });
    const { item, actions } = setup(members[0]!, { tree: [...tree, ...members], pack: { packed: true, members, toggle: vi.fn() } });
    expect(item("Hide").label).toBe("Hide");
    item("Hide").action!();
    expect(actions.showOccurrences).toHaveBeenCalledWith([{ path: [5], visible: false }, { path: [7], visible: false }], "2 nut hidden");
  });

  it("keeps the part name when the selection is the packed row itself or rows of the same part", () => {
    const members = [nut(5), nut(7)];
    const alone = setup(members[0]!, { tree: [...tree, ...members], selected: members, pack: { packed: true, members, toggle: vi.fn() } });
    alone.item("Hide").action!();
    expect(alone.actions.showOccurrences).toHaveBeenCalledWith([{ path: [5], visible: false }, { path: [7], visible: false }], "2 nut hidden");
    const rows = setup(members[0]!, { tree: [...tree, ...members], selected: members });
    rows.item("Hide").action!();
    expect(rows.actions.showOccurrences).toHaveBeenCalledWith([{ path: [5], visible: false }, { path: [7], visible: false }], "2 nut hidden");
  });

  it("shows only the members that are not suppressed, hiding what lies beside them", () => {
    const members = [nut(5), nut(6, { suppressed: true, visible: false }), nut(7, { visible: false })];
    const changes = showOnlyMembers([...tree, ...members], members);
    expect(changes).toContainEqual({ path: [7], visible: true });
    expect(changes).not.toContainEqual({ path: [6], visible: true });
  });
});

describe("Show Exact and Show Lightweight", () => {
  it("offers the other load state of the component, for the parts it shows", () => {
    const exact = setup(bolt);
    exact.item("Show Lightweight").action!();
    expect(exact.actions.setLoadState).toHaveBeenCalledWith([1], "lightweight", "bolt shown lightweight");

    const light = setup(bolt, { representationOf: () => "lightweight" });
    expect(labels(light.items)).not.toContain("Show Lightweight");
    light.item("Show Exact").action!();
    expect(light.actions.setLoadState).toHaveBeenCalledWith([1], "exact", "bolt shown exact");

    // A subassembly acts on every part under it, each once; a mixed one is offered both.
    const mixed = setup(frame, { representationOf: () => "mixed" });
    mixed.item("Show Lightweight").action!();
    expect(mixed.actions.setLoadState).toHaveBeenCalledWith([2, 3], "lightweight", "frame shown lightweight");
    mixed.item("Show Exact").action!();
    expect(mixed.actions.setLoadState).toHaveBeenCalledWith([2, 3], "exact", "frame shown exact");
    expect(labels(mixed.items).indexOf("Show Exact")).toBe(labels(mixed.items).indexOf("Show Lightweight") - 1);

    const unloaded = setup(node([4], "lost", [], { loaded: false }), { representationOf: () => null });
    expect(unloaded.item("Show Lightweight")).toMatchObject({ disabled: true });
  });
});

describe("a Shift range of components", () => {
  const rows = [frame, bolt, cover];
  const keyOf = (each: AssemblyComponent) => each.path.join("/");
  const range = (from: AssemblyComponent, to: AssemblyComponent) => {
    pickRow("assembly", rows.map(keyOf), keyOf(from), { shift: false, toggle: false });
    const picked = pickRow("assembly", rows.map(keyOf), keyOf(to), { shift: true, toggle: false }).keys;
    return rows.filter((each) => picked.includes(keyOf(each)));
  };

  it("is hidden whole by Hide on any of its rows", () => {
    const visible = range(frame, bolt);
    expect(visible).toEqual([frame, bolt]);
    const { item, actions } = setup(bolt, { selected: visible });
    item("Hide").action!();
    expect(actions.showOccurrences).toHaveBeenCalledWith([{ path: [1], visible: false }, { path: [2], visible: false }], "2 components hidden");
    expect(actions.setVisible).not.toHaveBeenCalled();
  });

  it("shows only the hidden ones of a mixed range, when the clicked one is hidden", () => {
    const { item, actions } = setup(cover, { selected: range(bolt, cover) });
    expect(item("Show").label).toBe("Show");
    item("Show").action!();
    expect(actions.showOccurrences).toHaveBeenCalledWith([{ path: [3], visible: true }], "2 components shown");
  });

  it("is suppressed and deleted whole", () => {
    const picked = range(frame, cover);
    const { item, actions } = setup(frame, { selected: picked });
    item("Suppress").action!();
    expect(actions.setSuppressedMany).toHaveBeenCalledWith([1, 2, 3], true);
    item("Delete").action!();
    expect(actions.removeMany).toHaveBeenCalledWith([1, 2, 3]);
  });

  it("leaves a menu opened on a row outside the selection to that row", () => {
    const { item, actions } = setup(cover, { selected: [frame, bolt] });
    item("Show").action!();
    expect(actions.setVisible).toHaveBeenCalledWith(3, true);
  });
});
