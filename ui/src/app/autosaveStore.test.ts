// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { createAutosaveStore, LEGACY_KEY, LEGACY_REJECTED_KEY, LEGACY_STAMP_KEY, MissingContent, withContents, type AutosaveOutcome, type PooledPart } from "./autosaveStore";
import { FakeIndexedDb, FakeLocks, FakeStorage } from "./fakeIndexedDb";

const MB = 1024 * 1024;

/** A part as the engine writes it with `pooled`: each import named by its key. */
function part(id: string, imports: Record<string, string> = {}, extra: Record<string, unknown> = {}): PooledPart {
  const content = JSON.stringify({
    format: "monge3d-part",
    version: 2,
    id,
    features: [{ id: 1, type: "block", params: { dx: 10 } }, ...Object.keys(imports).map((key, index) => ({ id: index + 2, type: "importedBody", params: { name: `b${index}.step` }, pooledContent: key }))],
    ...extra,
  });
  return { content, contents: new Map(Object.entries(imports)) };
}

const idOf = (content: string | undefined) => (JSON.parse(content ?? "{}") as { id?: string }).id;

function setUp() {
  const databases = new FakeIndexedDb();
  const storage = new FakeStorage();
  const locks = new FakeLocks();
  /** With `alive`, a tab that holds its lock as a browser tab does. */
  const tab = (options: { blockedMs?: number; alive?: boolean } = {}) => {
    const outcomes: AutosaveOutcome[] = [];
    const store = createAutosaveStore(databases as unknown as IDBFactory, storage, { blockedMs: options.blockedMs, ...(options.alive ? { locks } : {}) });
    store.onOutcome = (outcome) => outcomes.push(outcome);
    return Object.assign(store, { outcomes });
  };
  const contents = () => databases.contents("monge3d", "contents");
  return { databases, storage, store: tab(), tab, contents, locks };
}

