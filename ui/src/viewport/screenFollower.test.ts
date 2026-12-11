// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { constraintSymbols, symbolPlace } from "../app/constraintSymbols";
import type { AssemblyConstraint, AssemblyOccurrence, Vec2, Vec3 } from "../engine/types";
import { projectView } from "./rendering";
import { ScreenFollower } from "./screenFollower";

/** A camera turning about Y and zooming, one step at a time, as a held drag or the 3D mouse does. */
class FakeView {
  angle = 0;
  unitsPerPixel = 0.5;
  private readonly listeners = new Set<() => void>();
  onViewChange(listener: () => void) {
    this.listeners.add(listener);
  }
  step(turn: number, zoom = 1) {
    this.angle += turn;
    this.unitsPerPixel *= zoom;
    for (const listener of this.listeners) listener();
  }
  project = ([x, y, z]: Vec3): Vec2 => {
    const [c, s] = [Math.cos(this.angle), Math.sin(this.angle)];
    return projectView({ x: x * c + z * s, y, z: -x * s + z * c }, this.unitsPerPixel, 1200, 800, 1000);
  };
}

/** A part of 24 faces of 200 triangles each, and 51 components of it in a row, joined by 100 constraints between faces. */
function constrainedAssembly() {
  const [faces, triangles] = [24, 200];
  const positions: number[] = [];
  const indices: number[] = [];
  const faceRanges: number[] = [];
  for (let f = 1; f <= faces; f++) {
    faceRanges.push(f, indices.length, triangles * 3);
    for (let t = 0; t < triangles; t++) {
      const base = positions.length / 3;
      positions.push(f, t * 0.1, 0, f + 1, t * 0.1, 0, f, t * 0.1 + 0.1, 5);
      indices.push(base, base + 1, base + 2);
    }
  }
  const mesh = { faceRanges: new Uint32Array(faceRanges), edgeRanges: new Uint32Array(), positions: new Float32Array(positions), indices: new Uint32Array(indices), edgePositions: new Float32Array() };
  const names = { faces: Array.from({ length: faces }, (_, k) => `F${k + 1}`), edges: [], vertices: [] };
  const occurrences = Array.from({ length: 51 }, (_, k) => ({ path: [k + 1], doc: 1, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, k * 40, 0, 0, 1], visible: true }) as unknown as AssemblyOccurrence);
  const constraints = Array.from({ length: 100 }, (_, k) => {
    const first = Math.floor(k / 2) + 1;
    return { id: k + 1, type: k % 2 ? "concentric" : "touchAlign", a: { occurrence: [first], ref: { type: "face", name: `F${(k % faces) + 1}` } }, b: { occurrence: [first + 1], ref: { type: "face", id: ((k * 7) % faces) + 1 } }, suppressed: false, status: "solved", message: "" } as unknown as AssemblyConstraint;
  });
  const symbolsNow = () => constraintSymbols(constraints, occurrences, () => names, () => mesh, new Set());
  return { symbolsNow };
}

describe("assembly constraint symbols following the view", () => {
  it("sets symbols drawn at the same point side by side, centred on it", () => {
    expect(symbolPlace([100, 50], 0, 1)).toEqual([100, 50]);
    expect(symbolPlace([100, 50], 0, 2)).toEqual([93, 50]);
    expect(symbolPlace([100, 50], 1, 2)).toEqual([107, 50]);
    const doubled = constraintSymbols(
      [1, 2].map((id) => ({ id, type: id === 1 ? "touchAlign" : "parallel", a: { occurrence: [1] }, b: { occurrence: [2] }, suppressed: false, status: "solved", message: "" }) as unknown as AssemblyConstraint),
      [1, 2].map((k) => ({ path: [k], doc: 1, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, k, 0, 0, 1], visible: true }) as unknown as AssemblyOccurrence),
      () => undefined,
      () => undefined,
      new Set(),
    );
    expect(doubled.map(({ slot, group }) => [slot, group])).toEqual([[0, 2], [1, 2]]);
  });

  it("writes every symbol and leader where the view puts it at each step of a motion that has not ended", () => {
    const view = new FakeView();
    const symbols = constrainedAssembly().symbolsNow();
    expect(symbols).toHaveLength(100);
    const follower = new ScreenFollower<number>(view.project);
    const written = new Map<number, (Vec2 | null)[]>();
    symbols.forEach((symbol) => follower.follow(symbol.id, [symbol.at, ...symbol.ends], (id, screens) => written.set(id, screens)));
    view.onViewChange(() => follower.place(view.project));
    for (let k = 0; k < 12; k++) {
      view.step(0.04, 0.97);
      for (const symbol of symbols) expect(written.get(symbol.id)).toEqual([symbol.at, ...symbol.ends].map(view.project));
    }
    follower.forget(1);
    expect(follower.size).toBe(99);
  });

  it("costs a frame of motion far less than working the symbols out again", () => {
    const view = new FakeView();
    const { symbolsNow } = constrainedAssembly();
    const symbols = symbolsNow();
    const follower = new ScreenFollower<{ x: number; y: number }>(view.project);
    for (const symbol of symbols) follower.follow({ x: 0, y: 0 }, [symbol.at, ...symbol.ends], (target, [at]) => at && ((target.x = at[0]), (target.y = at[1])));
    const time = (frame: () => void) => {
      for (let k = 0; k < 5; k++) frame();
      const start = performance.now();
      for (let k = 0; k < 40; k++) frame();
      return (performance.now() - start) / 40;
    };
    const again = time(() => {
      view.step(0.01);
      for (const symbol of symbolsNow()) for (const at of [symbol.at, ...symbol.ends]) void view.project(at);
    });
    const followed = time(() => {
      view.step(0.01);
      follower.place(view.project);
    });
    console.info(`assembly constraint symbols, ${symbols.length}: ${again.toFixed(3)} ms a frame worked out again, ${followed.toFixed(3)} ms followed`);
    expect(followed * 5).toBeLessThan(again);
  });
});
