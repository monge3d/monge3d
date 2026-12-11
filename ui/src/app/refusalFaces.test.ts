// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { refusalFaces } from "./refusalFaces";

const names = ["imported:1#1", "imported:1#4", "imported:1#9", "box:2:zmax"];
const words = (id: number, rest: string) => (rest === ":zmax" ? `the top face of Block (${id})` : null);

describe("faces named by a refusal", () => {
  it("calls the face picked the selected face and the other one the highlighted face, returned to be highlighted", () => {
    const raw = "the face imported:1#9 would vanish: moved by 400, the face imported:1#4 passes all of it (it reaches 47 from the face). Move it less, or delete imported:1#9 first";
    const { text, faces } = refusalFaces(raw, names, new Set(["imported:1#4"]), words);
    expect(text).toBe("the highlighted face would vanish: moved by 400, the selected face passes all of it (it reaches 47 from the face). Move it less, or delete the highlighted face first");
    expect(faces).toEqual([3]);
  });

  it("keeps the words that say which face it is, and leaves names that are not faces of the part alone", () => {
    const raw = "the face imported:1#1 runs smoothly into box:2:zmax, which does not move with it; edge(box:2:zmax|box:2:xmin) is lost";
    const { text, faces } = refusalFaces(raw, names, new Set(["imported:1#1"]), words);
    expect(text).toBe("the selected face runs smoothly into the top face of Block (2), which does not move with it; edge(box:2:zmax|box:2:xmin) is lost");
    expect(faces).toEqual([4]);
  });

  it("ends a name before the full stop of the sentence", () => {
    expect(refusalFaces("the blend imported:1#9.", names, new Set(), words)).toEqual({ text: "the highlighted blend.", faces: [3] });
  });
});
