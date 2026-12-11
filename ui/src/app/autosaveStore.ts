// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { optionalTextKeys } from "../engine/optionalTexts";

/**
 * The automatic save of the part, in IndexedDB: `localStorage` holds a few megabytes, a part with an
 * imported STEP file of tens. The engine writes the part with each imported file named by a key
 * (`doc.save` with `pooled`); the file is stored once under that key, so that the change of a
 * dimension rewrites the part, not the file.
 *
 * Several tabs share the database. A write never deletes a file: it checks, in its own transaction,
 * that each file its part names is there and puts back one that is not. Files no part names are
 * deleted at start, in one transaction that reads what names them.
 *
 * A tab forgets the texts IndexedDB holds and reads them back to give them to a new engine, so a
 * file another tab's part no longer names may still be the only copy of a text this tab needs. Each
 * tab names the keys it wrote in a pin of its own and holds a Web Lock for as long as it lives; the
 * collection keeps the keys of every pin whose tab still holds its lock. A tab that cannot hold the
 * lock writes no pin, and is never told that its texts are stored.
 */

/**
 * What the last write came to. `full`: the storage refused it for its size; `unavailable`: there is no storage;
 * `missing`: the part named a text it did not carry and the store does not hold, so it was not written.
 */
export type AutosaveOutcome = "saved" | "full" | "unavailable" | "missing";

/** The part of `navigator.locks` a tab needs to say it is alive. */
export interface TabLocks {
  request(name: string, callback: () => Promise<void>): Promise<unknown>;
  query(): Promise<{ held?: { name?: string }[] }>;
}

/** A part as the engine writes it with `pooled`, with the file of every key it names. */
export interface PooledPart {
  content: string;
  contents: Map<string, string>;
  /** The keys the content names; each must be in `contents`. Without it, those of `contents`. */
  keys?: string[];
  /** The keys whose file the engine sent with this part, which may differ from a file stored under the same key. */
  sent?: string[];
}

export interface LoadedAutosave extends PooledPart {
  keys: string[];
  savedAt: number;
  from: "indexedDB" | "localStorage";
}

/** The autosave names a file the store does not hold: it cannot be opened as it was. */
export class MissingContent extends Error {
  constructor(
    readonly loaded: LoadedAutosave,
    readonly missing: string[],
  ) {
    super(`the automatic save lacks ${missing.length === 1 ? "an imported file" : `${missing.length} imported files`} it names`);
  }
}

export interface AutosaveStore {
  /** The part autosaved by an earlier visit, null if none. An autosave left in `localStorage` moves here first, unless older. */
  load(): Promise<LoadedAutosave | null>;
  /** Queues the write without waiting for it; a part queued while another is being written replaces any not yet started. */
  save(part: PooledPart): void;
  /** Resolves once everything queued is written, with the outcome of the last write. */
  flush(): Promise<AutosaveOutcome>;
  /** Starts what is queued, right after the write in progress: the page is going away. */
  flushNow(): void;
  /** Keeps aside the autosave that could not be reopened, as it was stored. */
  setAside(rejected: LoadedAutosave): Promise<void>;
  /** Forgets the autosave; a write queued before is dropped. */
  clear(): void;
  /** Called after each write whose outcome differs from the previous one. */
  onOutcome?: (outcome: AutosaveOutcome) => void;
  /** The texts of the keys IndexedDB holds; a key it lacks is left out. */
  read(keys: string[]): Promise<Map<string, string>>;
  /** Called once IndexedDB holds the texts of these keys and keeps them for as long as this tab lives. */
  onStored?: (keys: string[]) => void;
  /** Called when a part names a text it does not carry and the store does not hold: that write was not made. */
  onMissing?: () => void;
}

export const LEGACY_KEY = "monge3d.part";
export const LEGACY_STAMP_KEY = "monge3d.part.savedAt";
export const LEGACY_REJECTED_KEY = "monge3d.part.rejected";

export const DB_NAME = "monge3d";
export const PARTS = "autosave";
export const CONTENTS = "contents";
export const PART = "part";
const REJECTED = "rejected";
/** The entry of `PARTS` where a tab names the keys it relies on, followed by the id of the tab. */
const PIN = "pin:";
/** The Web Lock a tab holds while it lives, followed by the id of the tab. */
const TAB_LOCK = "monge3d.tab.";
/** The member by which the engine names an imported file in a part written with `pooled`. */
const POOLED = "pooledContent";

interface StoredPart {
  content: string;
  keys: string[];
  savedAt: number;
}

interface Pin {
  keys: string[];
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null;
}

