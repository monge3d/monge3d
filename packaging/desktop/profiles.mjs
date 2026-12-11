// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The throwaway profiles of a batch run and of `--mcp`. On Windows the processes of Chromium still
// hold files of the profile when the shell leaves, so that removing it then fails: each profile
// names the process that owns it, and the next run removes those whose owner is gone.
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

export const PROFILE_PREFIXES = ["monge3d-batch-", "monge3d-mcp-"];
const OWNER = "owner.pid";
const UNOWNED_AGE_MS = 24 * 60 * 60 * 1000;

/** A new profile in `root` whose owner is this process. */
export function makeProfile(/** @type {string} */ root, /** @type {string} */ prefix) {
  const dir = mkdtempSync(path.join(root, prefix));
  writeFileSync(path.join(dir, OWNER), String(process.pid));
  return dir;
}

/** Never throws: what is left is removed by a later `sweepProfiles`, the owner's file going last. */
export function removeProfile(/** @type {string} */ dir) {
  try {
    for (const name of readdirSync(dir)) if (name !== OWNER) rmSync(path.join(dir, name), { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

/** Signal 0 tests that a process exists; EPERM means it exists under another user. */
export function processRuns(/** @type {number} */ pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return /** @type {NodeJS.ErrnoException} */ (error).code === "EPERM";
  }
}

/**
 * Removes the profiles of `root` whose owner no longer runs, and those without an owner (made
 * before profiles named one) older than a day. Never throws.
 *
 * @param {string} root
 * @param {{ runs?: (pid: number) => boolean, now?: number }} [options]
 */
export function sweepProfiles(root, { runs = processRuns, now = Date.now() } = {}) {
  /** @type {string[]} */
  let names;
  try {
    names = readdirSync(root);
  } catch {
    return;
  }
  for (const name of names) {
    if (!PROFILE_PREFIXES.some((prefix) => name.startsWith(prefix))) continue;
    const dir = path.join(root, name);
    try {
      if (!statSync(dir).isDirectory()) continue;
      let owner;
      try {
        owner = Number(readFileSync(path.join(dir, OWNER), "utf8").trim());
      } catch {
        if (now - statSync(dir).mtimeMs > UNOWNED_AGE_MS) removeProfile(dir);
        continue;
      }
      if (Number.isInteger(owner) && owner > 0 && owner !== process.pid && !runs(owner)) removeProfile(dir);
    } catch {
      // Removed meanwhile by another run.
    }
  }
}
