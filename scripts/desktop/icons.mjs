// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Usage: node scripts/desktop/icons.mjs <icon.svg> <folder>
// Writes icon.png (256 px) and icon.ico (16 to 256 px) from the application icon, without a
// rasterizer to install. It reads only what packaging/linux/monge3d.svg uses: one rounded rect
// filled by a two-stop linear gradient, then a group under `translate() scale()` holding open
// polylines (`M`, `H`, `V`, `L`) and lines, stroked with square caps and round joins.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";

const [source, folder] = process.argv.slice(2);
if (!source || !folder) throw new Error("usage: icons.mjs <icon.svg> <folder>");
const text = readFileSync(source, "utf8");

const attr = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const num = (tag, name, fallback = 0) => Number(attr(tag, name) ?? fallback);
const hex = (value) => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));

const box = Number(/viewBox="0 0 (\S+)/.exec(text)[1]);
const stops = [...text.matchAll(/<stop [^>]*>/g)].map((m) => hex(attr(m[0], "stop-color")));
const gradient = /<linearGradient [^>]*>/.exec(text)[0];
const g = [num(gradient, "x1"), num(gradient, "y1"), num(gradient, "x2"), num(gradient, "y2")];
const rect = /<rect [^>]*>/.exec(text)[0];
const tile = { x: num(rect, "x"), y: num(rect, "y"), w: num(rect, "width"), h: num(rect, "height"), r: num(rect, "rx") };

const group = /<g ([^>]*)>([\s\S]*?)<\/g>/.exec(text);
const [tx, ty, scale] = /translate\((\S+) (\S+)\) scale\((\S+)\)/.exec(group[1]).slice(1).map(Number);
const groupWidth = num(`<g ${group[1]}>`, "stroke-width", 1);
const strokes = [...group[2].matchAll(/<(path|line) [^>]*>/g)].map(([tag, kind]) => {
  let points;
  if (kind === "line") points = [[num(tag, "x1"), num(tag, "y1")], [num(tag, "x2"), num(tag, "y2")]];
  else {
    points = [];
    let x = 0;
    let y = 0;
    for (const [, op, args] of attr(tag, "d").matchAll(/([MLHV])([^MLHV]*)/g)) {
      const v = args.trim().split(/[\s,]+/).map(Number);
      if (op === "H") x = v[0];
      else if (op === "V") y = v[0];
      else [x, y] = v;
      points.push([x, y]);
    }
  }
  return {
    points: points.map(([x, y]) => [tx + x * scale, ty + y * scale]),
    half: (num(tag, "stroke-width", groupWidth) * scale) / 2,
    color: hex(attr(tag, "stroke")),
    alpha: num(tag, "stroke-opacity", 1),
  };
});

// Square caps at the two open ends, round discs at the joints in between.
function inStroke({ points, half }, x, y) {
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, ay] = points[i];
    const [bx, by] = points[i + 1];
    const length = Math.hypot(bx - ax, by - ay);
    const ux = (bx - ax) / length;
    const uy = (by - ay) / length;
    const along = (x - ax) * ux + (y - ay) * uy;
    const across = Math.abs(-(x - ax) * uy + (y - ay) * ux);
    const start = i === 0 ? -half : 0;
    const end = i + 2 === points.length ? length + half : length;
    if (across <= half && along >= start && along <= end) return true;
    if (i > 0 && Math.hypot(x - ax, y - ay) <= half) return true;
  }
  return false;
}

function inTile(x, y) {
  const cx = Math.min(Math.max(x, tile.x + tile.r), tile.x + tile.w - tile.r);
  const cy = Math.min(Math.max(y, tile.y + tile.r), tile.y + tile.h - tile.r);
  return x >= tile.x && x <= tile.x + tile.w && y >= tile.y && y <= tile.y + tile.h && Math.hypot(x - cx, y - cy) <= tile.r;
}

function render(size) {
  const samples = size <= 64 ? 8 : 4;
  const out = Buffer.alloc(size * size * 4);
  const dx = g[2] - g[0];
  const dy = g[3] - g[1];
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, gg = 0, b = 0, a = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const x = ((px + (sx + 0.5) / samples) * box) / size;
          const y = ((py + (sy + 0.5) / samples) * box) / size;
          if (!inTile(x, y)) continue;
          const t = Math.min(1, Math.max(0, (((x - tile.x) / tile.w - g[0]) * dx + ((y - tile.y) / tile.h - g[1]) * dy) / (dx * dx + dy * dy)));
          let c = stops[0].map((v, k) => v + (stops[1][k] - v) * t);
          for (const stroke of strokes) {
            if (inStroke(stroke, x, y)) c = c.map((v, k) => v + (stroke.color[k] - v) * stroke.alpha);
          }
          r += c[0]; gg += c[1]; b += c[2]; a += 1;
        }
      }
      const o = (py * size + px) * 4;
      const n = samples * samples;
      if (a) {
        out[o] = Math.round(r / a);
        out[o + 1] = Math.round(gg / a);
        out[o + 2] = Math.round(b / a);
      }
      out[o + 3] = Math.round((a / n) * 255);
    }
  }
  return out;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
};
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

// Below 256 px an icon entry is a 32-bit DIB, which every reader of icons takes; PNG only at 256.
function dib(size, rgba) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4;
      const to = ((size - 1 - y) * size + x) * 4;
      pixels.set([rgba[from + 2], rgba[from + 1], rgba[from], rgba[from + 3]], to);
    }
  }
  const mask = Buffer.alloc((((size + 31) >> 5) << 2) * size);
  return Buffer.concat([header, pixels, mask]);
}

const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = new Map(sizes.map((size) => [size, render(size)]));
const entries = sizes.map((size) => (size === 256 ? png(size, images.get(size)) : dib(size, images.get(size))));
const dir = Buffer.alloc(6 + 16 * sizes.length);
dir.writeUInt16LE(1, 2);
dir.writeUInt16LE(sizes.length, 4);
let offset = dir.length;
sizes.forEach((size, i) => {
  const e = 6 + 16 * i;
  dir[e] = size & 0xff;
  dir[e + 1] = size & 0xff;
  dir.writeUInt16LE(1, e + 4);
  dir.writeUInt16LE(32, e + 6);
  dir.writeUInt32LE(entries[i].length, e + 8);
  dir.writeUInt32LE(offset, e + 12);
  offset += entries[i].length;
});
writeFileSync(path.join(folder, "icon.ico"), Buffer.concat([dir, ...entries]));
writeFileSync(path.join(folder, "icon.png"), png(256, images.get(256)));
