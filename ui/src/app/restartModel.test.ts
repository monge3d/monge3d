// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { reopenPaths, restartNeeded } from "./restartModel";

describe("restartNeeded", () => {
  const started = { highPerformanceGpu: true, graphicsInterface: "gl" as const };
  it("is due when either setting differs from the start", () => {
    expect(restartNeeded(started, started)).toBe(false);
    expect(restartNeeded(started, { ...started, highPerformanceGpu: false })).toBe(true);
    expect(restartNeeded(started, { ...started, graphicsInterface: "d3d11" })).toBe(true);
  });
  it("is not due once a change is put back", () => {
    const changed = { ...started, graphicsInterface: "d3d11" as const };
    expect(restartNeeded(started, changed)).toBe(true);
    expect(restartNeeded(started, { ...changed, graphicsInterface: "gl" })).toBe(false);
  });
  it("ignores the interface on systems that have one", () => {
    const linux = { highPerformanceGpu: true, graphicsInterface: null };
    expect(restartNeeded(linux, linux)).toBe(false);
  });
});

describe("reopenPaths", () => {
  it("joins the work folder, once per part, leaving out parts without a file", () => {
    expect(reopenPaths("/home/me/parts/", ["a.mprt", undefined, "sub/b.mprt", "a.mprt"])).toEqual(["/home/me/parts/a.mprt", "/home/me/parts/sub/b.mprt"]);
    expect(reopenPaths("C:\\Parts", ["a.mprt"])).toEqual(["C:\\Parts/a.mprt"]);
  });
  it("keeps an absolute path and gives nothing without a work folder", () => {
    expect(reopenPaths("/w", ["/other/c.mprt"])).toEqual(["/other/c.mprt"]);
    expect(reopenPaths(null, ["a.mprt"])).toEqual([]);
  });
});
