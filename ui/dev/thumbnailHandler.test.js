// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { base64Of, withThumbnail } from "../src/app/thumbnail";

// The portable half of the Windows thumbnail handler, built for Linux with the probe that reads a file as the handler does.
const sources = fileURLToPath(new URL("../../packaging/windows/thumbnails/", import.meta.url));
const folder = mkdtempSync(join(tmpdir(), "thumbnail-handler-"));
const probe = join(folder, "thumbnail_probe");
afterAll(() => rmSync(folder, { recursive: true, force: true }));

beforeAll(() => {
  const built = spawnSync("g++", ["-std=c++20", "-O1", "-Wall", "-Wextra", "-Werror", "-o", probe, join(sources, "thumbnail_probe.cpp"), join(sources, "thumbnail_head.cpp")], { encoding: "utf8" });
  expect(built.stderr).toBe("");
  expect(built.status).toBe(0);
}, 120_000);

const pngOf = (length) => {
  const png = new Uint8Array(length);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  for (let i = 16; i < length; i++) png[i] = (i * 37) & 0xff;
  return png;
};
const written = JSON.stringify({ features: [], format: "monge3d-part", pad: "x".repeat(6_000_000) }, null, 1);

let count = 0;
const run = (content) => {
  const input = join(folder, `${++count}.mprt`);
  const output = join(folder, `${count}.png`);
  writeFileSync(input, content);
  const result = spawnSync(probe, [input, output]);
  return { status: result.status, bytes: result.status === 0 ? Buffer.from(readFileSync(output)) : null };
};

describe("the file explorer thumbnail handler of Windows", () => {
  it.each([33, 34, 35])("extracts a %i byte picture from the head of a large file, every padding", (length) => {
    const png = pngOf(length);
    const { status, bytes } = run(withThumbnail(written, base64Of(png)));
    expect(status).toBe(0);
    expect(bytes?.equals(Buffer.from(png))).toBe(true);
  });

  it("accepts other white space around the member", () => {
    const png = pngOf(40);
    const { status, bytes } = run(`{\r\n\t"thumbnail" :\r\n "${base64Of(png)}",\r\n "format": "monge3d-part"}`);
    expect(status).toBe(0);
    expect(bytes?.equals(Buffer.from(png))).toBe(true);
  });

  it("finds nothing in a file without a picture, or whose picture is not the first member", () => {
    expect(run(written).status).toBe(1);
    expect(run(`{"format": "monge3d-part", "thumbnail": "${base64Of(pngOf(40))}"}`).status).toBe(1);
    expect(run(` {"thumbnail": "${base64Of(pngOf(40))}"}`).status).toBe(1);
    expect(run("").status).toBe(1);
  });

  it("refuses a picture cut short, malformed or not a PNG", () => {
    const text = base64Of(pngOf(40));
    expect(run(`{"thumbnail": "${text}`).status).toBe(1);
    expect(run(`{"thumbnail": "${text.slice(0, -1)}"}`).status).toBe(1);
    expect(run(`{"thumbnail": "${text.slice(0, 8)}=${text.slice(9)}"}`).status).toBe(1);
    expect(run(`{"thumbnail": "${text.replace(/^.{4}/, "AAAA")}"}`).status).toBe(1);
    expect(run(`{"thumbnail": ""}`).status).toBe(1);
  });

  it("reads no further than the head", () => {
    const png = pngOf(40);
    const late = `{"thumbnail": "${"A".repeat(4 * 1024 * 1024)}${base64Of(png)}"}`;
    expect(run(late).status).toBe(1);
  });
});
