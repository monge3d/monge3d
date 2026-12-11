// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { MaterialRecord } from "../engine/types";
import { editable, freeName, withoutLibrary } from "./materialList";

const peek: MaterialRecord = { name: "PEEK", category: "Plastic", density: 1300, youngsModulus: 3.6e9, poissonRatio: 0.4, thermalExpansion: 4.7e-5, color: [0.82, 0.74, 0.6] };

describe("the materials list", () => {
  it("edits only the part's own local materials", () => {
    expect(editable("local", { ...peek, name: "Beech" })).toBe(true);
    expect(editable("local", { ...peek, library: true })).toBe(false);
    expect(editable("library", peek)).toBe(false);
    expect(editable("local", null)).toBe(false);
  });

  it("copies a loaded library material as a plain record", () => {
    const copy = withoutLibrary({ ...peek, library: true });
    expect(copy).toEqual(peek);
    expect("library" in copy).toBe(false);
  });
});

describe("a system visual material edited", () => {
  it("takes the first free count after its name, whatever the case of the names taken", () => {
    expect(freeName("Matte Plastic White", ["Matte Plastic White", "Cast Iron"])).toBe("Matte Plastic White 1");
    expect(freeName("Cast Iron", ["Cast Iron", "cast iron 1", "Cast Iron 3"])).toBe("Cast Iron 2");
  });
});
