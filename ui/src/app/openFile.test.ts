// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { exchangeFormat, fillNewPart, nameOfFile, OPEN_ACCEPT, openKind, uniquePartName } from "./openFile";

describe("File > Open dispatch", () => {
  it("sends .step, .stp and .STEP to a new part with an import, any other file to the part reader", () => {
    for (const name of ["a.step", "a.stp", "A.STEP", "b.StP", "my.part.step"]) expect(openKind(name)).toBe("step");
    for (const name of ["a.mprt", "a.json", "a", "step", "a.step.mprt", "a.stl.mprt"]) expect(openKind(name)).toBe("part");
    for (const name of ["a.stl", "B.STL"]) expect(openKind(name)).toBe("stl");
    for (const name of ["a.igs", "B.IGES"]) {
      expect(openKind(name)).toBe("step");
      expect(exchangeFormat(name)).toBe("iges");
    }
    expect(exchangeFormat("a.stp")).toBe("step");
  });

  it("offers the STEP extensions in the file chooser beside the native ones", () => {
    expect(OPEN_ACCEPT.split(",")).toEqual(expect.arrayContaining([".mprt", ".step", ".stp", ".stl"]));
  });

  it("names the part after the file without its extension, made free among the open parts", () => {
    expect(nameOfFile("bracket.STEP")).toBe("bracket");
    expect(uniquePartName("bracket", ["model1"])).toBe("bracket");
    expect(uniquePartName("bracket", ["bracket", "bracket (2)"])).toBe("bracket (3)");
    expect(uniquePartName("  ", [])).toBe("model");
  });
});

describe("a part made to receive a file", () => {
  const run = async (fill: (doc: number) => Promise<string | null>, discard?: (doc: number) => Promise<void>) => {
    const open = [1];
    const filled = await fillNewPart(
      async () => (open.push(2), 2),
      fill,
      discard ?? (async (doc) => void open.splice(open.indexOf(doc), 1)),
    );
    return { ...filled, open };
  };

  it("stays when the import succeeded", async () => {
    expect(await run(async () => null)).toEqual({ filled: true, failure: null, open: [1, 2] });
  });

  it("is removed when the import said why it failed, and the reason is handed back", async () => {
    expect(await run(async () => "no solid")).toEqual({ filled: false, failure: "no solid", open: [1] });
  });

  it("is removed when the import threw, and the error goes on", async () => {
    await expect(run(async () => Promise.reject(new Error("engine gone")))).rejects.toThrow("engine gone");
  });

  it("keeps the import's error when removing the part fails as well", async () => {
    await expect(run(async () => Promise.reject(new Error("engine gone")), async () => Promise.reject(new Error("no window")))).rejects.toThrow("engine gone");
  });

  it("makes nothing when the part could not be created", async () => {
    let called = false;
    const filled = await fillNewPart(
      async () => null,
      async () => ((called = true), null),
      async () => {},
    );
    expect(filled.filled).toBe(false);
    expect(called).toBe(false);
  });
});