function walk(value: unknown, visit: (object: Json) => void): void {
  if (Array.isArray(value)) {
    for (const each of value) walk(each, visit);
  } else if (isObject(value)) {
    visit(value);
    for (const each of Object.values(value)) if (typeof each === "object") walk(each, visit);
  }
}

/** The part with its imported files carried in its `contents`, as a part file is: for `localStorage`, which holds no files apart. */
export function withContents(content: string, contents: Map<string, string>): string {
  if (contents.size === 0 || !content.includes(`"${POOLED}"`)) return content;
  const file = JSON.parse(content) as Json;
  const carried: Record<string, string> = isObject(file.contents) ? { ...(file.contents as Record<string, string>) } : {};
  walk(file, (object) => {
    const key = object[POOLED];
    if (typeof key === "string" && contents.has(key)) carried[key] = contents.get(key)!;
  });
  file.contents = carried;
  return JSON.stringify(file);
}

/**
 * A drawing's frozen view geometry can outgrow the quota: the copy is then kept without it (those
 * views reopen out of date). Null when there was none to leave out.
 */
export function withoutKeptViews(content: string): string | null {
  if (!content.includes('"keptViews"')) return null;
  try {
    const file = JSON.parse(content) as { keptViews?: unknown; parts?: { content?: { keptViews?: unknown } }[] };
    delete file.keptViews;
    for (const part of file.parts ?? []) delete part.content?.keptViews;
    return JSON.stringify(file);
  } catch {
    return null;
  }
}

function isQuota(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;
  return name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED";
}

function request<T>(asked: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    asked.onsuccess = () => resolve(asked.result);
    asked.onerror = () => reject(asked.error ?? new Error("IndexedDB request failed"));
  });
}

/** Resolves when the transaction commits; `track` counts requests whose callbacks may still add some, and commits when none is left. */
function finished(transaction: IDBTransaction): { done: Promise<void>; track: <T>(asked: IDBRequest<T>, then?: (result: T) => void) => void; close: () => void } {
  let pending = 0;
  let closing = false;
  const commit = () => {
    if (closing && pending === 0) {
      // Without it the transaction commits only once the page returns to its event loop, which a page being closed may never do.
      try {
        transaction.commit?.();
      } catch {
        // Already committing.
      }
    }
  };
  const done = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
  });
  return {
    done,
    track(asked, then) {
      pending++;
      asked.onsuccess = () => {
        then?.(asked.result);
        pending--;
        commit();
      };
    },
    close() {
      closing = true;
      commit();
    },
  };
}

function storesPresent(db: IDBDatabase): boolean {
  return db.objectStoreNames.contains(PARTS) && db.objectStoreNames.contains(CONTENTS);
}

/** Without a version, the database as it is, created with the stores if it did not exist. Refused when another tab blocks the upgrade for `blockedMs`. */
function openAt(factory: IDBFactory, name: string, blockedMs: number, version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const asked = factory.open(name, version);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gaveUp = false;
    asked.onupgradeneeded = () => {
      const db = asked.result;
      if (!db.objectStoreNames.contains(PARTS)) db.createObjectStore(PARTS);
      if (!db.objectStoreNames.contains(CONTENTS)) db.createObjectStore(CONTENTS);
    };
    asked.onsuccess = () => {
      clearTimeout(timer);
      if (gaveUp) return asked.result.close();
      resolve(asked.result);
    };
    asked.onerror = () => {
      clearTimeout(timer);
      reject(asked.error ?? new Error("IndexedDB cannot be opened"));
    };
    asked.onblocked = () => {
      timer ??= setTimeout(() => {
        gaveUp = true;
        reject(new Error("another tab keeps the automatic save from being opened"));
      }, blockedMs);
    };
  });
}

export async function openAutosaveDatabase(factory: IDBFactory, blockedMs: number, name = DB_NAME): Promise<IDBDatabase> {
  const db = await openAt(factory, name, blockedMs);
  if (storesPresent(db)) return db;
  // A database of this name created empty, by an open without a version: the stores come with the next one.
  const version = db.version + 1;
  db.close();
  return openAt(factory, name, blockedMs, version);
}

type Queued = { kind: "write"; part: PooledPart } | { kind: "clear" };

