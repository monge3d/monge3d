// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// Binary encoding shared with the engine; the format is specified in
// protocol/README.md and the two implementations must change together.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class Writer {
  private bytes = new Uint8Array(64);
  private view = new DataView(this.bytes.buffer);
  private length = 0;

  u16(value: number): this {
    this.reserve(2);
    this.view.setUint16(this.length, value, true);
    this.length += 2;
    return this;
  }

  u32(value: number): this {
    this.reserve(4);
    this.view.setUint32(this.length, value, true);
    this.length += 4;
    return this;
  }

  f64(value: number): this {
    this.reserve(8);
    this.view.setFloat64(this.length, value, true);
    this.length += 8;
    return this;
  }

  string(value: string): this {
    const encoded = encoder.encode(value);
    this.u32(encoded.length);
    this.reserve(encoded.length + 3);
    this.bytes.set(encoded, this.length);
    this.length = align(this.length + encoded.length);
    return this;
  }

  u32Array(values: ArrayLike<number>): this {
    this.u32(values.length);
    for (let i = 0; i < values.length; i++) this.u32(values[i]!);
    return this;
  }

  finish(): ArrayBuffer {
    return this.bytes.buffer.slice(0, this.length);
  }

  private reserve(extra: number): void {
    if (this.length + extra <= this.bytes.length) return;
    const grown = new Uint8Array(Math.max(this.bytes.length * 2, this.length + extra));
    grown.set(this.bytes);
    this.bytes = grown;
    this.view = new DataView(grown.buffer);
  }
}

export class Reader {
  private readonly view: DataView;
  private offset: number;

  constructor(private readonly buffer: ArrayBuffer, offset = 0) {
    this.view = new DataView(buffer);
    this.offset = offset;
  }

  u16(): number {
    const value = this.view.getUint16(this.advance(2), true);
    return value;
  }

  u32(): number {
    return this.view.getUint32(this.advance(4), true);
  }

  f64(): number {
    return this.view.getFloat64(this.advance(8), true);
  }

  string(): string {
    const bytes = this.u8Array();
    return decoder.decode(bytes);
  }

  u8Array(): Uint8Array<ArrayBuffer> {
    const count = this.u32();
    const start = this.advance(count);
    this.offset = align(this.offset);
    return new Uint8Array(this.buffer, start, count);
  }

  // The typed arrays are views on the message, not copies: every field of the
  // format is 4-byte aligned precisely so that this is possible.
  u32Array(): Uint32Array {
    const count = this.u32();
    return new Uint32Array(this.buffer, this.advance(count * 4), count);
  }

  f32Array(): Float32Array {
    const count = this.u32();
    return new Float32Array(this.buffer, this.advance(count * 4), count);
  }

  private advance(size: number): number {
    const start = this.offset;
    if (start + size > this.buffer.byteLength) throw new RangeError("truncated message");
    this.offset = start + size;
    return start;
  }
}

function align(offset: number): number {
  return (offset + 3) & ~3;
}
