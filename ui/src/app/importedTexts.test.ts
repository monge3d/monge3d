// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { EngineClient } from "../engine/client";
import type { SavedSession } from "../engine/types";
import { Reader, Writer } from "../engine/wire";
import { createAutosaveStore } from "./autosaveStore";
import { FakeIndexedDb, FakeLocks, FakeStorage } from "./fakeIndexedDb";
import { keepTextsIn, sessionToGiveBack } from "./importedTexts";

type Params = Record<string, unknown>;

const STEP = "ISO-10303-21; an imported file";
const ASSEMBLY = JSON.stringify({ format: "monge3d-part", version: 2, id: "a", features: [{ id: 1, type: "importedBody", pooledContent: "x" }] });

/** An engine holding one assembly (document 4) that names the imported text `x`, sent unless the page says it knows it. */
function fakeEngine() {
  const asked: { method: string; params: Params }[] = [];
  const answer = (method: string, params: Params): unknown => {
    const known = (params.knownContents as string[] | undefined) ?? [];
    if (method === "doc.save") return { content: ASSEMBLY, contentKeys: ["x"], contents: known.includes("x") ? {} : { x: STEP } };
    if (method === "session.save") {
      return { instance: 9, nextDocument: 5, documents: [{ doc: 4, revision: 1, saved: false, content: ASSEMBLY, contentKeys: ["x"], contentsVersion: 1, ...(known.includes("x") ? {} : { contents: { x: STEP } }) }] };
    }
    return {};
  };
  const transport = async (request: ArrayBuffer): Promise<ArrayBuffer> => {
    const reader = new Reader(request);
    const id = reader.u32();
    reader.u16();
    reader.u16();
    const { method, params } = JSON.parse(reader.string()) as { method: string; params: Params };
    asked.push({ method, params });
    return new Writer().u32(id).u16(0).u16(0).string(JSON.stringify(answer(method, params))).finish();
  };
  return { client: new EngineClient(transport), asked };
}

function browser() {
  const databases = new FakeIndexedDb();
  const storage = new FakeStorage();
  const locks = new FakeLocks();
  const tab = (alive = true) => createAutosaveStore(databases as unknown as IDBFactory, storage, alive ? { locks } : {});
  return { databases, locks, tab, contents: () => databases.contents("monge3d", "contents") };
}

const own = <T,>(call: () => Promise<T>) => call();

describe("the imported texts kept in the autosave's store", () => {
  it("can still be given to a new engine after another tab wrote its part and a third one started", async () => {
    const { tab, contents } = browser();
    const { client } = fakeEngine();
    const a = tab();
    keepTextsIn(client, a, () => {});
    a.save(await client.savePooled(4));
    expect(await a.flush()).toBe("saved");
    const session = await client.saveSession(true);
    expect(client.heldTextCharacters()).toBe(0);

    // Another tab writes its own part over the one of `a`; a third one starts and collects.
    const b = tab();
    b.save({ content: JSON.stringify({ format: "monge3d-part", version: 2, id: "b", features: [] }), contents: new Map() });
    expect(await b.flush()).toBe("saved");
    await tab().load();
    expect(contents().has("x")).toBe(true);

    // The engine of `a` ended: every document is given back, its text read from the store.
    expect(await client.canGiveBack(session)).toBe(true);
    const ready = await client.withTexts(session);
    expect(ready.documents[0]!.contents).toEqual({ x: STEP });
  });

  it("writes a part again at once, with its text, when the store lost it", async () => {
    const { tab, contents } = browser();
    const { client, asked } = fakeEngine();
    const a = tab();
    const again: Promise<void>[] = [];
    keepTextsIn(client, a, () => {
      again.push(client.savePooled(4).then((saved) => a.save(saved)));
    });
    a.save(await client.savePooled(4));
    expect(await a.flush()).toBe("saved");
    expect(client.heldTextCharacters()).toBe(0);

    contents().delete("x");
    const lacking = await client.savePooled(4);
    expect(lacking.contents.size).toBe(0);
    const outcomes: string[] = [];
    a.onOutcome = (outcome) => outcomes.push(outcome);
    a.save(lacking);
    await a.flush();
    expect(again).toHaveLength(1);
    await Promise.all(again);
    expect(await a.flush()).toBe("saved");
    expect(outcomes).toEqual(["missing", "saved"]);
    expect(asked.filter((each) => each.method === "doc.save").map((each) => each.params.knownContents)).toEqual([[], ["x"], []]);
    expect(contents().get("x")).toBe(STEP);
    expect(client.heldTextCharacters()).toBe(0);
  });

  it("keeps every text in memory in a tab that cannot hold a lock", async () => {
    const { tab } = browser();
    const { client } = fakeEngine();
    const a = tab(false);
    keepTextsIn(client, a, () => {});
    a.save(await client.savePooled(4));
    expect(await a.flush()).toBe("saved");
    expect(client.heldTextCharacters()).toBe(STEP.length);
  });
});

describe("the session given to a new engine at an idle restart", () => {
  it("is written again by the running engine when the store lost a text it names", async () => {
    const { tab, contents } = browser();
    const { client, asked } = fakeEngine();
    const a = tab();
    keepTextsIn(client, a, () => {});
    await client.saveSession(true);
    a.save(await client.savePooled(4));
    expect(await a.flush()).toBe("saved");
    expect(client.heldTextCharacters()).toBe(0);

    contents().clear();
    const session: SavedSession = await sessionToGiveBack(client, own);
    const saves = asked.filter((each) => each.method === "session.save");
    expect(saves.at(-2)?.params.knownContents).toEqual(["x"]);
    expect(saves.at(-1)?.params).toEqual({ history: true, kept: true, knownContents: [] });
    expect(await client.canGiveBack(session)).toBe(true);
  });

  it("is the first save when every text can be read back", async () => {
    const { tab } = browser();
    const { client, asked } = fakeEngine();
    const a = tab();
    keepTextsIn(client, a, () => {});
    a.save(await client.savePooled(4));
    expect(await a.flush()).toBe("saved");
    await sessionToGiveBack(client, own);
    expect(asked.filter((each) => each.method === "session.save")).toHaveLength(1);
  });
});
