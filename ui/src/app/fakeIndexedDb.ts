// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The part of IndexedDB that `autosaveStore` uses, in memory, for tests, as browsers behave:
 * - a transaction waits for every earlier one whose stores overlap and of which either writes;
 * - requests are answered in a later task; a transaction takes requests in the task that made it and
 *   in its callbacks, refuses those of any later task, and commits once a task passes with none left;
 * - a refused request, or a put past `quota` characters, aborts the transaction as a whole;
 * - opening at a higher version asks the other connections to close, and is blocked until they do.
 */

type Stores = Map<string, Map<string, unknown>>;

function sizeOf(value: unknown): number {
  return typeof value === "string" ? value.length : JSON.stringify(value).length;
}

function sizeOfAll(stores: Stores): number {
  let size = 0;
  for (const store of stores.values()) for (const value of store.values()) size += sizeOf(value);
  return size;
}

class FakeRequest<T = unknown> {
  result!: T;
  error: DOMException | null = null;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onupgradeneeded: (() => void) | null = null;
  onblocked: (() => void) | null = null;
}

export type FakeOperation = "get" | "count" | "getAll" | "getAllKeys" | "put" | "delete";

class FakeTransaction {
  error: DOMException | null = null;
  oncomplete: (() => void) | null = null;
  onabort: (() => void) | null = null;
  state: "waiting" | "active" | "committing" | "finished" = "waiting";
  private work: Stores = new Map();
  private readonly queue: { request: FakeRequest; run: () => unknown; operation: FakeOperation; store: string; key?: string }[] = [];
  private commitAsked = false;
  /** Requests are taken in the task that made the transaction, and in its callbacks and the microtasks after them. */
  private accepting = true;

  constructor(
    private readonly db: FakeDatabase,
    readonly names: string[],
    readonly mode: IDBTransactionMode,
  ) {
    setTimeout(() => {
      if (this.state === "waiting") this.accepting = false;
    }, 0);
  }

  start(): void {
    this.state = "active";
    this.work = new Map(this.names.map((name) => [name, new Map(this.db.held.data.get(name))]));
    this.later();
  }

  objectStore(name: string) {
    if (!this.names.includes(name)) throw new DOMException(`${name} is not in the transaction`, "NotFoundError");
    const writable = () => {
      if (this.mode !== "readwrite") throw new DOMException("read-only transaction", "ReadOnlyError");
    };
    const store = () => this.work.get(name)!;
    return {
      get: (key: string) => this.ask("get", name, key, () => store().get(key)),
      count: (key: string) => this.ask("count", name, key, () => (store().has(key) ? 1 : 0)),
      getAll: () => this.ask("getAll", name, undefined, () => [...store().values()]),
      getAllKeys: () => this.ask("getAllKeys", name, undefined, () => [...store().keys()]),
      put: (value: unknown, key: string) => (writable(), this.ask("put", name, key, () => (store().set(key, value), key))),
      delete: (key: string) => (writable(), this.ask("delete", name, key, () => void store().delete(key))),
    };
  }

  commit(): void {
    if (this.state === "finished" || this.commitAsked) throw new DOMException("The transaction has finished.", "InvalidStateError");
    this.commitAsked = true;
  }

  abort(error?: DOMException): void {
    if (this.state === "finished") return;
    this.state = "finished";
    this.error = error ?? null;
    this.queue.length = 0;
    this.db.finished(this);
    this.onabort?.();
  }

  private ask<T>(operation: FakeOperation, store: string, key: string | undefined, run: () => T): FakeRequest<T> {
    if (this.state === "finished" || this.state === "committing" || this.commitAsked || !this.accepting) throw new DOMException("The transaction is not active.", "TransactionInactiveError");
    const request = new FakeRequest<T>();
    this.queue.push({ request: request as FakeRequest, run, operation, store, key });
    return request;
  }

  /** Stops taking requests in the next task, then answers them in a task after it: a task the callbacks scheduled runs between the two. */
  private later(): void {
    setTimeout(() => {
      this.accepting = false;
      setTimeout(() => this.step(), 0);
    }, 0);
  }

  private step(): void {
    if (this.state !== "active") return;
    if (this.queue.length === 0) return this.finish();
    this.accepting = true;
    this.later();
    while (this.queue.length > 0 && this.state === "active") {
      const { request, run, operation, store, key } = this.queue.shift()!;
      const refusal = this.db.held.factory.failOn?.(operation, store, key);
      if (refusal) {
        request.error = refusal;
        request.onerror?.();
        return this.abort(refusal);
      }
      request.result = run();
      if (operation === "put" && sizeOfAll(new Map([...this.db.held.data, ...this.work])) > this.db.held.factory.quota) {
        return this.abort(new DOMException("The quota has been exceeded.", "QuotaExceededError"));
      }
      request.onsuccess?.();
    }
  }