describe("the automatic save in IndexedDB", () => {
  it("brings the part back in a new page, with its imported files", async () => {
    const { store, tab } = setUp();
    const saved = part("a", { "17:aa": "ISO-10303-21; one" });
    store.save(saved);
    expect(await store.flush()).toBe("saved");
    const back = await tab().load();
    expect(back?.content).toBe(saved.content);
    expect(back?.contents).toEqual(saved.contents);
    expect(back?.from).toBe("indexedDB");
  });

  it("adds its stores to a database of its name created empty", async () => {
    const { databases, store, tab } = setUp();
    await new Promise<void>((resolve) => {
      const asked = databases.open("monge3d");
      asked.onsuccess = () => (asked.result.close(), resolve());
    });
    store.save(part("a"));
    expect(await store.flush()).toBe("saved");
    expect(idOf((await tab().load())?.content)).toBe("a");
  });

  it("writes the last of the parts queued while a write is in progress, not each", async () => {
    const { databases, store, tab } = setUp();
    await store.load();
    const before = databases.commits;
    for (let index = 0; index < 5; index++) store.save(part(`v${index}`));
    await store.flush();
    expect(databases.commits - before).toBeLessThanOrEqual(2);
    expect(idOf((await tab().load())?.content)).toBe("v4");
  });

  it("writes an imported file once and reuses it while the part changes", async () => {
    const { store, contents } = setUp();
    const step = "ISO-10303-21;" + "x".repeat(1000);
    store.save(part("a", { "1013:aa": step }, { revision: 1 }));
    await store.flush();
    const stored = contents().get("1013:aa");
    expect(stored).toBe(step);
    store.save(part("a", { "1013:aa": step }, { revision: 2 }));
    await store.flush();
    expect([...contents().keys()]).toEqual(["1013:aa"]);
    expect(contents().get("1013:aa")).toBe(stored);
  });

  it("replaces a stored file the engine sends again under its key with another text", async () => {
    const { store, contents } = setUp();
    store.save(part("a", { "3:k": "one" }));
    await store.flush();
    store.save({ ...part("a", { "3:k": "two" }), sent: ["3:k"] });
    await store.flush();
    expect(contents().get("3:k")).toBe("two");
  });

  it("deletes the files no part names at the next start, never while writing", async () => {
    const { store, tab, contents } = setUp();
    store.save(part("a", { one: "1", two: "2" }));
    await store.flush();
    store.save(part("a", { two: "2" }));
    await store.flush();
    expect(contents().size).toBe(2);
    await tab().load();
    expect([...contents().keys()]).toEqual(["two"]);
  });

  it("holds a session of 45 MB", async () => {
    const { store, tab } = setUp();
    const step = "ISO-10303-21;\n" + "#1=CARTESIAN_POINT('',(0.,0.,0.));\n".repeat(Math.ceil((45 * MB) / 36));
    const saved = part("big", { [`${step.length}:ff`]: step });
    store.save(saved);
    expect(await store.flush()).toBe("saved");
    expect((await tab().load())?.contents.get(`${step.length}:ff`)).toBe(step);
  });

  it("refuses a part that names a file it does not carry, keeping the copy before", async () => {
    const { store, tab } = setUp();
    store.save(part("a"));
    await store.flush();
    store.save({ ...part("b", { k: "file" }), keys: ["k", "lost"] });
    expect(await store.flush()).toBe("missing");
    expect(idOf((await tab().load())?.content)).toBe("a");
  });

  it("takes a part without the files it holds already, says which it holds, and reads them back", async () => {
    const { tab } = setUp();
    const store = tab({ alive: true });
    const stored: string[][] = [];
    let missing = 0;
    store.onStored = (keys) => stored.push(keys);
    store.onMissing = () => missing++;
    store.save(part("a", { k: "file" }));
    expect(await store.flush()).toBe("saved");
    expect(stored).toEqual([["k"]]);
    store.save({ ...part("b", { k: "file" }), contents: new Map(), keys: ["k"] });
    expect(await store.flush()).toBe("saved");
    expect(missing).toBe(0);
    expect((await tab().load())?.contents.get("k")).toBe("file");
    expect(await store.read(["k", "other"])).toEqual(new Map([["k", "file"]]));

    // A key neither carried nor held: the copy before stays, and the page is told.
    store.save({ ...part("c", { k: "file" }), contents: new Map(), keys: ["k", "gone"] });
    expect(await store.flush()).toBe("missing");
    expect(missing).toBe(1);
    expect(idOf((await tab().load())?.content)).toBe("b");
  });

  it("stores the keys the part names, not every file it was given", async () => {
    const { databases, store } = setUp();
    store.save({ ...part("a", { k: "file" }), contents: new Map([["k", "file"], ["other", "x"]]), keys: ["k"] });
    await store.flush();
    expect((databases.contents("monge3d", "autosave").get("part") as { keys: string[] }).keys).toEqual(["k"]);
    expect(databases.contents("monge3d", "contents").has("other")).toBe(false);
  });

  it("writes a part asked as the page goes away after the write in progress, the last one winning", async () => {
    const { store, tab } = setUp();
    store.save(part("a"));
    store.save(part("b"));
    store.flushNow();
    await store.flush();
    expect(idOf((await tab().load())?.content)).toBe("b");
  });

  it("forgets the part on clear, and a write queued before cannot bring it back", async () => {
    const { store, storage, tab } = setUp();
    store.save(part("a"));
    store.save(part("b"));
    store.clear();
    await store.flush();
    expect(await tab().load()).toBeNull();
    storage.setItem(LEGACY_KEY, part("old").content);
    store.clear();
    await store.flush();
    expect(storage.getItem(LEGACY_KEY)).toBeNull();
  });
});

describe("the IndexedDB of the tests", () => {
  it("takes requests from a callback and the microtasks after it, and refuses those of a later task", async () => {
    const databases = new FakeIndexedDb();
    const db = await new Promise<IDBDatabase>((resolve) => {
      const asked = databases.open("t") as unknown as IDBOpenDBRequest;
      asked.onupgradeneeded = () => asked.result.createObjectStore("s");
      asked.onsuccess = () => resolve(asked.result);
    });
    const store = db.transaction("s", "readwrite").objectStore("s");
    const later = await new Promise<unknown>((resolve) => {
      store.get("k").onsuccess = () => {
        void Promise.resolve().then(() => store.put("from a microtask", "k"));
        setTimeout(() => {
          try {
            store.put("from a later task", "k");
            resolve(null);
          } catch (error) {
            resolve(error);
          }
        }, 0);
      };
    });
    expect((later as DOMException).name).toBe("TransactionInactiveError");
    const value = await new Promise((resolve) => {
      const asked = db.transaction("s").objectStore("s").get("k");
      asked.onsuccess = () => resolve(asked.result);
    });
    expect(value).toBe("from a microtask");
  });
});

