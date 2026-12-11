// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import path from "node:path";

import { describe, expect, it } from "vitest";

import { foldersToSearch, holdsPart, identityOf, isInside, isMemberFile, relativeTo, sameMemberFile, resolveJournalPath, resolvePagePath, sameVolume } from "../../packaging/desktop/paths.mjs";

const A = "a".repeat(32);
const B = "b".repeat(32);

describe("paths the desktop shell takes from the page", () => {
  it("resolves a relative path of a part file in the work folder", () => {
    expect(resolvePagePath(path.posix, "/w", "lib/bolt.mprt")).toEqual({ file: "/w/lib/bolt.mprt" });
    expect(resolvePagePath(path.posix, "/w", "lib\\bolt.mprt")).toEqual({ file: "/w/lib/bolt.mprt" });
    expect(resolvePagePath(path.win32, "C:\\w", "lib/bolt.MPRT")).toEqual({ file: "C:\\w\\lib\\bolt.MPRT" });
  });

  it("takes a journal as a plain .js file name at the top of the work folder", () => {
    expect(resolveJournalPath(path.posix, "/w", "bracket.js")).toEqual({ file: "/w/bracket.js" });
    expect(resolveJournalPath(path.win32, "C:\\w", "Bracket.JS")).toEqual({ file: "C:\\w\\Bracket.JS" });
    expect(resolveJournalPath(path.posix, "/w", "holes.py")).toEqual({ file: "/w/holes.py" });
    for (const given of ["a.pyc", "lib/a.py", "lib/a.js","..\\a.js", "/a.js", "C:a.js", "a.mprt", ".js", "nul.js", "a\0.js", 1]) {
      expect(resolveJournalPath(path.posix, "/w", given), String(given)).toHaveProperty("error");
      expect(resolveJournalPath(path.win32, "C:\\w", given), String(given)).toHaveProperty("error");
    }
  });

  it("refuses absolute paths, drives, streams, NUL, other extensions and reserved names", () => {
    for (const given of ["/etc/x.mprt", "\\\\server\\share\\x.mprt", "\\x.mprt", "C:x.mprt", "C:\\x.mprt", "a.mprt:stream", "a\0.mprt", "a.txt", "", "lib/", "CON.mprt", "lib/nul.mprt", 42]) {
      expect(resolvePagePath(path.win32, "C:\\w", given), String(given)).toHaveProperty("error");
      expect(resolvePagePath(path.posix, "/w", given), String(given)).toHaveProperty("error");
    }
  });

  it("tells a path inside a folder from one that climbs out", () => {
    expect(isInside(path.posix, "/w", "/w/a.mprt")).toBe(true);
    expect(isInside(path.posix, "/w", "/w/..plate.mprt")).toBe(true);
    expect(isInside(path.posix, "/w", "/w")).toBe(false);
    expect(isInside(path.posix, "/w", "/x.mprt")).toBe(false);
    expect(isInside(path.posix, "/w", "/wx/a.mprt")).toBe(false);
    expect(isInside(path.posix, "/w", path.posix.resolve("/w", "../x.mprt"))).toBe(false);
    expect(isInside(path.win32, "C:\\w", "D:\\w\\a.mprt")).toBe(false);
    expect(isInside(path.win32, "C:\\w", "C:\\W\\a.mprt")).toBe(true);
  });

  it("gives no relative path to another drive or share", () => {
    expect(relativeTo(path.win32, "C:\\w", "C:\\lib\\bolt.mprt")).toBe("../lib/bolt.mprt");
    expect(relativeTo(path.win32, "C:\\w", "D:\\lib\\bolt.mprt")).toBeNull();
    expect(relativeTo(path.win32, "C:\\w", "\\\\server\\lib\\bolt.mprt")).toBeNull();
    expect(sameVolume(path.win32, "C:\\w", "c:\\lib")).toBe(true);
    expect(sameVolume(path.win32, "C:\\w", "\\\\server\\lib")).toBe(false);
    expect(sameVolume(path.posix, "/w", "/mnt/lib")).toBe(true);
  });

  it("overwrites only a Monge3D part of the same identity", () => {
    const part = (id) => JSON.stringify({ format: "monge3d-part", version: 4, id });
    expect(holdsPart(part(A), A)).toBe(true);
    expect(holdsPart(part(B), A)).toBe(false);
    expect(holdsPart("PK\u0003\u0004 a zip archive", A)).toBe(false);
    expect(holdsPart(JSON.stringify({ format: "monge3d-assembly", root: A }), A)).toBe(false);
    expect(identityOf(part(A))).toBe(A);
    expect(identityOf("{")).toBeNull();
  });

  it("takes into the standard parts folder only the member of a family", () => {
    expect(isMemberFile(JSON.stringify({ format: "monge3d-part", id: A, member: { template: B, row: "M6" } }))).toBe(true);
    expect(isMemberFile(JSON.stringify({ format: "monge3d-part", id: A }))).toBe(false);
    expect(isMemberFile(JSON.stringify({ format: "monge3d-part", id: A, member: null }))).toBe(false);
    expect(isMemberFile("{")).toBe(false);
  });

  it("removes a duplicate member only when the standard parts folder holds the same file", () => {
    const member = (id, row) => ({ format: "monge3d-part", id, member: { template: B, row } });
    const kept = JSON.stringify(member(A, "M6"), null, 1);
    expect(sameMemberFile(JSON.stringify(member(A, "M6")), kept, A)).toBe(true);
    expect(sameMemberFile(JSON.stringify(member(A, "M8")), kept, A)).toBe(false);
    expect(sameMemberFile(JSON.stringify({ ...member(A, "M6"), features: [1] }), kept, A)).toBe(false);
    expect(sameMemberFile(JSON.stringify(member(A, "M6")), kept, B)).toBe(false);
    expect(sameMemberFile(JSON.stringify(member(A, "M6")), JSON.stringify(member(B, "M6")), A)).toBe(false);
    expect(sameMemberFile(JSON.stringify({ format: "monge3d-part", id: A }), JSON.stringify({ format: "monge3d-part", id: A }), A)).toBe(false);
    expect(sameMemberFile(JSON.stringify(member(A, "M6")), "{", A)).toBe(false);
  });

  it("searches below a search folder level by level, by name, without hidden folders or links", async () => {
    /** @type {Record<string, [string, boolean][]>} */
    const tree = {
      "/s": [["b", true], ["a", true], ["bolt.mprt", false], [".git", true], ["link", false]],
      "/s/a": [["deep", true]],
      "/s/b": [],
      "/s/a/deep": [],
    };
    const list = async (/** @type {string} */ folder) => {
      if (!(folder in tree)) throw new Error("ENOENT");
      return tree[folder].map(([name, folder]) => ({ name, isDirectory: () => folder }));
    };
    expect(await foldersToSearch(list, path.posix, "/s", false)).toEqual(["/s"]);
    expect(await foldersToSearch(list, path.posix, "/s", true)).toEqual(["/s", "/s/a", "/s/b", "/s/a/deep"]);
    expect(await foldersToSearch(list, path.posix, "/s", true, 2)).toEqual(["/s", "/s/a"]);
    expect(await foldersToSearch(list, path.posix, "/gone", true)).toEqual(["/gone"]);
  });
});
