// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { moved, newButton, readButtons, ribbonGroups, writeButtons, type MacroButton } from "./buttons";

const button = (id: string, change: Partial<MacroButton> = {}): MacroButton => ({ ...newButton(`${id}.js`, []), id, ...change });

describe("macro buttons kept for the user", () => {
  it("come back as they were saved, in their order", () => {
    const buttons = [
      button("a", { name: "Holes", icon: "hole", menu: true }),
      button("b", { source: "print(1);", ribbon: { tab: "home", group: "Mine" }, shortcutBar: true }),
      button("c", { ribbon: null }),
    ];
    expect(readButtons(writeButtons(buttons))).toEqual(buttons);
  });

  it("drop every entry that is not a whole button, and everything of another version", () => {
    const good = button("a");
    const saved = (entries: unknown[], version = 1) => JSON.stringify({ version, buttons: entries });
    expect(readButtons(saved([good, { ...good, id: "b", icon: "noSuchIcon" }, { ...good, id: "c", ribbon: { tab: "nowhere", group: "x" } }, { ...good, id: "d", name: "" }, { ...good, id: "e", source: 42 }, good, null, "x"]))).toEqual([good]);
    expect(readButtons(saved([good], 2))).toEqual([]);
    expect(readButtons("not json")).toEqual([]);
    expect(readButtons(null)).toEqual([]);
    const tampered = readButtons(saved([{ ...good, run: "fetch('x')", __proto__: { menu: true } }]));
    expect(tampered).toEqual([good]);
    expect(Object.keys(tampered[0]!)).not.toContain("run");
  });

  it("are made on the Macros group of the Tools tab, with an id not taken", () => {
    expect(newButton("Holes.js", ["macro-1", "macro-3"])).toEqual({ id: "macro-2", name: "Holes", icon: "record", journal: "Holes.js", ribbon: { tab: "tools", group: "Macros" }, shortcutBar: false, menu: false });
    expect(newButton("x.js", [], "print(1);").source).toBe("print(1);");
  });

  it("move one place at a time and stay at the ends", () => {
    const list = [button("a"), button("b"), button("c")];
    expect(moved(list, "b", -1).map((each) => each.id)).toEqual(["b", "a", "c"]);
    expect(moved(list, "b", 1).map((each) => each.id)).toEqual(["a", "c", "b"]);
    expect(moved(list, "a", -1).map((each) => each.id)).toEqual(["a", "b", "c"]);
    expect(moved(list, "z", 1).map((each) => each.id)).toEqual(["a", "b", "c"]);
  });

  it("show in the ribbon groups of their tab, in the order of their first button", () => {
    const list = [button("a", { ribbon: { tab: "home", group: "Two" } }), button("b"), button("c", { ribbon: { tab: "home", group: "One" } }), button("d", { ribbon: { tab: "home", group: "Two" } })];
    expect(ribbonGroups(list, "home").map(({ group, buttons }) => [group, buttons.map((each) => each.id)])).toEqual([["Two", ["a", "d"]], ["One", ["c"]]]);
    expect(ribbonGroups(list, "tools").map(({ group }) => group)).toEqual(["Macros"]);
    expect(ribbonGroups(list, "view")).toEqual([]);
  });
});
