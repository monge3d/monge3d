// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { besideOthers, clampToScreens, clampToView, DETACH_MARGIN, dialogPlace, dragPlace, isDetachedPlace, leavesWindow, railPlace, rememberDialogPlace, rememberRailPlace, resetDialogPlaces, within } from "./dialogPlaces";

const left = { x: 0, y: 0, width: 1920, height: 1040 };
const right = { x: 1920, y: 0, width: 2560, height: 1400 };
const dialog = { width: 300, height: 500 };

describe("leaving the main window", () => {
  const view = { width: 1600, height: 900 };
  it("stays in when pushed flush against an edge or barely past it", () => {
    expect(leavesWindow(0, 0, dialog, view)).toBe(false);
    expect(leavesWindow(view.width - dialog.width + DETACH_MARGIN, 10, dialog, view)).toBe(false);
    expect(leavesWindow(-DETACH_MARGIN, 10, dialog, view)).toBe(false);
  });
  it("leaves past the margin on every side", () => {
    expect(leavesWindow(view.width - dialog.width + DETACH_MARGIN + 1, 10, dialog, view)).toBe(true);
    expect(leavesWindow(-DETACH_MARGIN - 1, 10, dialog, view)).toBe(true);
    expect(leavesWindow(10, -DETACH_MARGIN - 1, dialog, view)).toBe(true);
    expect(leavesWindow(10, view.height - dialog.height + DETACH_MARGIN + 1, dialog, view)).toBe(true);
  });
  it("leaves after many small moves past an edge, each smaller than the margin", () => {
    const start = { left: view.width - dialog.width - 40, top: 100 };
    let moved = 0;
    while (moved < 200 && !dragPlace(start, { x: moved, y: 0 }, dialog, view).leaves) moved += 3;
    expect(moved).toBeGreaterThan(40 + DETACH_MARGIN);
    expect(moved).toBeLessThanOrEqual(40 + DETACH_MARGIN + 3);
  });
  it("is drawn clamped at the edge, and follows the pointer back from where it was grabbed", () => {
    const start = { left: 100, top: 100 };
    expect(dragPlace(start, { x: -110, y: 0 }, dialog, view)).toMatchObject({ place: { left: 0, top: 100 }, leaves: false });
    expect(dragPlace(start, { x: -150, y: 0 }, dialog, view)).toMatchObject({ place: { left: 0, top: 100 }, leaves: true });
    expect(dragPlace(start, { x: -60, y: 0 }, dialog, view).place).toEqual({ left: 40, top: 100 });
  });
  it("docks only when wholly inside", () => {
    const main = { x: 100, y: 80, width: 1600, height: 900 };
    expect(within({ x: 100, y: 80, ...dialog }, main)).toBe(true);
    expect(within({ x: 1401, y: 80, ...dialog }, main)).toBe(false);
    expect(within({ x: 99, y: 80, ...dialog }, main)).toBe(false);
  });
});

describe("clamping to the screens", () => {
  it("keeps a dialog lying on a screen where it is", () => {
    expect(clampToScreens({ x: 2400, y: 300, ...dialog }, [left, right])).toEqual({ x: 2400, y: 300 });
  });
  it("pulls a dialog partly off the screen holding its title bar inside it", () => {
    expect(clampToScreens({ x: 1700, y: 800, ...dialog }, [left, right])).toEqual({ x: 1620, y: 540 });
    expect(clampToScreens({ x: 4300, y: -40, ...dialog }, [left, right])).toEqual({ x: 4180, y: 0 });
  });
  it("brings a dialog left on a screen since disconnected to the nearest one", () => {
    expect(clampToScreens({ x: 5000, y: 200, ...dialog }, [left, right])).toEqual({ x: 4180, y: 200 });
    expect(clampToScreens({ x: 2400, y: 300, ...dialog }, [left])).toEqual({ x: 1620, y: 300 });
  });
  it("puts the top left corner first on a screen smaller than the dialog", () => {
    expect(clampToScreens({ x: 50, y: 50, width: 800, height: 900 }, [{ x: 0, y: 0, width: 640, height: 480 }])).toEqual({ x: 0, y: 0 });
  });
  it("leaves the place as it is when no screen is known", () => {
    expect(clampToScreens({ x: 9000, y: -300, ...dialog }, [])).toEqual({ x: 9000, y: -300 });
  });
  it("keeps a docked place inside a window made smaller", () => {
    expect(clampToView({ left: 1500, top: 700 }, { width: 300, height: 48 }, { width: 1280, height: 720 })).toEqual({ left: 980, top: 672 });
  });
});

