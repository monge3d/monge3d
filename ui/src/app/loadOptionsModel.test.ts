// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { currentLoadOptions, defaultLoadOptions, FACTORY_LOAD_OPTIONS, holdsComponents, keepLoadOptions, leavesPartsUnloaded, LOAD_OPTIONS_DEFAULT_KEY, LOAD_OPTIONS_KEY, loadOptionsFileText, loadParams, parseLoadOptions, readLoadOptionsFile } from "./loadOptionsModel";

const memory = () => {
  const held = new Map<string, string>();
  return { getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => void held.set(key, value) };
};

describe("Assembly Load Options", () => {
  it("starts with the open as it was: automatic lightweight, every component, search folders", () => {
    expect(currentLoadOptions(memory())).toEqual(FACTORY_LOAD_OPTIONS);
    expect(FACTORY_LOAD_OPTIONS).toEqual({ partVersions: "fromSearchFolders", scope: "all", load: "automatic", cancelOnFailure: false });
  });

  it("keeps each member that is valid and takes the fallback for the others", () => {
    expect(parseLoadOptions('{"scope":"structure","load":"loud","cancelOnFailure":"yes"}')).toEqual({ ...FACTORY_LOAD_OPTIONS, scope: "structure" });
    expect(parseLoadOptions("not json")).toEqual(FACTORY_LOAD_OPTIONS);
    expect(parseLoadOptions(null)).toEqual(FACTORY_LOAD_OPTIONS);
  });

  it("applies the options last kept, else the saved default, and restores the default", () => {
    const storage = memory();
    keepLoadOptions(storage, LOAD_OPTIONS_DEFAULT_KEY, { ...FACTORY_LOAD_OPTIONS, load: "exact" });
    expect(currentLoadOptions(storage).load).toBe("exact");
    keepLoadOptions(storage, LOAD_OPTIONS_KEY, { ...FACTORY_LOAD_OPTIONS, load: "lightweight", partVersions: "asSaved" });
    expect(currentLoadOptions(storage)).toEqual({ ...FACTORY_LOAD_OPTIONS, load: "lightweight", partVersions: "asSaved" });
    expect(defaultLoadOptions(storage).load).toBe("exact");
  });

  it("survives a storage that refuses", () => {
    const refusing = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(currentLoadOptions(refusing)).toEqual(FACTORY_LOAD_OPTIONS);
    expect(() => keepLoadOptions(refusing, LOAD_OPTIONS_KEY, FACTORY_LOAD_OPTIONS)).not.toThrow();
  });

  it("gives the engine a scope only for a whole file opened with the structure only", () => {
    const structure = { ...FACTORY_LOAD_OPTIONS, scope: "structure" as const, load: "exact" as const };
    expect(loadParams(FACTORY_LOAD_OPTIONS)).toEqual({ load: "automatic" });
    expect(loadParams({ ...FACTORY_LOAD_OPTIONS, load: "lightweight" })).toEqual({ load: "lightweight" });
    expect(loadParams(structure)).toEqual({ load: "exact", scope: "structure" });
    expect(loadParams(structure, true)).toEqual({ load: "exact" });
  });

  it("keeps the file opened for the parts Structure Only or Partially Load leaves unloaded", () => {
    expect(leavesPartsUnloaded(FACTORY_LOAD_OPTIONS)).toBe(false);
    expect(leavesPartsUnloaded({ ...FACTORY_LOAD_OPTIONS, load: "lightweight" })).toBe(false);
    expect(leavesPartsUnloaded({ ...FACTORY_LOAD_OPTIONS, scope: "structure" })).toBe(true);
    expect(leavesPartsUnloaded({ ...FACTORY_LOAD_OPTIONS, load: "partial" })).toBe(true);
  });

  it("tells the file of an assembly from that of a piece part", () => {
    expect(holdsComponents('{"format":"monge3d-assembly","parts":[]}')).toBe(true);
    expect(holdsComponents('{"id":"a","assembly":{"components":[{"id":1}]}}')).toBe(true);
    expect(holdsComponents('{"id":"a","assembly":{"components":[]}}')).toBe(false);
    expect(holdsComponents('{"id":"a","features":[]}')).toBe(false);
    expect(holdsComponents("broken")).toBe(false);
  });

  it("writes the options to a file and reads them back, refusing a file that is not one", () => {
    const options = { partVersions: "asSaved", scope: "structure", load: "exact", cancelOnFailure: true } as const;
    expect(readLoadOptionsFile(loadOptionsFileText(options), FACTORY_LOAD_OPTIONS)).toEqual(options);
    expect(readLoadOptionsFile(JSON.stringify({ format: "monge3d-load-options", scope: "structure" }), { ...FACTORY_LOAD_OPTIONS, load: "exact" })).toEqual({ ...FACTORY_LOAD_OPTIONS, load: "exact", scope: "structure" });
    expect(readLoadOptionsFile(JSON.stringify(options), FACTORY_LOAD_OPTIONS)).toBeNull();
    expect(readLoadOptionsFile("not json", FACTORY_LOAD_OPTIONS)).toBeNull();
  });
});
