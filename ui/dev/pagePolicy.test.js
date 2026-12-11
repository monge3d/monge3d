// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { devSecurityPolicy, isolationHeaders, pageSecurityPolicy } from "./pagePolicy.js";

/** @param {string} policy */
const directives = (policy) => new Map(policy.split("; ").map((each) => [each.split(" ")[0], each.split(" ").slice(1)]));

describe("the pages' content security policy", () => {
  it("lets the page play the movies it makes, and reaches nothing remote", () => {
    for (const policy of [pageSecurityPolicy, devSecurityPolicy]) {
      const given = directives(policy);
      expect(given.get("media-src")).toEqual(["'self'", "blob:"]);
      expect(given.get("connect-src")).toEqual(["'self'"]);
      expect(given.get("default-src")).toEqual(["'self'"]);
      expect(policy).not.toMatch(/https?:|\*|'unsafe-eval'/);
    }
  });

  it("isolates the page from other origins, so that it has shared memory", () => {
    expect(isolationHeaders).toEqual({ "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" });
  });

  it("keeps inline scripts to the development server", () => {
    expect(directives(pageSecurityPolicy).get("script-src")).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(directives(devSecurityPolicy).get("script-src")).toEqual(["'self'", "'wasm-unsafe-eval'", "'unsafe-inline'"]);
  });
});
