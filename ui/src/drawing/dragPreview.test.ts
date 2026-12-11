// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { LaidAnnotation, LaidDimension } from "../engine/types";
import { DRAG_THRESHOLD, LatestRequest, listsAt, residual, withAnnotationLayout, withDimensionLayout, type DragLayout } from "./dragPreview";

const dimension = (id: number, member?: number): LaidDimension & { id: number } =>
  ({ id, member, view: 1, sheet: 1, type: "horizontal", references: [], state: "upToDate", value: 10, text: `${id}:${member}`, measuredText: "", position: [0, 0], textPosition: [0, 0], textAngle: 0, textHeight: 3.5, extensionLines: [], arrows: [] }) as LaidDimension & { id: number };
const annotation = (id: number, origin: [number, number] = [0, 0]): LaidAnnotation & { id: number } => ({ id, kind: "note", origin, items: [], box: [0, 0, 1, 1] }) as unknown as LaidAnnotation & { id: number };

describe("the layout of a drag", () => {
  it("draws the members of the dimension dragged in its place, the others untouched", () => {
    const laid = [dimension(1), dimension(2, 0), dimension(2, 1), dimension(3)];
    const moved = [{ ...dimension(2, 0), text: "moved 0" }, { ...dimension(2, 1), text: "moved 1" }];
    const layout: DragLayout = { kind: "dimension", id: 2, asked: [1, 2], dimensions: moved, annotations: [] };
    expect(withDimensionLayout(laid, layout).map((each) => each.text)).toEqual(["1:undefined", "moved 0", "moved 1", "3:undefined"]);
    expect(withDimensionLayout(laid, null)).toBe(laid);
    expect(withDimensionLayout(laid, { ...layout, kind: "annotation" })).toBe(laid);
  });

  it("draws the annotation dragged, and the frames attached to a dimension dragged, where the layout put them", () => {
    const laid = [annotation(1), annotation(2), annotation(3)];
    const layout: DragLayout = { kind: "dimension", id: 7, asked: [0, 0], dimensions: [], annotations: [annotation(2, [5, 6])] };
    expect(withAnnotationLayout(laid, layout).map((each) => each.origin)).toEqual([[0, 0], [5, 6], [0, 0]]);
    expect(withAnnotationLayout(laid, null)).toBe(laid);
  });

  it("moves the text by what the cursor went past the layout drawn", () => {
    expect(residual([4, -3], null)).toEqual([4, -3]);
    expect(residual([4, -3], { kind: "annotation", id: 1, asked: [3, -1], dimensions: [], annotations: [] })).toEqual([1, -2]);
  });
});

describe("one layout request at a time", () => {
  const deferred = () => {
    const calls: { asked: number; resolve: (value: string) => void; reject: () => void }[] = [];
    const send = (asked: number) => new Promise<string>((resolve, reject) => calls.push({ asked, resolve, reject: () => reject(new Error("refused")) }));
    return { calls, send };
  };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("sends only the latest of what was asked while one was in flight", async () => {
    const { calls, send } = deferred();
    const settled: [number, string][] = [];
    const request = new LatestRequest(send, (asked: number, result: string) => settled.push([asked, result]));
    request.ask(1);
    request.ask(2);
    request.ask(3);
    expect(calls.map((each) => each.asked)).toEqual([1]);
    calls[0]!.resolve("one");
    await flush();
    expect(settled).toEqual([[1, "one"]]);
    expect(calls.map((each) => each.asked)).toEqual([1, 3]);
    calls[1]!.reject();
    await flush();
    request.ask(4);
    expect(calls.map((each) => each.asked)).toEqual([1, 3, 4]);
  });

  it("drops what returns after it is stopped, and sends again at once", async () => {
    const { calls, send } = deferred();
    const settled: number[] = [];
    const request = new LatestRequest(send, (asked: number) => settled.push(asked));
    request.ask(1);
    request.ask(2);
    request.stop();
    request.ask(5);
    expect(calls.map((each) => each.asked)).toEqual([1, 5]);
    calls[0]!.resolve("late");
    calls[1]!.resolve("five");
    await flush();
    expect(settled).toEqual([5]);
    expect(calls).toHaveLength(2);
  });
});

describe("the lists drawn while the new ones are fetched", () => {
  const all = { "1:1:2": "two", "1:1:5": "five", "1:2:6": "other sheet", "2:1:7": "other document" };

  it("takes the lists of the revision when they are there", () => {
    expect(listsAt(all, 1, 1, 5)).toBe("five");
  });

  it("falls back to the latest earlier revision of the same sheet until they arrive", () => {
    expect(listsAt(all, 1, 1, 6)).toBe("five");
    expect(listsAt(all, 1, 1, 4)).toBe("two");
  });

  it("finds nothing for a sheet that was never laid out, or only later revisions", () => {
    expect(listsAt(all, 1, 3, 9)).toBeUndefined();
    expect(listsAt(all, 1, 1, 1)).toBeUndefined();
  });
});

describe("the threshold of a drag", () => {
  it("is the one the release uses", () => {
    expect(DRAG_THRESHOLD).toBe(0.3);
  });
});
