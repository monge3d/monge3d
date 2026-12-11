// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { CONTENTS, DB_NAME, openAutosaveDatabase, PART, PARTS } from "./autosaveStore";

/** The working name, under which an earlier version kept its storage; nothing of it is removed, so that version still finds it. */
const FORMER = "forge3d";
// Each copy happens once: a key or an autosave removed afterwards must not come back from the old copy.
const KEYS_COPIED = `${DB_NAME}.formerKeysCopied`;
const AUTOSAVE_COPIED = `${DB_NAME}.formerAutosaveCopied`;

/** Copies every `forge3d.*` key whose `monge3d.*` twin is absent. */
export function copyFormerKeys(storage: Storage | undefined): void {
  if (!storage) return;
  try {
    if (storage.getItem(KEYS_COPIED) !== null) return;
    const former: string[] = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key?.startsWith(`${FORMER}.`)) former.push(key);
    }
    for (const key of former) {
      const twin = DB_NAME + key.slice(FORMER.length);
      const value = storage.getItem(key);
      if (value !== null && storage.getItem(twin) === null) storage.setItem(twin, value);
    }
    storage.setItem(KEYS_COPIED, "1");
  } catch {
    // Unreachable or full: tried again at the next start, for the keys still absent.
  }
}

function request<T>(asked: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    asked.onsuccess = () => resolve(asked.result);
    asked.onerror = () => reject(asked.error ?? new Error("IndexedDB request failed"));
  });
}

function completed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
  });
}

type Records = Map<string, [IDBValidKey[], unknown[]]>;

async function readAll(db: IDBDatabase): Promise<Records> {
  const transaction = db.transaction([PARTS, CONTENTS], "readonly");
  const done = completed(transaction);
  const records: Records = new Map();
  await Promise.all(
    [PARTS, CONTENTS].map(async (name) => {
      const store = transaction.objectStore(name);
      const [keys, values] = await Promise.all([request(store.getAllKeys()), request(store.getAll())]);
      records.set(name, [keys, values]);
    }),
  );
  await done;
  return records;
}

/** Copies the records of the database `forge3d` into `monge3d` when the latter holds no autosave and the former one. */
export async function copyFormerAutosave(factory: IDBFactory | undefined, storage: Storage | undefined, blockedMs = 3000): Promise<void> {
  // Without `databases()`, opening the old name would create it; without `localStorage`, the copy could not be remembered.
  if (!factory?.databases || !storage) return;
  try {
    if (storage.getItem(AUTOSAVE_COPIED) !== null) return;
    if ((await factory.databases()).some((each) => each.name === FORMER)) {
      const former = await openAutosaveDatabase(factory, blockedMs, FORMER);
      let records: Records;
      try {
        records = await readAll(former);
      } finally {
        former.close();
      }
      if (records.get(PARTS)?.[0].includes(PART)) {
        const current = await openAutosaveDatabase(factory, blockedMs);
        try {
          const held = await request(current.transaction(PARTS, "readonly").objectStore(PARTS).count(PART));
          if (held === 0) {
            const transaction = current.transaction([PARTS, CONTENTS], "readwrite");
            const done = completed(transaction);
            for (const [name, [keys, values]] of records) {
              const store = transaction.objectStore(name);
              keys.forEach((key, index) => store.put(values[index], key));
            }
            await done;
          }
        } finally {
          current.close();
        }
      }
    }
    storage.setItem(AUTOSAVE_COPIED, "1");
  } catch {
    // Tried again at the next start; the old database is left as it was.
  }
}

function browser<T>(get: () => T | null | undefined): T | undefined {
  try {
    return get() ?? undefined;
  } catch {
    return undefined;
  }
}

/** Run on import, first at startup: the keys before any module reads them, the autosave before its store opens. */
export const formerStorageCopied: Promise<void> = (() => {
  if (typeof window === "undefined") return Promise.resolve();
  const storage = browser(() => window.localStorage);
  copyFormerKeys(storage);
  return copyFormerAutosave(browser(() => window.indexedDB), storage);
})();
