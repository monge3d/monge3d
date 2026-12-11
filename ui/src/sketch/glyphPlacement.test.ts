// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { Vec2 } from "../engine/types";
import { projectView } from "../viewport/rendering";
import { glyphsOf } from "./constraints";
import { GLYPH_LAYOUT, screenPlace, ViewFollower } from "./glyphPlacement";
import { Draft, openSketch } from "./model";

/** A camera turning about the sketch's Y axis and zooming, as a drag or the 3D mouse does, one step at a time. */
class FakeView {
  angle = 0;
  unitsPerPixel = 0.25;
  private readonly listeners = new Set<() => void>();
  onViewChange(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  step(turn: number, zoom = 1) {
    this.angle += turn;
    this.unitsPerPixel *= zoom;
    for (const listener of this.listeners) listener();
  }
  sketchToScreen = ([u, v]: Vec2): Vec2 => {
    const [c, s] = [Math.cos(this.angle), Math.sin(this.angle)];
    return projectView({ x: u * c, y: v, z: -u * s }, this.unitsPerPixel, 800, 600, 400);
  };
}

function loadedSketch(count: number) {
  const draft = new Draft(openSketch(undefined));
  for (let k = 0; draft.data.constraints.length < count; k++) {
    const [x, y] = [(k % 10) * 30, Math.floor(k / 10) * 30];
    const a = draft.line([x, y], [x + 20, y]);
    const b = draft.line([x, y + 10], [x + 20, y + 10]);
    draft.constrain("horizontal", [a.id]);
    draft.constrain("parallel", [a.id, b.id]);
    draft.constrain("coincident", [a.p1!, b.p1!]);
    draft.constrain("equal", [a.id, b.id]);
  }
  return draft.data;
}

describe("constraint symbols following the view", () => {
  it("puts a symbol beside its anchor by the slot it takes, and one on a point on the point", () => {
    const layout = GLYPH_LAYOUT;
    expect(screenPlace([100, 50], 0, layout)).toEqual([100 + layout.dx, 50 + layout.dy]);
    expect(screenPlace([100, 50], 2, layout)).toEqual([100 + layout.dx + 2 * layout.pitch, 50 + layout.dy]);
    expect(screenPlace([100, 50], null, layout)).toEqual([100, 50]);
  });


  it("moves every symbol at each step of a motion that has not ended", () => {
    const view = new FakeView();
    const data = loadedSketch(200);
    const glyphs = glyphsOf(data, true);
    const follower = new ViewFollower<number>();
    glyphs.forEach((glyph, index) => follower.set(index, { at: glyph.at, slot: glyph.onPoint ? null : glyph.slot }));
    const written = new Map<number, Vec2 | null>();
    view.onViewChange(() => follower.place(view.sketchToScreen, (target, at) => written.set(target, at), GLYPH_LAYOUT));
    for (let k = 0; k < 12; k++) {
      view.step(0.05, 0.98);
      glyphs.forEach((glyph, index) => {
        expect(written.get(index)).toEqual(screenPlace(view.sketchToScreen(glyph.at), glyph.onPoint ? null : glyph.slot, GLYPH_LAYOUT));
      });
    }
    follower.set(0, null);
    expect(follower.size).toBe(glyphs.length - 1);
  });

  it("costs a frame of motion far less than working the symbols out again", () => {
    const view = new FakeView();
    const data = loadedSketch(200);
    const glyphs = glyphsOf(data, true);
    const follower = new ViewFollower<{ left: number; top: number }>();
    const targets = glyphs.map(() => ({ left: 0, top: 0 }));
    glyphs.forEach((glyph, index) => follower.set(targets[index]!, { at: glyph.at, slot: glyph.onPoint ? null : glyph.slot }));
    const time = (frame: () => void) => {
      for (let k = 0; k < 20; k++) frame();
      const start = performance.now();
      for (let k = 0; k < 200; k++) frame();
      return (performance.now() - start) / 200;
    };
    const again = time(() => {
      view.step(0.01);
      for (const glyph of glyphsOf(data, true)) {
        const at = screenPlace(view.sketchToScreen(glyph.at), glyph.onPoint ? null : glyph.slot, GLYPH_LAYOUT);
        void at;
      }
    });
    const followed = time(() => {
      view.step(0.01);
      follower.place(view.sketchToScreen, (target, at) => at && ((target.left = at[0]), (target.top = at[1])), GLYPH_LAYOUT);
    });
    console.info(`constraint symbols, ${glyphs.length} for ${data.constraints.length} constraints: ${again.toFixed(3)} ms a frame worked out again, ${followed.toFixed(3)} ms followed`);
    expect(followed).toBeLessThan(again);
  });
});
