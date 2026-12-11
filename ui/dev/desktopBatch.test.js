// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import path from "node:path";

import { describe, expect, it } from "vitest";

import { batchArguments, exitCode, reportLines, summaryLine } from "../../packaging/desktop/batch.mjs";

const cwd = path.resolve("/work/parts");
const at = (/** @type {string} */ file) => path.resolve(cwd, file);
const exe = ["/opt/Monge3D/monge3d"];

describe("the command line of a batch run", () => {
  it("is absent without --batch, so that the window opens", () => {
    expect(batchArguments([...exe, "a.mprt"], cwd)).toBeNull();
  });

  it("takes the journal, its parameters, --save, --report and the part files, leaving Chromium's switches", () => {
    expect(batchArguments([...exe, "--ozone-platform=headless", "--batch", "holes.js", "--params", "count=6", "style=Simple", "note=a=b", "a.mprt", "--save", "sub/b.MPRT", "--report", "out.txt", "--no-sandbox"], cwd)).toEqual({
      journal: at("holes.js"),
      params: { count: "6", style: "Simple", note: "a=b" },
      save: true,
      report: at("out.txt"),
      files: [at("a.mprt"), at("sub/b.MPRT")],
    });
    expect(batchArguments([...exe, "--batch", "j.js", "a.mprt"], cwd)).toEqual({ journal: at("j.js"), params: {}, save: false, report: null, files: [at("a.mprt")] });
  });

  it("is refused when malformed", () => {
    const error = (/** @type {string[]} */ args) => /** @type {{ error?: string }} */ (batchArguments([...exe, "--batch", ...args], cwd))?.error;
    expect(error([])).toBe("--batch takes a journal file (.js or .py) first");
    expect(error(["a.mprt"])).toBe("--batch takes a journal file (.js or .py) first");
    expect(error(["j.js"])).toBe("--batch takes at least one part file (.mprt)");
    expect(error(["j.js", "notes.txt", "a.mprt"])).toBe("notes.txt is not a part file (.mprt)");
    expect(error(["j.js", "--params", "a=1", "a=2", "x.mprt"])).toBe("the parameter a is given twice");
    expect(error(["j.js", "--report", "a.mprt"])).toBe("--batch takes at least one part file (.mprt)");
    expect(error(["j.js", "--report"])).toBe("--report takes a file");
    expect(error(["j.js", "x.mprt", "--batch"])).toBe("--batch is given twice");
    expect(error(["j.js", "x=1", "a.mprt"])).toBe("x=1 is not a part file (.mprt)");
  });
});

describe("the report of a batch run", () => {
  it("has a line per part, the journal's prints under it, and a summary", () => {
    expect(reportLines("/w/a.mprt", { ok: true, status: "Journal ran", lines: ["made 4 holes"], saved: true })).toEqual(["ok      /w/a.mprt  saved", "  > made 4 holes"]);
    expect(reportLines("/w/b.mprt", { ok: true, status: "Journal ran" })).toEqual(["ok      /w/b.mprt  Journal ran"]);
    expect(reportLines("/w/c.mprt", { ok: false, status: "Journal failed at line 3: no face", lines: [] })).toEqual(["failed  /w/c.mprt  Journal failed at line 3: no face"]);
    expect(summaryLine([{ ok: true }, { ok: false }, { ok: true }])).toBe("3 parts: 2 ok, 1 failed");
    expect(summaryLine([{ ok: true }])).toBe("1 part: 1 ok, 0 failed");
  });

  it("exits 0 only when every part ran", () => {
    expect(exitCode([{ ok: true }, { ok: true }])).toBe(0);
    expect(exitCode([{ ok: true }, { ok: false }])).toBe(1);
    expect(exitCode([{ ok: true }], false)).toBe(1);
  });
});
