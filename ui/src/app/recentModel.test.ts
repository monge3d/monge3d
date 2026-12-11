// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { nameOfPath, noteOpened, parseRecent, RECENT_KEPT, removeEntry, serializeRecent, type RecentEntry } from "./recentModel";

const file = (path: string): RecentEntry => ({ name: nameOfPath(path), path });

describe("recent files list", () => {
  it("puts the file opened first and lists it once", () => {
    let list: RecentEntry[] = [];
    for (const path of ["/w/a.mprt", "/w/b.mprt", "/w/c.mprt", "/w/a.mprt"]) list = noteOpened(list, file(path));
    expect(list.map((each) => each.name)).toEqual(["a.mprt", "c.mprt", "b.mprt"]);
  });

  it("forgets the oldest beyond twenty", () => {
    let list: RecentEntry[] = [];
    for (let at = 0; at < RECENT_KEPT + 5; at += 1) list = noteOpened(list, file(`/w/p${at}.mprt`));
    expect(list).toHaveLength(RECENT_KEPT);
    expect(list[0]!.name).toBe(`p${RECENT_KEPT + 4}.mprt`);
    expect(list.at(-1)!.name).toBe("p5.mprt");
  });

  it("tells paths apart by case only where the file system does not", () => {
    const list = [file("C:\\w\\Bolt.mprt")];
    expect(noteOpened(list, file("c:\\w\\bolt.mprt"), true)).toHaveLength(1);
    expect(noteOpened(list, file("c:\\w\\bolt.mprt"), false)).toHaveLength(2);
  });

  it("keeps two files of one name in different folders, and a browser name by itself", () => {
    const list = noteOpened(noteOpened([], file("/a/x.mprt")), file("/b/x.mprt"));
    expect(list.map((each) => each.path)).toEqual(["/b/x.mprt", "/a/x.mprt"]);
    expect(noteOpened(noteOpened([], { name: "x.mprt" }), { name: "x.mprt" })).toHaveLength(1);
  });

  it("removes one line", () => {
    const list = [file("/w/a.mprt"), file("/w/b.mprt")];
    expect(removeEntry(list, file("/w/a.mprt")).map((each) => each.name)).toEqual(["b.mprt"]);
  });

  it("survives being written and read again", () => {
    const list = [file("/w/a.mprt"), { name: "b.mprt" }];
    expect(parseRecent(serializeRecent(list))).toEqual(list);
  });

  it("reads nothing from text that is no list, and drops lines without a file", () => {
    for (const text of [null, "", "{", "{}", "42"]) expect(parseRecent(text)).toEqual([]);
    expect(parseRecent('[{"path":"/w/a.mprt"},{"path":5},null,{"name":""},{"name":"b.mprt"}]')).toEqual([{ name: "a.mprt", path: "/w/a.mprt" }, { name: "b.mprt" }]);
  });
});
