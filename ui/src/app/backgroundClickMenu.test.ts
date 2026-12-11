// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from "vitest";
import { backgroundClickRows, opensBackgroundMenu, type BackgroundClickState } from "./backgroundClickMenu";

const empty: BackgroundClickState = { hit: false, selected: 0, waiting: false, sincePress: null };

describe("opening the menu of the empty space", () => {
  it("opens on empty space with nothing selected", () => {
    expect(opensBackgroundMenu(empty)).toBe(true);
  });
  it("leaves a selection to be cleared, without a menu", () => {
    expect(opensBackgroundMenu({ ...empty, selected: 2 })).toBe(false);
  });
  it("does not open on an object", () => {
    expect(opensBackgroundMenu({ ...empty, hit: true })).toBe(false);
  });
  it("does not open while something waits for a pick or a sketch is open", () => {
    expect(opensBackgroundMenu({ ...empty, waiting: true })).toBe(false);
  });
  it("only closes the menu when the click follows the press that closed one", () => {
    expect(opensBackgroundMenu({ ...empty, sincePress: 120 })).toBe(false);
    expect(opensBackgroundMenu({ ...empty, sincePress: 60000 })).toBe(true);
  });
});

describe("the view toolbox of the empty space", () => {
  const actions = { fit: vi.fn(), orient: vi.fn(), style: vi.fn(), measure: vi.fn(), repeat: vi.fn(), undo: vi.fn(), redo: vi.fn() };
  const rows = (extra = {}) => backgroundClickRows({ repeatName: "Extrude", canUndo: true, canRedo: true, busy: false, renderStyle: "shaded", actions, ...extra });
  const buttons = (extra = {}) => rows(extra).flat().filter((item) => !item.separator);
  const commands = (extra = {}) => buttons(extra).filter((item) => ["Measure", "Repeat", "Undo", "Redo"].some((name) => item.label.startsWith(name)));

  it("holds Measure and Repeat first, then Fit and the orientations, the rendering styles, Undo and Redo, each with an icon", () => {
    const [first, second] = rows();
    expect(first!.filter((item) => !item.separator).map((item) => item.label)).toEqual(["Measure", "Repeat Extrude", "Fit", ...["Trimetric", "Isometric", "Top", "Front", "Right", "Back", "Bottom", "Left"].map((view) => `Orient View: ${view}`)]);
    expect(second!.filter((item) => !item.separator).map((item) => item.label)).toEqual(["Shaded with Edges", "Shaded", "Wireframe with Dim Edges", "Wireframe with Hidden Edges", "Static Wireframe", "Studio", "Undo", "Redo"]);
    expect(buttons().every((item) => item.icon !== undefined)).toBe(true);
  });
  it("puts Measure first and Repeat second", () => {
    expect(buttons().slice(0, 2).map((item) => [item.label, item.icon])).toEqual([["Measure", "measure"], ["Repeat Extrude", "repeat"]]);
    expect(buttons({ repeatName: null })[1]!.label).toBe("Repeat Command");
  });
  it("marks the rendering style in force and runs what is chosen", () => {
    const shown = buttons();
    expect(shown.filter((item) => item.checked).map((item) => item.label)).toEqual(["Shaded"]);
    shown.find((item) => item.label === "Orient View: Top")!.action!();
    expect(actions.orient).toHaveBeenCalledWith("top");
    shown.find((item) => item.label === "Wireframe with Dim Edges")!.action!();
    expect(actions.style).toHaveBeenCalledWith("wireframe");
  });
  it("keeps the shortcuts of Repeat, Undo and Redo", () => {
    expect(commands().map((item) => [item.label, item.shortcut ?? "", item.disabled ?? false])).toEqual([
      ["Measure", "", false],
      ["Repeat Extrude", "F4", false],
      ["Undo", "Ctrl+Z", false],
      ["Redo", "Ctrl+Y", false],
    ]);
  });
  it("greys what cannot be done", () => {
    const greyed = commands({ repeatName: null, canUndo: false, canRedo: false });
    expect(greyed.map((item) => Boolean(item.disabled))).toEqual([false, true, true, true]);
    expect(greyed[1]!.label).toBe("Repeat Command");
  });
  it("greys Undo and Redo while the engine is busy", () => {
    expect(commands({ busy: true }).map((item) => Boolean(item.disabled))).toEqual([false, false, true, true]);
  });
});
