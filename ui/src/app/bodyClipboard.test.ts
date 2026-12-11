// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { bodyPasteRefusal, copiedBodiesStatus, copiedBodyNames, featureBodyNames, featureMenuCopies, heldBodies, holdBodies, noteComponentsCopied, pastedBodiesStatus, pastesBodies } from "./bodyClipboard";
import type { Target } from "./store";

describe("the clipboard of bodies", () => {
  it("takes the part's own bodies selected, once each, by name", () => {
    const names = ["1", "2", "3"];
    const selection: Target[] = [{ kind: "body", id: 2 }, { kind: "face", id: 4 }, { kind: "body", id: 3 }, { kind: "body", id: 2 }, { kind: "body", id: 9 }];
    expect(copiedBodyNames(selection, (index) => names[index - 1], () => [])).toEqual(["2", "3"]);
    expect(copiedBodyNames([{ kind: "component", id: 1, path: [1] }], (index) => names[index - 1], () => [])).toEqual([]);
  });

  // A STEP import of twelve bodies, a datum plane, a sketch, and an extrusion united into the first body.
  const bodies = [...Array.from({ length: 12 }, (_, index) => ({ name: `Body ${index + 1}`, feature: 1 })), { name: "Block", feature: 5 }];
  const importedNames = bodies.slice(0, 12).map((body) => body.name);
  const imported = { id: 1, info: { bodies: importedNames } };
  const all = [imported, { id: 2, info: {} }, { id: 3, info: {} }, { id: 4, info: { target: "Body 1" } }];
  const ofFeature = (id: number) => featureBodyNames(all.find((each) => each.id === id)!, bodies);

  it("offers Copy on a feature that makes bodies, taking the body under the cursor or all of them", () => {
    expect(featureBodyNames(imported, bodies)).toEqual(importedNames);
    expect(featureMenuCopies(ofFeature(1), "Body 7")).toEqual(["Body 7"]);
    expect(featureMenuCopies(ofFeature(1))).toEqual(importedNames);
    expect(featureMenuCopies(ofFeature(1), "Block")).toEqual(importedNames);
    expect(featureMenuCopies(ofFeature(4), "Body 1")).toEqual(["Body 1"]);
    expect(featureMenuCopies(ofFeature(2))).toEqual([]);
    expect(featureMenuCopies(ofFeature(3), "Body 1")).toEqual([]);
  });

  it("copies with Ctrl+C the bodies of the features selected, with the bodies picked", () => {
    const nameOf = (index: number) => bodies[index - 1]?.name;
    expect(copiedBodyNames([{ kind: "feature", id: 1 }], nameOf, ofFeature)).toEqual(importedNames);
    expect(copiedBodyNames([{ kind: "body", id: 13 }, { kind: "feature", id: 4 }, { kind: "feature", id: 1 }], nameOf, ofFeature)).toEqual(["Block", ...importedNames]);
    expect(copiedBodyNames([{ kind: "feature", id: 2 }, { kind: "feature", id: 3 }], nameOf, ofFeature)).toEqual([]);
  });

  it("pastes what was copied last, bodies or components", () => {
    expect(heldBodies()).toBeNull();
    expect(pastesBodies(true)).toBe(false);
    holdBodies({ part: "a", bodies: [{ name: "1", content: "" }] }, "bracket");
    expect(heldBodies()?.from).toBe("bracket");
    expect(pastesBodies(true)).toBe(true);
    noteComponentsCopied();
    expect(pastesBodies(true)).toBe(false);
    expect(pastesBodies(false)).toBe(true);
  });

  it("says where the bodies went, and refuses a drawing", () => {
    expect(copiedBodiesStatus(1)).toBe("Body copied: Paste (Ctrl+V) puts a copy into the work part");
    expect(copiedBodiesStatus(2)).toBe("2 bodies copied: Paste (Ctrl+V) puts a copy into the work part");
    expect(pastedBodiesStatus(1, "bracket", "plate")).toBe("Body of bracket pasted into plate");
    expect(pastedBodiesStatus(2, "plate", "plate")).toBe("2 bodies pasted where they stand");
    expect(bodyPasteRefusal(true)).not.toBeNull();
    expect(bodyPasteRefusal(false)).toBeNull();
  });
});
