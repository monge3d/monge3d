// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { CommitGesture } from "./commitGesture";

function slider(start = 0) {
  const document = { value: start, undo: [] as number[] };
  const previews: (number | null)[] = [];
  const gesture = new CommitGesture<number>({
    preview: (value) => previews.push(value),
    commit: (value) => {
      document.undo.push(document.value);
      document.value = value;
    },
    current: () => document.value,
  });
  return { document, previews, gesture };
}

describe("a slider that changes the document", () => {
  it("previews every position of a drag and commits once, on release", () => {
    const { document, previews, gesture } = slider();
    for (let value = 1; value <= 60; value++) gesture.input(value);
    expect(previews).toHaveLength(60);
    expect(document.undo).toEqual([]);
    gesture.change();
    gesture.release();
    expect(document.value).toBe(60);
    expect(document.undo).toEqual([0]);
  });

  it("commits once when the pointer is let go without a native change", () => {
    const { document, gesture } = slider(20);
    for (const value of [25, 40, 35]) gesture.input(value);
    gesture.release();
    gesture.release();
    expect(document.value).toBe(35);
    expect(document.undo).toEqual([20]);
  });

  it("commits nothing when let go where it started, and ends the preview", () => {
    const { document, previews, gesture } = slider(30);
    for (const value of [40, 50, 30]) gesture.input(value);
    gesture.change();
    expect(document.undo).toEqual([]);
    expect(previews.at(-1)).toBeNull();
  });

  it("commits once for an arrow key held down, when it comes up", () => {
    const { document, gesture } = slider(10);
    for (let step = 1; step <= 8; step++) {
      gesture.keyDown();
      gesture.input(10 + step);
      gesture.change();
    }
    expect(document.undo).toEqual([]);
    gesture.keyUp();
    expect(document.value).toBe(18);
    expect(document.undo).toEqual([10]);
  });

  it("makes each key press its own step of undo", () => {
    const { document, gesture } = slider(0);
    for (let press = 1; press <= 3; press++) {
      gesture.keyDown();
      gesture.input(press);
      gesture.change();
      gesture.keyUp();
    }
    expect(document.undo).toEqual([0, 1, 2]);
  });

  it("commits what a held key reached when the focus is lost before it comes up", () => {
    const { document, gesture } = slider(0);
    gesture.keyDown();
    gesture.input(5);
    gesture.blur();
    gesture.keyUp();
    expect(document.undo).toEqual([0]);
    expect(document.value).toBe(5);
  });

  it("goes on through a native change and a lost focus while the pointer is down", () => {
    const { document, previews, gesture } = slider(0);
    gesture.pointerDown();
    for (const value of [10, 41]) gesture.input(value);
    gesture.change();
    gesture.blur();
    for (const value of [50, 62]) gesture.input(value);
    expect(document.undo).toEqual([]);
    expect(previews).toEqual([10, 41, 50, 62]);
    gesture.release();
    gesture.change();
    expect(document.value).toBe(62);
    expect(document.undo).toEqual([0]);
  });

  it("commits a value set at once, as a typed fill does", () => {
    const { document, gesture } = slider(0);
    gesture.input(80);
    gesture.change();
    expect(document.value).toBe(80);
  });
});
