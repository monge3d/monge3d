// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { HDRIS } from "../src/viewport/hdri.ts";

describe("photographed environments", () => {
  it("ships each file named in the list with its SHA-256, and its thumbnail", () => {
    let bytes = 0;
    for (const { file, sha256, thumbnail } of HDRIS) {
      const content = readFileSync(new URL(`../public/hdri/${file}`, import.meta.url));
      bytes += content.length;
      expect(createHash("sha256").update(content).digest("hex"), file).toBe(sha256);
      expect(readFileSync(new URL(`../public/hdri/${thumbnail}`, import.meta.url)).subarray(1, 4).toString()).toBe("PNG");
    }
    expect(bytes).toBeLessThan(20e6);
    expect(new Set(HDRIS.map(({ id }) => id)).size).toBe(HDRIS.length);
  });
});
