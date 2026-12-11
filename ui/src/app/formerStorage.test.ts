// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { createAutosaveStore, openAutosaveDatabase } from "./autosaveStore";
import { FakeIndexedDb, FakeStorage } from "./fakeIndexedDb";
import { copyFormerAutosave, copyFormerKeys } from "./formerStorage";

describe("the keys of the working name", () => {
  it("are copied to the new name when absent there, and kept", () => {
    const storage = new FakeStorage();
    storage.setItem("forge3d.view", "old view");
    storage.setItem("forge3d.layouts", "old layouts");
    storage.setItem("monge3d.layouts", "new layouts");
    storage.setItem("other.key", "x");
    copyFormerKeys(storage);
    expect(storage.getItem("monge3d.view")).toBe("old view");
    expect(storage.getItem("monge3d.layouts")).toBe("new layouts");
    expect(storage.getItem("forge3d.view")).toBe("old view");
    expect(storage.getItem("monge3d.key")).toBeNull();
  });

  it("are copied once: a key removed afterwards stays removed", () => {
    const storage = new FakeStorage();
    storage.setItem("forge3d.view", "old view");
    copyFormerKeys(storage);
    storage.removeItem("monge3d.view");
    copyFormerKeys(storage);
    expect(storage.getItem("monge3d.view")).toBeNull();
  });
});

async function seed(databases: FakeIndexedDb, name: string, parts: Record<string, unknown>, contents: Record<string, string> = {}): Promise<void> {
  const db = await openAutosaveDatabase(databases as unknown as IDBFactory, 1000, name);
  const transaction = db.transaction(["autosave", "contents"], "readwrite");
  const done = new Promise<void>((resolve) => (transaction.oncomplete = () => resolve()));
  for (const [key, value] of Object.entries(parts)) transaction.objectStore("autosave").put(value, key);
  for (const [key, value] of Object.entries(contents)) transaction.objectStore("contents").put(value, key);
  await done;
  db.close();
}

const stored = (id: string, keys: string[] = []) => ({ content: JSON.stringify({ format: "forge3d-part", version: 2, id }), keys, savedAt: 5 });

describe("the autosave of the working name", () => {
  it("is copied into the new database with its texts, and opens from there", async () => {
    const databases = new FakeIndexedDb();
    const storage = new FakeStorage();
    await seed(databases, "forge3d", { part: stored("a", ["17:aa"]), rejected: stored("r") }, { "17:aa": "ISO-10303-21; one" });
    await copyFormerAutosave(databases as unknown as IDBFactory, storage);
    expect(databases.contents("monge3d", "contents").get("17:aa")).toBe("ISO-10303-21; one");
    expect(databases.contents("forge3d", "autosave").has("part")).toBe(true);
    const back = await createAutosaveStore(databases as unknown as IDBFactory, storage).load();
    expect(JSON.parse(back?.content ?? "{}").id).toBe("a");
    expect(back?.contents.get("17:aa")).toBe("ISO-10303-21; one");
    expect((databases.contents("monge3d", "autosave").get("rejected") as { content: string }).content).toContain('"r"');
  });

  it("does not replace an autosave of the new name", async () => {
    const databases = new FakeIndexedDb();
    const storage = new FakeStorage();
    await seed(databases, "forge3d", { part: stored("old") });
    await seed(databases, "monge3d", { part: stored("new") });
    await copyFormerAutosave(databases as unknown as IDBFactory, storage);
    expect((databases.contents("monge3d", "autosave").get("part") as { content: string }).content).toContain('"new"');
  });

  it("is copied once, and creates no database of the old name", async () => {
    const databases = new FakeIndexedDb();
    const storage = new FakeStorage();
    await copyFormerAutosave(databases as unknown as IDBFactory, storage);
    expect((await databases.databases()).map((each) => each.name)).toEqual([]);
    await seed(databases, "forge3d", { part: stored("a") });
    await copyFormerAutosave(databases as unknown as IDBFactory, storage);
    expect(databases.contents("monge3d", "autosave").has("part")).toBe(false);
  });

  it("is waited for by the automatic save's first read", async () => {
    const databases = new FakeIndexedDb();
    const storage = new FakeStorage();
    await seed(databases, "forge3d", { part: stored("a") });
    const ready = copyFormerAutosave(databases as unknown as IDBFactory, storage);
    const back = await createAutosaveStore(databases as unknown as IDBFactory, storage, { ready }).load();
    expect(JSON.parse(back?.content ?? "{}").id).toBe("a");
  });
});
