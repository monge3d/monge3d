// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { Reader, Writer } from "./wire";

describe("wire format", () => {
  it("round-trips every scalar and keeps fields 4-byte aligned", () => {
    const buffer = new Writer().u32(7).u16(3).u16(0).f64(-2.5).string("né").u32Array([1, 2, 3]).u32(9).finish();
    expect(buffer.byteLength % 4).toBe(0);
    const reader = new Reader(buffer);
    expect(reader.u32()).toBe(7);
    expect(reader.u16()).toBe(3);
    expect(reader.u16()).toBe(0);
    expect(reader.f64()).toBe(-2.5);
    expect(reader.string()).toBe("né");
    expect(Array.from(reader.u32Array())).toEqual([1, 2, 3]);
    expect(reader.u32()).toBe(9);
  });

  it("returns typed arrays that are views on the message", () => {
    const buffer = new Writer().u32Array([10, 20]).finish();
    const values = new Reader(buffer).u32Array();
    expect(values.buffer).toBe(buffer);
  });

  it("refuses a truncated message", () => {
    const buffer = new Writer().u32(100).finish();
    expect(() => new Reader(buffer).u32Array()).toThrow(RangeError);
  });

  it("grows beyond its initial capacity", () => {
    const values = Array.from({ length: 1000 }, (_, i) => i);
    expect(Array.from(new Reader(new Writer().u32Array(values).finish()).u32Array())).toEqual(values);
  });
});