describe("two tabs", () => {
  it("closing every part in one tab leaves the autosave another tab wrote since", async () => {
    const { tab } = setUp();
    const first = tab();
    const second = tab();
    first.save(part("a"));
    await first.flush();
    second.save(part("b"));
    await second.flush();
    first.clear();
    await first.flush();
    expect(idOf((await tab().load())?.content)).toBe("b");
    second.clear();
    await second.flush();
    expect(await tab().load()).toBeNull();
  });

  it("does not let a copy in localStorage replace a part IndexedDB could not read", async () => {
    const { databases, storage, store, tab } = setUp();
    store.save(part("newer"));
    await store.flush();
    const older = part("older").content;
    storage.setItem(LEGACY_KEY, older);
    databases.failOn = (operation, name) => (operation === "get" && name === "autosave" ? new DOMException("unreadable", "UnknownError") : undefined);
    expect((await tab().load())?.from).toBe("localStorage");
    databases.failOn = undefined;
    expect(storage.getItem(LEGACY_KEY)).toBe(older);
    expect(idOf((await tab().load())?.content)).toBe("newer");
  });

  it("keeps the file a part names when another tab dropped it", async () => {
    const { tab, contents } = setUp();
    const first = tab();
    const second = tab();
    first.save(part("a", { k: "file" }));
    await first.flush();
    // The second tab writes a part without the file, and starts again, deleting the file nothing names.
    second.save(part("b"));
    await second.flush();
    await tab().load();
    expect(contents().has("k")).toBe(false);
    // The first tab writes its part again: the file is put back with it.
    first.save(part("a", { k: "file" }, { revision: 2 }));
    await first.flush();
    expect(contents().get("k")).toBe("file");
    expect((await tab().load())?.contents.get("k")).toBe("file");
  });

  it("serialises the writes of two tabs, the last one winning whole", async () => {
    const { tab } = setUp();
    const first = tab();
    const second = tab();
    first.save(part("a", { ka: "A" }));
    second.save(part("b", { kb: "B" }));
    await Promise.all([first.flush(), second.flush()]);
    const back = await tab().load();
    expect(back?.contents.size).toBe(1);
    expect(idOf(back?.content)).toBe(back?.contents.has("kb") ? "b" : "a");
  });
});

describe("files a living tab relies on", () => {
  it("are kept while the tab holds its lock, whatever part another tab wrote, and collected once it is gone", async () => {
    const { tab, contents, locks, databases } = setUp();
    const a = tab({ alive: true });
    const stored: string[][] = [];
    a.onStored = (keys) => stored.push(keys);
    a.save(part("a", { x: "ISO-10303-21; x" }));
    expect(await a.flush()).toBe("saved");
    expect(stored).toEqual([["x"]]);

    const b = tab({ alive: true });
    b.save(part("b"));
    expect(await b.flush()).toBe("saved");
    expect(idOf((await tab({ alive: true }).load())?.content)).toBe("b");
    expect([...contents().keys()]).toEqual(["x"]);
    expect(await a.read(["x"])).toEqual(new Map([["x", "ISO-10303-21; x"]]));

    locks.release();
    await tab({ alive: true }).load();
    expect(contents().size).toBe(0);
    expect([...databases.contents("monge3d", "autosave").keys()]).toEqual(["part"]);
  });

  it("are never said to be stored by a tab without a lock", async () => {
    const { store } = setUp();
    let told = 0;
    store.onStored = () => told++;
    store.save(part("a", { x: "x" }));
    expect(await store.flush()).toBe("saved");
    expect(told).toBe(0);
  });
});