  private finish(): void {
    this.state = "committing";
    if (this.mode === "readwrite") for (const [name, store] of this.work) this.db.held.data.set(name, store);
    this.state = "finished";
    this.db.held.factory.commits++;
    this.db.finished(this);
    this.oncomplete?.();
  }
}

interface Held {
  factory: FakeIndexedDb;
  data: Stores;
  version: number;
  connections: Set<FakeDatabase>;
  transactions: FakeTransaction[];
}

class FakeDatabase {
  closed = false;
  onversionchange: (() => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(
    readonly held: Held,
    readonly version: number,
  ) {}

  get objectStoreNames() {
    return { contains: (name: string) => this.held.data.has(name) };
  }

  createObjectStore(name: string): void {
    this.held.data.set(name, new Map());
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.held.connections.delete(this);
    this.held.factory.wake();
  }

  transaction(names: string | string[], mode: IDBTransactionMode = "readonly") {
    if (this.closed) throw new DOMException("The database connection is closing.", "InvalidStateError");
    const transaction = new FakeTransaction(this, typeof names === "string" ? [names] : names, mode);
    this.held.transactions.push(transaction);
    this.schedule();
    return transaction;
  }

  finished(transaction: FakeTransaction): void {
    this.held.transactions = this.held.transactions.filter((each) => each !== transaction);
    this.schedule();
  }

  /** Starts each waiting transaction that no earlier unfinished one overlaps in a way that conflicts. */
  private schedule(): void {
    const earlier: FakeTransaction[] = [];
    for (const transaction of this.held.transactions) {
      const conflicts = earlier.some((other) => other.names.some((name) => transaction.names.includes(name)) && (other.mode === "readwrite" || transaction.mode === "readwrite"));
      if (transaction.state === "waiting" && !conflicts) transaction.start();
      earlier.push(transaction);
    }
  }
}

export class FakeIndexedDb {
  quota = Number.POSITIVE_INFINITY;
  /** Refuses to open, as a private window or blocked storage may. */
  blocked = false;
  commits = 0;
  failOn?: (operation: FakeOperation, store: string, key?: string) => DOMException | undefined;
  private byName = new Map<string, Held>();
  private waiting: (() => void)[] = [];

  open(name: string, version?: number) {
    const request = new FakeRequest<FakeDatabase>();
    setTimeout(() => {
      if (this.blocked) {
        request.error = new DOMException("The operation is insecure.", "SecurityError");
        return request.onerror?.();
      }
      const held = this.byName.get(name) ?? { factory: this, data: new Map(), version: 0, connections: new Set(), transactions: [] };
      this.byName.set(name, held);
      const wanted = version ?? Math.max(held.version, 1);
      if (wanted < held.version) {
        request.error = new DOMException("The requested version is less than the existing version.", "VersionError");
        return request.onerror?.();
      }
      const connect = () => {
        const upgrade = wanted > held.version;
        held.version = wanted;
        const db = new FakeDatabase(held, wanted);
        held.connections.add(db);
        request.result = db;
        if (upgrade) request.onupgradeneeded?.();
        request.onsuccess?.();
      };
      if (wanted === held.version || held.connections.size === 0) return connect();
      for (const other of [...held.connections]) other.onversionchange?.();
      if (held.connections.size === 0) return connect();
      request.onblocked?.();
      const retry = () => {
        if (held.connections.size === 0) connect();
        else this.waiting.push(retry);
      };
      this.waiting.push(retry);
    }, 0);
    return request;
  }

  async databases(): Promise<{ name: string; version: number }[]> {
    return [...this.byName.entries()].map(([name, held]) => ({ name, version: held.version }));
  }

  wake(): void {
    const waiting = this.waiting;
    this.waiting = [];
    for (const each of waiting) each();
  }

  /** What a store of a database holds, read directly. */
  contents(database: string, store: string): Map<string, unknown> {
    return this.byName.get(database)?.data.get(store) ?? new Map();
  }
}

export class FakeStorage {
  readonly items = new Map<string, string>();
  quota = Number.POSITIVE_INFINITY;
  get length() {
    return this.items.size;
  }
  clear(): void {
    this.items.clear();
  }
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
  setItem(key: string, value: string): void {
    if (value.length > this.quota) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    this.items.set(key, value);
  }
}

/** The Web Locks of the tabs of one browser, for tests: a lock is granted at once and held until `release`. */
export class FakeLocks {
  readonly held = new Set<string>();

  request(name: string, callback: () => Promise<void>): Promise<unknown> {
    this.held.add(name);
    return callback();
  }

  query(): Promise<{ held: { name: string }[] }> {
    return Promise.resolve({ held: [...this.held].map((name) => ({ name })) });
  }

  /** Every tab that holds a lock is closed. */
  release(): void {
    this.held.clear();
  }
}