describe("the places remembered", () => {
  let stored: Record<string, string>;
  beforeEach(() => {
    stored = {};
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored[key] ?? null, setItem: (key: string, value: string) => void (stored[key] = value) });
    resetDialogPlaces();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps each dialog's own place across a launch when asked to", () => {
    rememberDialogPlace("Extrude", { screenX: 2400, screenY: 300 }, true);
    rememberDialogPlace("Move Component", { left: 40, top: 60 }, true);
    resetDialogPlaces();
    const extrude = dialogPlace("Extrude")!;
    expect(isDetachedPlace(extrude)).toBe(true);
    expect(extrude).toEqual({ screenX: 2400, screenY: 300 });
    expect(dialogPlace("Move Component")).toEqual({ left: 40, top: 60 });
    expect(dialogPlace("Hole")).toBeUndefined();
  });
  it("keeps a place for the session only otherwise", () => {
    rememberDialogPlace("Extrude", { left: 10, top: 20 }, false);
    expect(dialogPlace("Extrude")).toEqual({ left: 10, top: 20 });
    resetDialogPlaces();
    expect(dialogPlace("Extrude")).toBeUndefined();
  });
  it("drops what it cannot read", () => {
    stored["monge3d.dialogPlaces"] = JSON.stringify({ Extrude: { screenX: "a", screenY: 1 }, Hole: { left: 5, top: 6 }, Bad: null });
    expect(dialogPlace("Extrude")).toBeUndefined();
    expect(dialogPlace("Bad")).toBeUndefined();
    expect(dialogPlace("Hole")).toEqual({ left: 5, top: 6 });
    stored["monge3d.dialogPlaces"] = "{";
    resetDialogPlaces();
    expect(dialogPlace("Hole")).toBeUndefined();
  });
});

describe("the place every dialog opens at", () => {
  let stored: Record<string, string>;
  beforeEach(() => {
    stored = {};
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored[key] ?? null, setItem: (key: string, value: string) => void (stored[key] = value) });
    resetDialogPlaces();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is the last place a dialog was left, kept for the next launch when asked", () => {
    expect(railPlace()).toBeNull();
    rememberRailPlace({ left: 40, top: 500 }, false);
    expect(railPlace()).toEqual({ left: 40, top: 500 });
    resetDialogPlaces();
    expect(railPlace()).toBeNull();
    rememberRailPlace({ left: 40, top: 500 }, true);
    resetDialogPlaces();
    expect(railPlace()).toEqual({ left: 40, top: 500 });
    stored["monge3d.dialogRail"] = "{";
    resetDialogPlaces();
    expect(railPlace()).toBeNull();
  });

  it("goes beside a dialog already shown rather than over it", () => {
    const first = { x: 268, y: 160, width: 300, height: 400 };
    expect(besideOthers({ x: 268, y: 160, width: 320, height: 300 }, [first], 1440)).toBe(576);
    expect(besideOthers({ x: 268, y: 160, width: 320, height: 300 }, [first, { x: 576, y: 160, width: 320, height: 300 }], 1440)).toBe(904);
    expect(besideOthers({ x: 268, y: 700, width: 320, height: 100 }, [first], 1440)).toBe(268);
    expect(besideOthers({ x: 1100, y: 160, width: 320, height: 300 }, [{ x: 1000, y: 160, width: 300, height: 400 }], 1440)).toBe(672);
  });
});
