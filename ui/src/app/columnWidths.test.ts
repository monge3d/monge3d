// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { clampWidth, draggedWidth, fittedWidth, keepWidths, MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH, storedWidths } from "./columnWidths";

function memory() {
  const map = new Map<string, string>();
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value) };
}

describe("column widths", () => {
  it("never lets a column vanish or take the whole panel", () => {
    expect(clampWidth(0)).toBe(MIN_COLUMN_WIDTH);
    expect(clampWidth(-40)).toBe(MIN_COLUMN_WIDTH);
    expect(clampWidth(10000)).toBe(MAX_COLUMN_WIDTH);
    expect(draggedWidth(40, 500)).toBe(MIN_COLUMN_WIDTH);
  });

  it("grows a column as its left border goes left", () => {
    expect(draggedWidth(40, -30)).toBe(70);
    expect(draggedWidth(40, 10)).toBe(30);
  });

  it("fits the widest content with a margin, within the bounds", () => {
    expect(fittedWidth([10, 52.2, 30])).toBe(61);
    expect(fittedWidth([])).toBe(MIN_COLUMN_WIDTH);
    expect(fittedWidth([5000])).toBe(MAX_COLUMN_WIDTH);
  });

  it("keeps widths per navigator and reads them back", () => {
    const storage = memory();
    keepWidths("part", { upToDate: 90, layer: 33 }, storage);
    keepWidths("assembly", { info: 50 }, storage);
    expect(storedWidths("part", { upToDate: 64, layer: 40 }, storage)).toEqual({ upToDate: 90, layer: 33 });
    expect(storedWidths("assembly", { info: 24 }, storage)).toEqual({ info: 50 });
  });

  it("falls back to the defaults on damaged, unknown or missing entries", () => {
    const defaults = { upToDate: 64, layer: 40 };
    const storage = memory();
    expect(storedWidths("part", defaults, storage)).toEqual(defaults);
    storage.setItem("monge3d.columnWidths.part", "{not json");
    expect(storedWidths("part", defaults, storage)).toEqual(defaults);
    storage.setItem("monge3d.columnWidths.part", JSON.stringify({ upToDate: "wide", layer: 1, other: 99 }));
    expect(storedWidths("part", defaults, storage)).toEqual({ upToDate: 64, layer: MIN_COLUMN_WIDTH });
    expect(storedWidths("part", defaults, null)).toEqual(defaults);
  });

  it("survives a storage that throws", () => {
    const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(() => keepWidths("part", { layer: 50 }, blocked)).not.toThrow();
    expect(storedWidths("part", { layer: 40 }, blocked)).toEqual({ layer: 40 });
  });
});
