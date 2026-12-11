// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { KEPT, pathsOf, thumbnailOf } from "../../packaging/desktop/recent.mjs";

describe("recent files the desktop shell keeps", () => {
  it("passes absolute part file paths only, twenty at most", () => {
    const text = JSON.stringify([{ path: "/w/a.mprt" }, { path: "rel/b.mprt" }, { path: "/w/c.txt" }, { path: "C:\\w\\d.MPRT" }, { name: "e.mprt" }, { path: 3 }]);
    expect(pathsOf(text)).toEqual(["/w/a.mprt", "C:\\w\\d.MPRT"]);
    const many = JSON.stringify(Array.from({ length: 30 }, (_, at) => ({ path: `/w/p${at}.mprt` })));
    expect(pathsOf(many)).toHaveLength(KEPT);
    expect(pathsOf("not json")).toEqual([]);
  });

  it("reads the picture from the head of a part file as decision 231 lays it out", () => {
    expect(thumbnailOf('{\n "thumbnail": "iVBORw0KGgo=",\n "x": 1}')).toBe("iVBORw0KGgo=");
    expect(thumbnailOf('{"x": 1, "thumbnail": "AAAA"}')).toBeNull();
    expect(thumbnailOf('{"thumbnail": ""}')).toBeNull();
  });
});
