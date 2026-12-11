// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ dialog: {} }));
const { registerPartFiles } = await import("../../packaging/desktop/partFiles.mjs");

/** Above the 256 MB `read-part` takes. */
const LARGE = 256 * 1024 * 1024 + 1;

describe("the files the Assistant's Open reads through the desktop shell", () => {
  const handlers = new Map();
  let root = "";
  const call = (name, relative) => handlers.get(name)({}, relative);
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "monge3d-model-"));
    const work = path.join(root, "work");
    await import("node:fs/promises").then((fs) => fs.mkdir(work));
    await writeFile(path.join(root, "folders.json"), JSON.stringify({ work, search: [] }));
    await writeFile(path.join(work, "mesh.stl"), Uint8Array.from([0x00, 0x7f, 0x80, 0xc3, 0xff]));
    await writeFile(path.join(work, "big.step"), new Uint8Array(LARGE));
    await writeFile(path.join(work, "notes.txt"), "x");
    await writeFile(path.join(root, "outside.step"), "x");
    registerPartFiles(() => ({}), { handle: (name, handler) => handlers.set(name, handler) }, path.join(root, "folders.json"), path.join(root, "library"));
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  it("gives the size of a file by a stat, null for none", async () => {
    expect(await call("monge3d:model-info", "big.step")).toEqual({ size: LARGE });
    expect(await call("monge3d:model-info", "missing.stl")).toBeNull();
  });

  it("reads a binary STL byte for byte and a file above the part file limit whole", async () => {
    expect([...(await call("monge3d:read-model", "mesh.stl"))]).toEqual([0x00, 0x7f, 0x80, 0xc3, 0xff]);
    expect((await call("monge3d:read-model", "big.step")).length).toBe(LARGE);
  });

  it("refuses another format and a file outside the folders", async () => {
    await expect(call("monge3d:read-model", "notes.txt")).rejects.toThrow("notes.txt is not a part, STEP, IGES or STL file");
    await expect(call("monge3d:model-info", "notes.txt")).rejects.toThrow("is not a part, STEP, IGES or STL file");
    await expect(call("monge3d:read-model", "../outside.step")).rejects.toThrow();
  });
});
