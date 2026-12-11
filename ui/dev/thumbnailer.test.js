// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { base64Of, withThumbnail } from "../src/app/thumbnail";

const script = fileURLToPath(new URL("../../packaging/linux/monge3d-thumbnailer", import.meta.url));
const folder = mkdtempSync(join(tmpdir(), "thumbnailer-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const png = new Uint8Array(33);
png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const written = JSON.stringify({ features: [], format: "monge3d-part", pad: "x".repeat(6_000_000) }, null, 1);

const run = (name, content) => {
  const input = join(folder, `${name}.mprt`);
  const output = join(folder, `${name}.png`);
  writeFileSync(input, content);
  const result = spawnSync("sh", [script, input, output, "128"]);
  return { status: result.status, output };
};

describe("the file manager thumbnailer of Linux", () => {
  it("extracts the picture from the head of a large file", () => {
    const { status, output } = run("with", withThumbnail(written, base64Of(png)));
    expect(status).toBe(0);
    expect(Buffer.from(readFileSync(output)).equals(Buffer.from(png))).toBe(true);
  });

  it("makes nothing and fails for a file without a picture", () => {
    const { status, output } = run("without", written);
    expect(status).toBe(1);
    expect(() => readFileSync(output)).toThrow();
  });
});
