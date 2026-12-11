// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { assemblyImportStatus, encodedSize, importStatus, importTooLarge, MAX_IMPORT_BYTES } from "./importStatus";

describe("the status of a STEP import", () => {
  it("says one body as before", () => {
    expect(importStatus("bracket.step", { bodies: ["1"] })).toBe("bracket.step imported as a body");
  });
  it("counts the bodies, what was left out and what was made solid", () => {
    expect(importStatus("a.step", { bodies: ["1:1", "1:2", "1:3"], leftOpen: 12, madeSolid: 1 })).toBe(
      "a.step imported as 3 bodies; 12 open sheets left out; 1 closed shell made solid",
    );
    expect(importStatus("b.step", { bodies: ["2"], leftOpen: 1 })).toBe("b.step imported as a body; 1 open sheet left out");
    expect(importStatus("e.step", { bodies: ["3"], healed: 1 })).toBe("e.step imported as a body; 1 invalid solid repaired");
    expect(importStatus("f.step", { bodies: ["4:1", "4:2"], healed: 2 })).toBe("f.step imported as 2 bodies; 2 invalid solids repaired");
  });
  it("counts the colours of the file the part could not take", () => {
    expect(importStatus("d.step", { bodies: ["1"] }, undefined, ["a colour of the file was not kept: no body named 1"])).toBe(
      "d.step imported as a body; 1 colour of the file not kept",
    );
  });
  it("counts the PMI of the file kept in the part and those skipped", () => {
    expect(importStatus("p.step", { bodies: ["1"] }, undefined, [], { read: 4, skipped: 1 })).toBe("p.step imported as a body; 4 PMI read; 1 PMI of the file skipped");
    expect(importStatus("q.step", { bodies: ["1"] }, undefined, [], { read: 0, skipped: 0 })).toBe("q.step imported as a body");
    expect(assemblyImportStatus("r.step", { parts: 1, assemblies: 1, empty: 0 }, 1, { read: 0, skipped: 3 })).toBe("r.step opened as an assembly of 1 part placed by 1 component; 3 PMI of the file skipped");
  });
  it("says why a file that names an assembly was imported as bodies of the part", () => {
    expect(importStatus("c.step", { bodies: ["1:1", "1:2"] }, "none of its 2 top-level products holds others")).toBe(
      "c.step imported as 2 bodies; its assembly structure could not be read (none of its 2 top-level products holds others), so each solid is a body of this part",
    );
  });
});

describe("the status of a STEP import that held an assembly", () => {
  it("counts the distinct parts, the components, the subassemblies and what was left out", () => {
    expect(assemblyImportStatus("rig.step", { parts: 714, assemblies: 1, empty: 0 }, 3627)).toBe("rig.step opened as an assembly of 714 parts placed by 3627 components");
    expect(assemblyImportStatus("a.step", { parts: 1, assemblies: 3, empty: 1 }, 1)).toBe("a.step opened as an assembly of 1 part placed by 1 component; 2 subassemblies; 1 product without a solid left out");
    expect(assemblyImportStatus("b.step", { parts: 2, assemblies: 2, empty: 2 }, 4)).toBe("b.step opened as an assembly of 2 parts placed by 4 components; 1 subassembly; 2 products without a solid left out");
  });
});

describe("the size of a STEP file to import", () => {
  it("lets a file of tens of megabytes through and refuses one over the limit, with its size", () => {
    expect(importTooLarge("assembly.step", 43_392_309)).toBeNull();
    expect(importTooLarge("max.step", MAX_IMPORT_BYTES)).toBeNull();
    expect(importTooLarge("huge.step", 300 * 1024 * 1024)).toBe("huge.step could not be imported. The file takes 300 MB to send to the modelling engine; at most 255 MB can be imported.");
  });

  it("counts the text as it is sent, its quotes, backslashes and control characters escaped", () => {
    expect(encodedSize("ab")).toBe(4);
    expect(encodedSize('a"\\b')).toBe(2 + 1 + 2 + 2 + 1);
    expect(encodedSize("\u0001")).toBe(2 + 6);
    expect(encodedSize("é")).toBe(2 + 2);
  });
});
