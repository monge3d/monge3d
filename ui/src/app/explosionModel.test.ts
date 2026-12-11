// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { autoDistance, explodedMatrices, explosionDeleteProblem, explosionNameProblem, nextExplosionName, promotedBodyMoves, shownExplosionId } from "./explosionModel";

describe("nextExplosionName", () => {
  it("counts from the number of explosions and skips the names taken", () => {
    expect(nextExplosionName([])).toBe("Explosion 1");
    expect(nextExplosionName([{ name: "Explosion 2" }])).toBe("Explosion 3");
    expect(nextExplosionName([{ name: "Front" }, { name: "explosion 3" }])).toBe("Explosion 4");
  });
});

describe("explosionNameProblem", () => {
  it("refuses an empty name and one already given, whatever the case", () => {
    expect(explosionNameProblem([], "  ")).toBe("Type a name for the explosion");
    expect(explosionNameProblem([{ name: "Front" }], "front ")).toBe("An explosion is already named front");
    expect(explosionNameProblem([{ name: "Front" }], "Side")).toBe("");
  });
});

describe("explosionDeleteProblem", () => {
  it("keeps the explosion the view shows", () => {
    expect(explosionDeleteProblem(null, null)).toBe("Select the explosion to delete");
    expect(explosionDeleteProblem(2, 2)).toContain("cannot be deleted");
    expect(explosionDeleteProblem(1, 2)).toBe("");
    expect(explosionDeleteProblem(1, null)).toBe("");
  });
});

describe("shownExplosionId", () => {
  it("falls back to no explosion when the one chosen is gone", () => {
    expect(shownExplosionId([{ id: 1 }, { id: 3 }], 3)).toBe(3);
    expect(shownExplosionId([{ id: 1 }], 3)).toBeNull();
    expect(shownExplosionId(undefined, 1)).toBeNull();
    expect(shownExplosionId([{ id: 1 }], undefined)).toBeNull();
  });
});

describe("explodedMatrices", () => {
  it("finds the matrix of an occurrence by its path at any depth", () => {
    const matrices = explodedMatrices({ occurrences: [{ path: [1], matrix: [1] }, { path: [2, 4], matrix: [2] }] });
    expect(matrices.get("1")).toEqual([1]);
    expect(matrices.get("2/4")).toEqual([2]);
    expect(matrices.get("2")).toBeUndefined();
  });
});

describe("autoDistance", () => {
  it("takes a number that is not zero", () => {
    expect(autoDistance("25")).toBe(25);
    expect(autoDistance("-10")).toBe(-10);
    expect(autoDistance("")).toBe("Type a distance");
    expect(autoDistance("abc")).toBe("Type a distance");
    expect(autoDistance("0")).toBe("The distance must not be zero");
  });
});

describe("promotedBodyMoves", () => {
  // The component turned a quarter about Z and placed at (10, 0, 0); the explosion draws it 50 higher and turned back.
  const placed = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1];
  const drawn = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 50, 1];
  const occurrences = [
    { path: [], part: "a", matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
    { path: [2], part: "p", matrix: placed },
  ];
  const promotion = (id: number, extra: object = {}, assembly = "a") => ({ id, type: "waveLink", params: { kind: "body", promote: true, link: { assembly, from: [], to: [2], ref: ["Body 1"] } }, ...extra });
  const features = [
    { id: 1, type: "block", params: {} },
    promotion(4),
    { id: 5, type: "waveLink", params: { kind: "body", link: { assembly: "a", from: [], to: [2], ref: ["Body 1"] } } },
    promotion(6, { suppressed: true }),
    promotion(7, {}, "other"),
  ];
  const at = (m: number[], p: [number, number, number]) => [0, 1, 2].map((k) => m[k]! * p[0] + m[4 + k]! * p[1] + m[8 + k]! * p[2] + m[12 + k]!);
  const bodies = [{ feature: 1 }, { feature: 4 }, { feature: 5 }, { feature: 6 }, { feature: 7 }];

  it("moves a promoted body from where its component is to where it is drawn", () => {
    const moves = promotedBodyMoves(bodies, features, occurrences, new Map([["2", drawn]]));
    expect([...moves.keys()]).toEqual([1]);
    expect(moves.get(1)!.path).toEqual([2]);
    // The point (1, 2, 3) of the part lies at placed(1, 2, 3) = (8, 1, 3) in the assembly and is drawn at drawn(1, 2, 3) = (11, 2, 53).
    expect(at(moves.get(1)!.matrix, [8, 1, 3]).map((v) => Math.round(v * 1e9) / 1e9)).toEqual([11, 2, 53]);
  });

  it("leaves a body where it is when its component is drawn where it is or not drawn", () => {
    expect(promotedBodyMoves(bodies, features, occurrences, new Map()).size).toBe(0);
    expect(promotedBodyMoves(bodies, features, occurrences, new Map([["2", placed]])).size).toBe(0);
  });

  it("keeps a move that is none for a body asked to be kept, so that it can glide home with its component", () => {
    const moves = promotedBodyMoves(bodies, features, occurrences, new Map([["2", placed]]), new Set([1, 2, 3]));
    expect([...moves.keys()]).toEqual([1]);
    expect(at(moves.get(1)!.matrix, [8, 1, 3]).map((v) => Math.round(v * 1e9) / 1e9)).toEqual([8, 1, 3]);
  });

  it("ignores a suppressed promotion and one made for another assembly", () => {
    const moves = promotedBodyMoves(bodies, features, occurrences, new Map([["2", drawn]]));
    expect(moves.has(3)).toBe(false);
    expect(moves.has(4)).toBe(false);
  });
});
