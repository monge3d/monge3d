// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { BODY_ROW_HEIGHT, bodyRowLabel, bodySelected, bodyWindow, featureBodyIndices, listsBodies, scrollToRow } from "./bodyList";

describe("bodyRowLabel", () => {
  it("takes the name the file gave, else the rank", () => {
    expect(bodyRowLabel("CORPS DE GOUPILLE", 0)).toBe("CORPS DE GOUPILLE");
    expect(bodyRowLabel(undefined, 2)).toBe("Body (3)");
    expect(bodyRowLabel("  ", 0)).toBe("Body (1)");
  });
});

describe("listsBodies", () => {
  it("lists from two bodies", () => {
    expect(listsBodies(1)).toBe(false);
    expect(listsBodies(2)).toBe(true);
  });
});

describe("featureBodyIndices", () => {
  const rows = ["1:1", "2:1", "2:2", "2:3"].map((name) => ({ name, label: name, hidden: false, selected: false }));
  it("keeps the rows of the bodies the feature created, by their index among all", () => {
    expect(featureBodyIndices(["2:1", "2:2", "2:3"], rows)).toEqual([1, 2, 3]);
    expect(featureBodyIndices(["1:1"], rows)).toEqual([]);
    expect(featureBodyIndices(undefined, rows)).toEqual([]);
    expect(featureBodyIndices(["2:3", "9:9"], rows)).toEqual([]);
  });
});

describe("bodyWindow", () => {
  it("builds the rows in sight and a few around, never past the ends", () => {
    expect(bodyWindow(302, 0)).toEqual({ start: 0, end: 16 });
    expect(bodyWindow(302, 100 * BODY_ROW_HEIGHT)).toEqual({ start: 96, end: 116 });
    expect(bodyWindow(302, 300 * BODY_ROW_HEIGHT)).toEqual({ start: 296, end: 302 });
    expect(bodyWindow(5, 0)).toEqual({ start: 0, end: 5 });
  });
});

describe("scrollToRow", () => {
  it("scrolls only for a row out of sight", () => {
    expect(scrollToRow(3, 0)).toBeNull();
    expect(scrollToRow(40, 0)).toBe(29 * BODY_ROW_HEIGHT);
    expect(scrollToRow(2, 10 * BODY_ROW_HEIGHT)).toBe(2 * BODY_ROW_HEIGHT);
  });
});

describe("bodySelected", () => {
  const faces = [11, 12, 13];
  it("needs every face, or one under the Solid Body filter", () => {
    expect(bodySelected(faces, new Set([11, 12, 13]), false)).toBe(true);
    expect(bodySelected(faces, new Set([12]), false)).toBe(false);
    expect(bodySelected(faces, new Set([12]), true)).toBe(true);
    expect(bodySelected([], new Set(), true)).toBe(false);
  });
});
