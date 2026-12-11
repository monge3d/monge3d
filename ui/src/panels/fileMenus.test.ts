// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { MenuItem } from "../app/store";
import { closeMenu, saveMenu, type FileState } from "./fileMenus";

const none = () => undefined;
const saveRuns = { saveAs: none, saveWorkPartOnly: none, saveAll: none, saveParts: none };
const closeRuns = { closeAll: none, saveAndClose: none, saveAllAndClose: none };
/** The commands of a menu, by label, and whether each is on. */
const on = (items: MenuItem[]) => Object.fromEntries(items.filter((each) => !each.heading).map((each) => [each.label, !each.disabled]));

const displayed: FileState = { displayed: true, parts: 2, busy: false };
const empty: FileState = { displayed: false, parts: 0, busy: false };

describe("the Save drop-down", () => {
  it("holds Save As first, then the other saves, under a Save heading", () => {
    const items = saveMenu(displayed, saveRuns);
    expect(items[0]).toMatchObject({ label: "Save", heading: true });
    expect(items.slice(1).map((each) => each.label)).toEqual(["Save As…", "Save Work Part Only", "Save All", "Save Parts…"]);
    expect(items[1]!.shortcut).toBe("Ctrl+Shift+A");
  });

  it("has every entry on with a part displayed, every entry off without a part", () => {
    expect(on(saveMenu(displayed, saveRuns))).toEqual({ "Save As…": true, "Save Work Part Only": true, "Save All": true, "Save Parts…": true });
    expect(on(saveMenu(empty, saveRuns))).toEqual({ "Save As…": false, "Save Work Part Only": false, "Save All": false, "Save Parts…": false });
  });

  it("keeps the saves on while the engine works, as the Save button does", () => {
    expect(Object.values(on(saveMenu({ ...displayed, busy: true }, saveRuns)))).toEqual([true, true, true, true]);
  });

  it("runs the command of each entry", () => {
    const ran: string[] = [];
    const items = saveMenu(displayed, { saveAs: () => ran.push("as"), saveWorkPartOnly: () => ran.push("work"), saveAll: () => ran.push("all"), saveParts: () => ran.push("parts") });
    for (const item of items) item.action?.();
    expect(ran).toEqual(["as", "work", "all", "parts"]);
  });
});

describe("the Close drop-down", () => {
  it("holds Close All first, then the closes that save without asking", () => {
    expect(closeMenu(displayed, closeRuns).map((each) => each.label)).toEqual(["Close", "Close All", "Save and Close", "Save All and Close"]);
  });

  it("is on with parts open, off without a part or while the engine works", () => {
    expect(on(closeMenu(displayed, closeRuns))).toEqual({ "Close All": true, "Save and Close": true, "Save All and Close": true });
    expect(on(closeMenu(empty, closeRuns))).toEqual({ "Close All": false, "Save and Close": false, "Save All and Close": false });
    expect(on(closeMenu({ ...displayed, busy: true }, closeRuns))).toEqual({ "Close All": false, "Save and Close": false, "Save All and Close": false });
  });
});
