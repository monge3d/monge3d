// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { relaunchArguments, reopenFiles } from "../../packaging/desktop/restart.mjs";

describe("the desktop shell's restart", () => {
  it("keeps the switches of this start and replaces its part files with the parts that were open", () => {
    const argv = ["/app/monge3d", "--no-sandbox", "/home/me/old.mprt", "--flag=1"];
    expect(relaunchArguments(argv, ["/work/a.mprt", "/work/b.mprt"])).toEqual(["--no-sandbox", "--flag=1", "/work/a.mprt", "/work/b.mprt"]);
    expect(relaunchArguments(["/app/monge3d"], [])).toEqual([]);
  });

  it("takes only part files from the page", () => {
    expect(reopenFiles(["/w/a.mprt", "/w/b.MPRT", "/etc/passwd", 3, null])).toEqual(["/w/a.mprt", "/w/b.MPRT"]);
    expect(reopenFiles("x")).toEqual([]);
    expect(reopenFiles(Array.from({ length: 500 }, (_, i) => `/w/${i}.mprt`))).toHaveLength(200);
  });
});