describe("an autosave whose file is missing", () => {
  it("is refused as a whole, then set aside as it was stored", async () => {
    const { databases, store, tab, contents } = setUp();
    store.save(part("a", { k1: "one", k2: "two" }));
    await store.flush();
    contents().delete("k2");
    const next = tab();
    const refusal = await next.load().catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(MissingContent);
    const { loaded, missing } = refusal as MissingContent;
    expect(missing).toEqual(["k2"]);
    await next.setAside(loaded);
    const rejected = databases.contents("monge3d", "autosave").get("rejected") as { content: string; keys: string[] };
    expect(rejected.content).toBe(loaded.content);
    expect(rejected.keys).toEqual(["k1", "k2"]);
    expect(await tab().load()).toBeNull();
    // The file of the part set aside is kept with it.
    expect(contents().get("k1")).toBe("one");
  });

  it("does not move a part another tab wrote since", async () => {
    const { store, tab } = setUp();
    store.save(part("bad"));
    await store.flush();
    const loaded = (await tab().load())!;
    store.save(part("good"));
    await store.flush();
    await tab().setAside(loaded);
    expect(idOf((await tab().load())?.content)).toBe("good");
  });
});

describe("the move from localStorage", () => {
  it("moves the autosave of an earlier version on first start, then removes it", async () => {
    const { storage, store, tab } = setUp();
    const content = JSON.stringify({ format: "monge3d-part", version: 2, id: "old", features: [{ id: 1, type: "importedBody", params: { content: "ISO" } }] });
    storage.setItem(LEGACY_KEY, content);
    storage.setItem(LEGACY_REJECTED_KEY, part("rejected").content);
    expect((await store.load())?.content).toBe(content);
    expect(storage.getItem(LEGACY_KEY)).toBeNull();
    expect(storage.getItem(LEGACY_REJECTED_KEY)).toBeNull();
    expect((await tab().load())?.content).toBe(content);
  });

  it("lets the newer copy win: a stale one in localStorage is dropped", async () => {
    const { storage, store, tab } = setUp();
    store.save(part("new"));
    await store.flush();
    storage.setItem(LEGACY_KEY, part("stale").content);
    expect(idOf((await tab().load())?.content)).toBe("new");
    expect(storage.getItem(LEGACY_KEY)).toBeNull();
    storage.setItem(LEGACY_KEY, part("newer").content);
    storage.setItem(LEGACY_STAMP_KEY, String(Date.now() + 60_000));
    expect(idOf((await tab().load())?.content)).toBe("newer");
  });

  it("keeps it when IndexedDB refuses it, and drops it at the first write IndexedDB takes", async () => {
    const { databases, storage, store, tab } = setUp();
    const old = part("old").content;
    storage.setItem(LEGACY_KEY, old);
    databases.quota = 10;
    expect((await store.load())?.from).toBe("localStorage");
    expect(storage.getItem(LEGACY_KEY)).toBe(old);
    store.save(part("refused"));
    expect(await store.flush()).toBe("full");
    expect(idOf((await tab().load())?.content)).toBe("old");
    databases.quota = Number.POSITIVE_INFINITY;
    store.save(part("taken"));
    expect(await store.flush()).toBe("saved");
    expect(storage.getItem(LEGACY_KEY)).toBeNull();
    expect(idOf((await tab().load())?.content)).toBe("taken");
  });

  it("sets aside a part from localStorage without touching what IndexedDB holds", async () => {
    const { databases, storage, store, tab } = setUp();
    store.save(part("kept"));
    await store.flush();
    const broken = part("broken").content;
    storage.setItem(LEGACY_KEY, broken);
    storage.setItem(LEGACY_STAMP_KEY, String(Date.now() + 60_000));
    databases.quota = 10;
    const loaded = (await tab().load())!;
    expect(loaded.from).toBe("localStorage");
    databases.quota = Number.POSITIVE_INFINITY;
    await tab().setAside(loaded);
    expect(storage.getItem(LEGACY_KEY)).toBeNull();
    expect((databases.contents("monge3d", "autosave").get("rejected") as { content: string }).content).toBe(broken);
    expect(idOf((await tab().load())?.content)).toBe("kept");
  });
});

