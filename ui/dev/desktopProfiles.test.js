// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { makeProfile, processRuns, removeProfile, sweepProfiles } from "../../packaging/desktop/profiles.mjs";

describe("the throwaway profiles of a batch run and of an MCP server", () => {
  /** @type {string} */
  let root;
  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), "profiles-test-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const owned = (/** @type {string} */ name, /** @type {number} */ pid) => {
    mkdirSync(path.join(root, name, "Cache"), { recursive: true });
    writeFileSync(path.join(root, name, "owner.pid"), String(pid));
  };

  it("name the process that owns them", () => {
    const dir = makeProfile(root, "monge3d-mcp-");
    expect(path.basename(dir)).toMatch(/^monge3d-mcp-/);
    expect(readFileSync(path.join(dir, "owner.pid"), "utf8")).toBe(String(process.pid));
    expect(removeProfile(dir)).toBe(true);
    expect(existsSync(dir)).toBe(false);
  });

  it("are removed by a later run once their owner is gone, and only then", () => {
    owned("monge3d-mcp-gone", 101);
    owned("monge3d-batch-gone", 102);
    owned("monge3d-mcp-alive", 103);
    owned("monge3d-mcp-mine", process.pid);
    owned("other-gone", 101);
    sweepProfiles(root, { runs: (pid) => pid === 103 });
    expect(["monge3d-mcp-gone", "monge3d-batch-gone", "monge3d-mcp-alive", "monge3d-mcp-mine", "other-gone"].filter((name) => existsSync(path.join(root, name)))).toEqual([
      "monge3d-mcp-alive",
      "monge3d-mcp-mine",
      "other-gone",
    ]);
  });

  it("without an owner, are removed after a day", () => {
    const now = Date.now();
    mkdirSync(path.join(root, "monge3d-mcp-old"));
    mkdirSync(path.join(root, "monge3d-mcp-young"));
    const old = (now - 25 * 60 * 60 * 1000) / 1000;
    utimesSync(path.join(root, "monge3d-mcp-old"), old, old);
    sweepProfiles(root, { runs: () => false, now });
    expect(existsSync(path.join(root, "monge3d-mcp-old"))).toBe(false);
    expect(existsSync(path.join(root, "monge3d-mcp-young"))).toBe(true);
  });

  it("never throw", () => {
    expect(() => removeProfile(path.join(root, "missing"))).not.toThrow();
    expect(() => sweepProfiles(path.join(root, "missing"))).not.toThrow();
    expect(processRuns(process.pid)).toBe(true);
  });
});