export function createAutosaveStore(factory: IDBFactory | undefined, storage: Storage | undefined, options: { blockedMs?: number; locks?: TabLocks; ready?: Promise<unknown> } = {}): AutosaveStore {
  const blockedMs = options.blockedMs ?? 3000;
  const locks = options.locks;
  const tab = `${Date.now().toString(36)}.${Math.random().toString(36).slice(2)}`;
  /** Whether this tab holds its lock: only then is a pin of it kept by other tabs. */
  const alive: Promise<boolean> = new Promise((resolve) => {
    if (!locks) return resolve(false);
    // A lock of a name no other tab asks is granted at once; a browser that holds it back is not waited for.
    setTimeout(() => resolve(false), 2000);
    locks
      .request(TAB_LOCK + tab, () => {
        resolve(true);
        return new Promise<void>(() => {});
      })
      .catch(() => resolve(false));
  });
  /** The keys of this tab's pin, as committed. */
  let pinned = new Set<string>();
  let opening: Promise<IDBDatabase | null> | null = null;
  let queued: Queued | null = null;
  let writing: Promise<void> | null = null;
  let last: AutosaveOutcome = "saved";
  let lastStamp = 0;
  /** The stamp of the part this tab last wrote to IndexedDB, or read from it. */
  let written: number | undefined;

  const stamp = () => (lastStamp = Math.max(Date.now(), lastStamp + 1));

  const legacy = {
    get(key: string): string | null {
      try {
        return storage?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    remove(...keys: string[]): void {
      try {
        for (const key of keys) storage?.removeItem(key);
      } catch {
        // A storage that cannot be reached holds nothing to remove.
      }
    },
    /** Where IndexedDB cannot be used: the part with its files, as before IndexedDB was. */
    write(part: PooledPart): AutosaveOutcome {
      if (!storage) return "unavailable";
      if ((part.keys ?? []).some((key) => !part.contents.has(key))) {
        store.onMissing?.();
        return "missing";
      }
      let content: string;
      try {
        content = withContents(part.content, part.contents);
      } catch {
        return "unavailable";
      }
      for (const each of [content, withoutKeptViews(content)]) {
        if (each === null) continue;
        try {
          storage.setItem(LEGACY_KEY, each);
          storage.setItem(LEGACY_STAMP_KEY, String(stamp()));
          return "saved";
        } catch (error) {
          if (!isQuota(error)) return "unavailable";
        }
      }
      return "full";
    },
  };

  function forget(db: IDBDatabase): void {
    db.close();
    opening = null;
  }

  function opened(): Promise<IDBDatabase | null> {
    opening ??= (async () => {
      if (!factory) return null;
      await options.ready?.catch(() => undefined);
      try {
        const db = await openAutosaveDatabase(factory, blockedMs);
        // Another tab upgrading the database waits for this connection to close.
        db.onversionchange = () => forget(db);
        db.onclose = () => {
          opening = null;
        };
        return db;
      } catch {
        // A private window, a storage the browser blocks, another tab in the way: tried again at the next write.
        opening = null;
        return null;
      }
    })();
    return opening;
  }

  /**
   * Puts each file `keys` names that the store lacks, or holds another text under the key, in `transaction`.
   * With `held`, a key `contents` does not carry must be held already: the transaction is aborted otherwise.
   */
  function ensureContents(transaction: IDBTransaction, tracker: ReturnType<typeof finished>, keys: string[], part: PooledPart, held = false): void {
    const store = transaction.objectStore(CONTENTS);
    const sent = new Set(part.sent ?? []);
    for (const key of keys) {
      const text = part.contents.get(key);
      if (text === undefined) {
        if (held) tracker.track(store.count(key), (count) => count === 0 && transaction.abort());
        continue;
      }
      // A key the engine computed again may name another file than the one stored under it by an earlier engine.
      if (sent.has(key)) tracker.track(store.get(key), (held) => held !== text && store.put(text, key));
      else tracker.track(store.count(key), (count) => count === 0 && store.put(text, key));
    }
  }

  async function writeIndexed(db: IDBDatabase, part: PooledPart): Promise<AutosaveOutcome> {
    const keys = part.keys ?? [...part.contents.keys()];
    const live = await alive;
    const pin = live && keys.some((key) => !pinned.has(key)) ? new Set([...pinned, ...keys]) : null;
    let content: string | null = part.content;
    while (content !== null) {
      try {
        const transaction = db.transaction([PARTS, CONTENTS], "readwrite");
        const tracker = finished(transaction);
        ensureContents(transaction, tracker, keys, part, true);
        const savedAt = stamp();
        transaction.objectStore(PARTS).put({ content, keys, savedAt } satisfies StoredPart, PART);
        if (pin) transaction.objectStore(PARTS).put({ keys: [...pin] } satisfies Pin, PIN + tab);
        tracker.close();
        try {
          await tracker.done;
        } catch (error) {
          // Stored without one of its files, the part could not be opened again: the copy before is kept.
          if (transaction.error === null) {
            store.onMissing?.();
            return "missing";
          }
          throw error;
        }
        written = savedAt;
        if (pin) pinned = pin;
        legacy.remove(LEGACY_KEY, LEGACY_STAMP_KEY);
        if (live) store.onStored?.(keys);
        return "saved";
      } catch (error) {
        if (!isQuota(error)) throw error;
      }
      content = content === part.content ? withoutKeptViews(part.content) : null;
    }
    return "full";
  }

  async function clearIndexed(db: IDBDatabase): Promise<void> {
    const transaction = db.transaction(PARTS, "readwrite");
    const tracker = finished(transaction);
    const parts = transaction.objectStore(PARTS);
    // Only the part this tab wrote or read: another tab's stays.
    tracker.track(parts.get(PART), (held: StoredPart | undefined) => held && (held.savedAt === undefined || held.savedAt === written) && parts.delete(PART));
    tracker.close();
    await tracker.done;
  }

  async function run(next: Queued): Promise<AutosaveOutcome> {
    const db = await opened();
    if (next.kind === "clear") {
      legacy.remove(LEGACY_KEY, LEGACY_STAMP_KEY);
      if (db) await clearIndexed(db).catch(() => {});
      return last;
    }
    if (db) {
      try {
        return await writeIndexed(db, next.part);
      } catch {
        forget(db);
      }
    }
    return legacy.write(next.part);
  }

  function report(outcome: AutosaveOutcome): void {
    if (outcome !== last) store.onOutcome?.(outcome);
    last = outcome;
  }

  async function drain(): Promise<void> {
    while (queued) {
      const next = queued;
      queued = null;
      report(await run(next));
    }
  }

  function start(): void {
    writing ??= drain().finally(() => {
      writing = null;
      if (queued) start();
    });
  }

  /** The pins of tabs that no longer hold their lock. A pin written after this look is never among them. */
  async function deadPins(db: IDBDatabase): Promise<Set<string>> {
    if (!locks) return new Set();
    const keys = await request(db.transaction(PARTS, "readonly").objectStore(PARTS).getAllKeys());
    const pins = keys.map(String).filter((key) => key.startsWith(PIN));
    if (pins.length === 0) return new Set();
    const held = new Set(((await locks.query()).held ?? []).map((lock) => lock.name));
    return new Set(pins.filter((key) => !held.has(TAB_LOCK + key.slice(PIN.length))));
  }

  /** Files no stored part nor living tab names, deleted in the transaction that reads the parts and the pins. */
  async function collect(db: IDBDatabase): Promise<void> {
    const dead = await deadPins(db);
    const transaction = db.transaction([PARTS, CONTENTS], "readwrite");
    const tracker = finished(transaction);
    const parts = transaction.objectStore(PARTS);
    const contents = transaction.objectStore(CONTENTS);
    const named = new Set<string>();
    let reading = 1;
    const decide = () => {
      if (--reading > 0) return;
      tracker.track(contents.getAllKeys(), (keys) => {
        for (const key of keys) if (!named.has(String(key))) contents.delete(key);
      });
      tracker.close();
    };
    tracker.track(parts.getAllKeys(), (keys) => {
      for (const key of keys.map(String)) {
        if (key !== PART && key !== REJECTED && !key.startsWith(PIN)) continue;
        if (dead.has(key)) {
          parts.delete(key);
          continue;
        }
        reading++;
        tracker.track(parts.get(key), (held: StoredPart | Pin | undefined) => {
          for (const each of held?.keys ?? []) named.add(each);
          decide();
        });
      }
      decide();
    });
    await tracker.done;
  }

  async function readIndexed(db: IDBDatabase): Promise<LoadedAutosave | null> {
    const transaction = db.transaction([PARTS, CONTENTS], "readonly");
    const held = (await request(transaction.objectStore(PARTS).get(PART))) as StoredPart | undefined;
    if (!held || typeof held.content !== "string") return null;
    const contentsStore = transaction.objectStore(CONTENTS);
    const texts = await Promise.all(held.keys.map((key) => request(contentsStore.get(key)) as Promise<unknown>));
    const contents = new Map<string, string>();
    const missing: string[] = [];
    held.keys.forEach((key, index) => {
      const text = texts[index];
      if (typeof text === "string") contents.set(key, text);
      else missing.push(key);
    });
    // A lost facets or picture text is left out: the part reopens without its saved picture.
    const optional = missing.length > 0 ? optionalTextKeys(held.content) : new Set<string>();
    const lost = missing.filter((key) => !optional.has(key));
    const loaded: LoadedAutosave = { content: held.content, contents, keys: held.keys.filter((key) => contents.has(key) || lost.includes(key)), savedAt: held.savedAt ?? 0, from: "indexedDB" };
    if (lost.length > 0) throw new MissingContent(loaded, lost);
    return loaded;
  }

  async function migrateRejected(db: IDBDatabase): Promise<void> {
    const rejected = legacy.get(LEGACY_REJECTED_KEY);
    if (rejected === null) return;
    const transaction = db.transaction(PARTS, "readwrite");
    const tracker = finished(transaction);
    transaction.objectStore(PARTS).put({ content: rejected, keys: [], savedAt: 0 } satisfies StoredPart, REJECTED);
    tracker.close();
    await tracker.done;
    legacy.remove(LEGACY_REJECTED_KEY);
  }

  const store: AutosaveStore = {
    async load() {
      const earlier = legacy.get(LEGACY_KEY);
      // An autosave written by a version before IndexedDB has no stamp: it loses only to one IndexedDB holds.
      const earlierStamp = Number(legacy.get(LEGACY_STAMP_KEY) ?? 0) || 0;
      const fromStorage: LoadedAutosave | null = earlier === null ? null : { content: earlier, contents: new Map(), keys: [], savedAt: earlierStamp, from: "localStorage" };
      const db = await opened();
      if (!db) return fromStorage;
      await migrateRejected(db).catch(() => {});
      let indexed: LoadedAutosave | null = null;
      try {
        indexed = await readIndexed(db);
      } catch (error) {
        if (error instanceof MissingContent && !(fromStorage && fromStorage.savedAt > error.loaded.savedAt)) throw error;
        // IndexedDB could not be read: it may hold a newer part, so the copy of `localStorage` does not replace it, and both stay.
        if (!(error instanceof MissingContent)) return fromStorage;
      }
      written = indexed?.savedAt;
      lastStamp = Math.max(lastStamp, indexed?.savedAt ?? 0, earlierStamp);
      if (fromStorage && (!indexed || fromStorage.savedAt > indexed.savedAt)) {
        // Moved to IndexedDB, and removed from `localStorage` once IndexedDB holds it.
        const outcome = await writeIndexed(db, fromStorage).catch((): AutosaveOutcome => "unavailable");
        if (outcome !== "saved") return fromStorage;
        await collect(db).catch(() => {});
        return { ...fromStorage, from: "indexedDB", savedAt: written ?? lastStamp };
      }
      if (fromStorage) legacy.remove(LEGACY_KEY, LEGACY_STAMP_KEY);
      await collect(db).catch(() => {});
      return indexed;
    },
    save(part) {
      queued = { kind: "write", part };
      start();
    },
    async flush() {
      while (writing) await writing;
      return last;
    },
    flushNow() {
      // Behind the write in progress, whose commit is already asked: a write beside it could commit last with an older part.
      if (queued) start();
    },
    async setAside(rejected) {
      await store.flush();
      const db = await opened();
      if (!db) {
        legacy.remove(LEGACY_KEY, LEGACY_STAMP_KEY);
        try {
          storage?.setItem(LEGACY_REJECTED_KEY, withContents(rejected.content, rejected.contents));
        } catch {
          // Too large for `localStorage`: the part is dropped from the way of the next autosave all the same.
        }
        return;
      }
      try {
        const transaction = db.transaction([PARTS, CONTENTS], "readwrite");
        const tracker = finished(transaction);
        const parts = transaction.objectStore(PARTS);
        parts.put({ content: rejected.content, keys: rejected.keys, savedAt: rejected.savedAt } satisfies StoredPart, REJECTED);
        ensureContents(transaction, tracker, rejected.keys, rejected);
        // Only the copy that was rejected: not one another tab wrote since.
        if (rejected.from === "indexedDB") tracker.track(parts.get(PART), (held: StoredPart | undefined) => held?.savedAt === rejected.savedAt && parts.delete(PART));
        tracker.close();
        await tracker.done;
      } catch {
        // IndexedDB refused the copy set aside: the rejected part is not kept, and is still removed from the way below when it came from `localStorage`.
      }
      if (rejected.from === "localStorage" && legacy.get(LEGACY_KEY) === rejected.content) legacy.remove(LEGACY_KEY, LEGACY_STAMP_KEY);
    },
    clear() {
      queued = { kind: "clear" };
      start();
    },
    async read(keys) {
      const found = new Map<string, string>();
      const db = await opened();
      if (!db || keys.length === 0) return found;
      const contents = db.transaction(CONTENTS, "readonly").objectStore(CONTENTS);
      const texts = await Promise.all(keys.map((key) => request(contents.get(key)) as Promise<unknown>));
      keys.forEach((key, index) => typeof texts[index] === "string" && found.set(key, texts[index] as string));
      return found;
    },
  };
  return store;
}