describe("a storage that refuses", () => {
  it("says the part is too large when the quota is reached, and keeps the last copy", async () => {
    const { databases, store, tab } = setUp();
    const small = part("small");
    store.save(small);
    await store.flush();
    databases.quota = small.content.length * 3;
    store.save(part("large", { k: "x".repeat(small.content.length * 4) }));
    expect(await store.flush()).toBe("full");
    expect(store.outcomes).toEqual(["full"]);
    expect((await tab().load())?.content).toBe(small.content);
    store.save(part("small again"));
    expect(await store.flush()).toBe("saved");
    expect(store.outcomes).toEqual(["full", "saved"]);
  });

  it("is aborted whole by a refusal in the middle of a write", async () => {
    const { databases, store, tab, contents } = setUp();
    store.save(part("first"));
    await store.flush();
    databases.failOn = (operation, name) => (operation === "put" && name === "autosave" ? new DOMException("refused", "QuotaExceededError") : undefined);
    store.save(part("second", { k: "file" }));
    expect(await store.flush()).toBe("full");
    expect(contents().has("k")).toBe(false);
    databases.failOn = undefined;
    expect(idOf((await tab().load())?.content)).toBe("first");
  });

  it("keeps the part without its frozen views when only they exceed the quota", async () => {
    const { databases, store, tab } = setUp();
    databases.quota = 2000;
    store.save(part("drawing", {}, { keptViews: "v".repeat(5000) }));
    expect(await store.flush()).toBe("saved");
    const back = JSON.parse((await tab().load())!.content) as { id: string; keptViews?: unknown };
    expect(back.id).toBe("drawing");
    expect(back.keptViews).toBeUndefined();
  });

  it("falls back to localStorage, files carried, when IndexedDB is blocked", async () => {
    const { databases, storage, store } = setUp();
    databases.blocked = true;
    store.save(part("a", { k: "ISO" }));
    expect(await store.flush()).toBe("saved");
    expect(storage.getItem(LEGACY_KEY)).toBe(withContents(part("a", { k: "ISO" }).content, new Map([["k", "ISO"]])));
    expect(storage.getItem(LEGACY_KEY)).toContain('"contents":{"k":"ISO"}');
    expect((await store.load())?.from).toBe("localStorage");
    storage.quota = 10;
    store.save(part("b"));
    expect(await store.flush()).toBe("full");
    expect(store.outcomes).toEqual(["full"]);
  });

  it("falls back to localStorage when another tab blocks the upgrade, without hanging", async () => {
    const { databases, storage, tab } = setUp();
    // Another tab holds the database open at its first version, created without the stores, and never closes it.
    await new Promise<void>((resolve) => (databases.open("monge3d").onsuccess = () => resolve()));
    const store = tab({ blockedMs: 20 });
    expect(await store.load()).toBeNull();
    store.save(part("a"));
    expect(await store.flush()).toBe("saved");
    expect(idOf(storage.getItem(LEGACY_KEY) ?? undefined)).toBe("a");
  });

  it("closes its connection when another tab upgrades the database, and opens it again", async () => {
    const { databases, store, tab } = setUp();
    store.save(part("a"));
    await store.flush();
    await new Promise<void>((resolve, reject) => {
      const asked = databases.open("monge3d", 5);
      asked.onsuccess = () => resolve();
      asked.onblocked = () => reject(new Error("blocked by the open tab"));
    });
    store.save(part("b"));
    expect(await store.flush()).toBe("saved");
    expect(idOf((await tab().load())?.content)).toBe("b");
  });

  it("says there is no automatic save when neither storage can be reached", async () => {
    const store = createAutosaveStore(undefined, undefined);
    const outcomes: AutosaveOutcome[] = [];
    store.onOutcome = (outcome) => outcomes.push(outcome);
    store.save(part("a"));
    expect(await store.flush()).toBe("unavailable");
    expect(outcomes).toEqual(["unavailable"]);
    expect(await store.load()).toBeNull();
  });
});
