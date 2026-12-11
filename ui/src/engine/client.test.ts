// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { EngineClient, EngineError, EngineInterrupted, reading, type TextStore } from "./client";
import { Reader, Writer } from "./wire";

type Params = Record<string, unknown>;

/** An engine that answers each call with `answer`, and records what it was asked. */
function fakeEngine(answer: (method: string, params: Params) => unknown) {
  const asked: { method: string; params: Params }[] = [];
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

const TREE = { components: [{ id: 1 }], parts: [], occurrences: [] };

describe("EngineClient", () => {
  it("counts the calls that may change the engine, and another engine taking over, never a reading", async () => {
    const { client } = fakeEngine((method) => (method === "doc.state" ? { features: [], revision: 1 } : {}));
    const start = client.changes();
    await client.partDocumentState(3);
    expect(client.changes()).toBe(start);
    await client.setWorkPart(3, [1]);
    expect(client.changes()).toBe(start + 1);
    client.replaced();
    expect(client.changes()).toBe(start + 2);
  });

  it("sends a request larger than a piece as leading pieces, each answered, then the rest under its header", async () => {
    const frames: Uint8Array[] = [];
    const held = new Map<number, Uint8Array[]>();
    const client = new EngineClient(async (request) => {
      const frame = new Uint8Array(request);
      frames.push(frame);
      const reader = new Reader(request);
      const id = reader.u32();
      if (reader.u16() === 14) {
        reader.u16();
        const whole = reader.u32();
        held.set(whole, [...(held.get(whole) ?? []), frame.slice(12)]);
        return new Writer().u32(id).u16(0).u16(0).finish();
      }
      const parts = [frame.slice(0, 8), ...(held.get(id) ?? []), frame.slice(8)];
      const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
      parts.reduce((at, part) => (joined.set(part, at), at + part.byteLength), 0);
      const again = new Reader(joined.buffer);
      again.u32();
      again.u16();
      again.u16();
      const { params } = JSON.parse(again.string()) as { params: { content: string } };
      return new Writer().u32(id).u16(0).u16(0).string(JSON.stringify({ doc: params.content.length, documents: [], replaced: [], problems: [] })).finish();
    }, () => {}, 1000);
    const content = "x".repeat(4321);
    expect((await client.openFile(content)).doc).toBe(content.length);
    expect(frames.length).toBe(5);
    expect(Math.max(...frames.map((frame) => frame.byteLength))).toBeLessThanOrEqual(1012);
  });

  it("tells the readings as the engine does", () => {
    for (const method of ["doc.state", "assembly.state", "doc.wireframe", "session.save", "measure.distance", "evaluate.curve"]) expect(reading(method, {})).toBe(true);
    expect(reading("doc.save", {})).toBe(true);
    expect(reading("doc.save", { file: true })).toBe(false);
    expect(reading("doc.saveFiles", { only: [] })).toBe(true);
    expect(reading("doc.saveFiles", { only: [2] })).toBe(false);
    for (const method of ["assembly.setWorkPart", "feature.add", "doc.load", "component.update"]) expect(reading(method, {})).toBe(false);
  });

  it("asks the assembly of a state only when its revision moved, and gives the one it holds otherwise", async () => {
    let revision = 7;
    const { client, asked } = fakeEngine((method, params) => {
      const held = method === "doc.state" ? params.assemblySince : params.since;
      if (method === "doc.state") return held === revision ? { features: [], assemblyRevision: revision } : { features: [], assemblyRevision: revision, assembly: { ...TREE, assemblyRevision: revision } };
      return held === revision ? { unchanged: true, assemblyRevision: revision } : { ...TREE, assemblyRevision: revision };
    });
    const first = (await client.partDocumentState(3)).assembly;
    expect(first?.components).toEqual([{ id: 1 }]);
    expect(asked[0]!.params).toEqual({ doc: 3 });
    expect((await client.partDocumentState(3)).assembly).toBe(first);
    expect(asked[1]!.params).toEqual({ doc: 3, assemblySince: 7 });
    expect(await client.assemblyState(3)).toBe(first);
    expect(asked[2]!.params).toEqual({ doc: 3, since: 7 });

    revision = 8;
    const moved = await client.assemblyState(3);
    expect(moved).not.toBe(first);
    expect((await client.documentState(3) as { assembly?: unknown }).assembly).toBe(moved);
    expect(asked.at(-1)?.params).toEqual({ doc: 3, assemblySince: 8 });
  });

  it("builds the state from a delta on the revision it holds, keeping the unchanged items, and asks again in full from another", async () => {
    const tree = { components: [{ id: 1 }, { id: 2 }, { id: 3 }], parts: [{ part: "a" }], occurrences: [], solved: true };
    let answer: unknown = { ...tree, assemblyRevision: 4 };
    const { client, asked } = fakeEngine(() => answer);
    const first = await client.assemblyState(3);
    answer = { assemblyRevision: 5, delta: { base: 4, set: { solved: false }, items: { components: { length: 3, changed: [[1, { id: 2, name: "b" }]] } }, removed: ["parts"] } };
    const next = await client.assemblyState(3);
    expect(asked.at(-1)?.params).toEqual({ doc: 3, since: 4 });
    expect(next.components).toEqual([{ id: 1 }, { id: 2, name: "b" }, { id: 3 }]);
    expect(next.components[0]).toBe(first.components[0]);
    expect((next as unknown as { solved: boolean }).solved).toBe(false);
    expect("parts" in next).toBe(false);
    answer = { assemblyRevision: 7, delta: { base: 6, set: {}, items: {}, removed: [] } };
    let calls = 0;
    const again = fakeEngine(() => (++calls === 1 ? { ...tree, assemblyRevision: 2 } : calls === 2 ? answer : { ...tree, assemblyRevision: 7 }));
    await again.client.assemblyState(3);
    expect((await again.client.assemblyState(3)).components).toHaveLength(3);
    expect(again.asked.map((each) => each.params)).toEqual([{ doc: 3 }, { doc: 3, since: 2 }, { doc: 3 }]);
  });

  it("writes again only the documents whose revision moved, and restores every document with its texts read back from the store", async () => {
    const step = "ISO-10303-21; a big file";
    const revisions: Record<number, number> = { 1: 10, 2: 11 };
    const { client, asked } = fakeEngine((method, params) => {
      if (method === "session.save") {
        const since = params.since as { instance: number; revisions: Record<string, number> } | undefined;
        const known = params.knownContents as string[];
        return {
          instance: 5,
          nextDocument: 3,
          documents: [1, 2].map((doc) =>
            since?.revisions[doc] === revisions[doc]
              ? { doc, revision: revisions[doc], saved: false, unchanged: true }
              : { doc, revision: revisions[doc], content: `part ${doc} at ${revisions[doc]}`, saved: false, ...(doc === 2 ? { contentKeys: ["k"], contentsVersion: 1, ...(known.includes("k") ? {} : { contents: { k: step } }) } : {}) },
          ),
        };
      }
      if (method === "session.restore") return { documents: [1, 2], problems: [] };
      return {};
    });
    const stored = new Map<string, string>();
    const store: TextStore = { read: async (keys) => new Map(keys.flatMap((key): [string, string][] => (stored.has(key) ? [[key, stored.get(key)!]] : []))) };
    client.useTextStore(store);

    const first = await client.saveSession(true);
    expect(first.documents.map((each) => each.content)).toEqual(["part 1 at 10", "part 2 at 11"]);
    expect(first.documents[1]!.contents).toBeUndefined();
    expect(client.heldTextCharacters()).toBe(step.length);
    stored.set("k", step);
    client.textsStored(["k"]);
    expect(client.heldTextCharacters()).toBe(0);

    revisions[1] = 12;
    const second = await client.saveSession(true);
    expect(asked.at(-1)?.params).toMatchObject({ knownContents: ["k"], since: { instance: 5, revisions: { 1: 10, 2: 11 } } });
    expect(second.documents.map((each) => each.content)).toEqual(["part 1 at 12", "part 2 at 11"]);
    expect(second.documents[1]!.contentKeys).toEqual(["k"]);

    await client.restoreSession(second);
    const restored = asked.at(-1)!.params as { documents: { doc: number; content: string; contents?: Record<string, string> }[] };
    expect(restored.documents.map((each) => each.content)).toEqual(["part 1 at 12", "part 2 at 11"]);
    expect(restored.documents[1]!.contents).toEqual({ k: step });

    // A text the store lost: the session cannot be given back, and the engine is asked for it again.
    stored.clear();
    expect(await client.canGiveBack(second)).toBe(false);
    await expect(client.restoreSession(second)).rejects.toThrow(/could not be read/);
    client.forgetStoredTexts();
    const third = await client.saveSession(true);
    expect(asked.at(-1)?.params).toEqual({ history: true, kept: true, knownContents: [] });
    expect(await client.canGiveBack(third)).toBe(true);
    expect(client.heldTextCharacters()).toBe(step.length);
  });

  it("keeps the parts the structure only left unloaded with their texts, and gives them back at a restore", async () => {
    const facets = "facets of the brick";
    const { client, asked } = fakeEngine((method) => {
      if (method === "session.save") return { instance: 2, nextDocument: 2, documents: [], carried: [{ part: "b", name: "brick", content: "{}", contentKeys: ["f"], contents: { f: facets } }, { part: "p", name: "plate" }] };
      if (method === "session.restore") return { documents: [], problems: [] };
      return {};
    });
    const saved = await client.saveSession(true);
    expect(saved.carried).toEqual([{ part: "b", name: "brick", content: "{}", contentKeys: ["f"] }, { part: "p", name: "plate" }]);
    expect(await client.canGiveBack(saved)).toBe(true);
    await client.restoreSession(saved);
    expect((asked.at(-1)!.params as { carried: unknown[] }).carried).toEqual([{ part: "b", name: "brick", content: "{}", contentKeys: ["f"], contents: { f: facets } }, { part: "p", name: "plate" }]);
  });

  it("sends a part with every text it names, those it no longer holds read from the store", async () => {
    const { client, asked } = fakeEngine((method) => (method === "doc.load" ? { doc: 4 } : { content: "assembly", contentKeys: ["a", "b"], contents: {} }));
    client.useTextStore({ read: async (keys) => new Map(keys.map((key) => [key, `text ${key}`])) });
    await client.loadDocument("assembly", { contents: new Map([["a", "text a"]]), keys: ["a", "b"] });
    expect(asked[0]!.params.contents).toEqual({ a: "text a", b: "text b" });
    client.textsStored(["a", "b"]);
    const saved = await client.savePooled(4);
    expect(asked[1]!.params.knownContents).toEqual(["a", "b"]);
    expect(saved.keys).toEqual(["a", "b"]);
    expect(saved.contents.size).toBe(0);
    expect(client.heldTextCharacters()).toBe(0);
  });

  it("reuses nothing of an engine that was replaced, and asks again a tree it does not hold", async () => {
    let instance = 5;
    let revision = 7;
    const { client, asked } = fakeEngine((method, params) => {
      if (method === "session.save") return { instance, nextDocument: 2, documents: [{ doc: 1, revision: 3, saved: false, content: `part of ${instance}` }] };
      if (method === "assembly.state") return params.since !== undefined ? { unchanged: true, assemblyRevision: revision } : { ...TREE, assemblyRevision: revision };
      return { features: [], assemblyRevision: revision, ...(params.assemblySince === revision ? {} : { assembly: { ...TREE, assemblyRevision: revision } }) };
    });
    await client.saveSession(true);
    await client.partDocumentState(3);

    // Another engine answers a save that names the documents of the first: they are written in full and kept.
    instance = 6;
    const other = await client.saveSession(true);
    expect(asked.at(-1)?.params.since).toEqual({ instance: 5, revisions: { 1: 3 } });
    expect(other.documents[0]!.content).toBe("part of 6");
    await client.saveSession(true);
    expect(asked.at(-1)?.params.since).toEqual({ instance: 6, revisions: { 1: 3 } });

    client.replaced();
    await client.saveSession(true);
    expect(asked.at(-1)?.params.since).toBeUndefined();
    await client.partDocumentState(3);
    expect(asked.at(-1)?.params).toEqual({ doc: 3 });

    // An answer `unchanged` at a revision the page does not hold: the tree is asked again in full.
    revision = 9;
    const tree = await client.assemblyState(3);
    expect(tree.components).toEqual([{ id: 1 }]);
    expect(asked.slice(-2).map((each) => each.params)).toEqual([{ doc: 3, since: 7 }, { doc: 3 }]);

    // A closed document's tree is dropped.
    await client.closeDocument(3);
    await client.partDocumentState(3);
    expect(asked.at(-1)?.params).toEqual({ doc: 3 });
  });

  it("tells a request the user interrupted from one the engine refused", async () => {
    let flags = 2;
    const client = new EngineClient(async (request: ArrayBuffer) => {
      const id = new Reader(request).u32();
      return new Writer().u32(id).u16(1).u16(flags).string("Interrupted: nothing was changed").finish();
    });
    const interrupted = await client.closeDocument(3).catch((error: unknown) => error);
    expect(interrupted).toBeInstanceOf(EngineInterrupted);
    expect(interrupted).toBeInstanceOf(EngineError);
    expect((interrupted as Error).message).toBe("Interrupted: nothing was changed");
    flags = 1;
    const refused = await client.closeDocument(3).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(EngineError);
    expect(refused).not.toBeInstanceOf(EngineInterrupted);
  });
});
