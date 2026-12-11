// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { Matrix4, Vector3 } from "three";
import { alongPath, cameraAt, chainedPath, draggedSpan, driveValues, drivesOf, eased, effectsAt, engineKey, failedRuns, frameCount, frameValues, inParallel, inSequence, playedFrame, MAX_PATH_POINTS, readStudy, studyEnd, studyProblem, trackValue, withKey, type AnimationEffect, type AnimationTrack, type CameraKey, type ColourEffect, type SectionEffect } from "./animationModel";

const slide: AnimationTrack = { expression: "len", from: 10, to: 20, start: 0, duration: 1 };
const turn: AnimationTrack = { constraint: 4, from: 0, to: 90, start: 1, duration: 2 };

describe("animation timeline", () => {
  it("counts the frames of a study, both ends included", () => {
    expect(frameCount({ fps: 10, duration: 1 })).toBe(11);
    expect(frameCount({ fps: 24, duration: 0.01 })).toBe(1);
  });

  it("interpolates a track linearly and holds its ends outside its span", () => {
    expect(trackValue(slide, -1)).toBe(10);
    expect(trackValue(slide, 0.25)).toBe(12.5);
    expect(trackValue(slide, 3)).toBe(20);
    const back = { ...slide, backAndForth: true };
    expect(trackValue(back, 0.5)).toBe(20);
    expect(trackValue(back, 0.25)).toBe(15);
    expect(trackValue(back, 1)).toBe(10);
  });

  it("gives a length from 10 to 20 in eleven frames", () => {
    const values = frameValues({ name: "a", fps: 10, duration: 1, tracks: [slide] });
    expect(values.map((frame) => frame[0])).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map((v) => expect.closeTo(v, 9)));
  });

  it("runs tracks of different drives in parallel, overlapping freely", () => {
    const values = frameValues({ name: "a", fps: 2, duration: 3, tracks: [slide, turn] });
    expect(values).toHaveLength(7);
    expect(values[0]).toEqual([10, 0]);
    expect(values[1]).toEqual([15, 0]);
    expect(values[3]).toEqual([20, 22.5]);
    expect(values[6]).toEqual([20, 90]);
  });

  it("chains tracks of one drive: the one started last holds it", () => {
    const tracks: AnimationTrack[] = [slide, { expression: "len", from: 20, to: 5, start: 2, duration: 1 }];
    expect(drivesOf(tracks)).toHaveLength(1);
    expect(driveValues(tracks, 1.5).get("e::len")).toBe(20);
    expect(driveValues(tracks, 2.5).get("e::len")).toBe(12.5);
    expect(driveValues(tracks, 4).get("e::len")).toBe(5);
  });

  it("arranges tracks in sequence or in parallel", () => {
    expect(inSequence([slide, turn, slide]).map((track) => track.start)).toEqual([0, 1, 3]);
    expect(inParallel([slide, turn]).map((track) => track.start)).toEqual([0, 0]);
  });

  it("refuses a study that cannot be computed", () => {
    expect(studyProblem({ name: "a", fps: 24, duration: 2, tracks: [] })).toBe("Add a track");
    expect(studyProblem({ name: "a", fps: 0, duration: 2, tracks: [slide] })).toMatch(/Frames per second/);
    expect(studyProblem({ name: "a", fps: 24, duration: 2, tracks: [{ ...slide, duration: 0 }] })).toMatch(/Track 1/);
    expect(studyProblem({ name: "a", fps: 24, duration: 2, tracks: [slide] })).toBeNull();
  });

  it("plays frames at their rate, once or in a loop", () => {
    expect(playedFrame(0.5, 10, 11, false)).toEqual({ frame: 5, ended: false });
    expect(playedFrame(2, 10, 11, false)).toEqual({ frame: 10, ended: true });
    expect(playedFrame(1.2, 10, 11, true)).toEqual({ frame: 1, ended: false });
  });

  it("gathers the failed frames into runs", () => {
    const ok = { parts: new Map(), placements: null };
    const bad = { ...ok, error: "x" };
    expect(failedRuns([ok, bad, bad, ok, bad])).toEqual([[1, 2], [4, 4]]);
  });
});

describe("animation easing, camera keys and effects", () => {
  it("eases a track at its ends and keeps its end values", () => {
    expect(eased("easeIn", 0.5)).toBe(0.25);
    expect(eased("easeOut", 0.5)).toBe(0.75);
    expect(eased("easeInOut", 0.25)).toBeCloseTo(0.15625, 12);
    expect(eased(undefined, 0.3)).toBe(0.3);
    const easedSlide: AnimationTrack = { ...slide, easing: "easeIn" };
    expect(trackValue(easedSlide, 0.5)).toBe(12.5);
    expect(trackValue(easedSlide, 1)).toBe(20);
    expect(trackValue({ ...easedSlide, backAndForth: true }, 0.25)).toBe(12.5);
  });

  it("drags a bar along the timeline or by its end, on frames", () => {
    expect(draggedSpan({ start: 1, duration: 2 }, "move", 0.34, 10)).toEqual({ start: 1.3, duration: 2 });
    expect(draggedSpan({ start: 0.2, duration: 2 }, "move", -1, 10)).toEqual({ start: 0, duration: 2 });
    expect(draggedSpan({ start: 1, duration: 2 }, "end", 0.5, 4)).toEqual({ start: 1, duration: 2.5 });
    expect(draggedSpan({ start: 1, duration: 2 }, "end", -5, 4)).toEqual({ start: 1, duration: 0.25 });
  });

  const front: CameraKey = { time: 0, orientation: [0, 0, 0, 1], centre: [0, 0, 0], half: 10 };
  const side: CameraKey = { time: 2, orientation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], centre: [10, 0, 0], half: 40 };

  it("slerps the view between two keys and holds the first and the last outside them", () => {
    expect(cameraAt([], 1)).toBeNull();
    expect(cameraAt([side, front], -1)).toEqual(front);
    expect(cameraAt([front, side], 3)).toEqual(side);
    const half = cameraAt([side, front], 1)!;
    expect(half.centre[0]).toBeCloseTo(5, 12);
    expect(half.half).toBeCloseTo(20, 12);
    // Halfway through a quarter turn about Y is an eighth of a turn.
    expect(half.orientation[1]).toBeCloseTo(Math.sin(Math.PI / 8), 12);
    const slow = cameraAt([front, { ...side, easing: "easeIn" }], 1)!;
    expect(slow.centre[0]).toBeCloseTo(2.5, 12);
  });

  it("puts a key in the place of one at the same time", () => {
    const keys = withKey(withKey([front], side), { ...front, half: 5 });
    expect(keys.map((key) => [key.time, key.half])).toEqual([[0, 5], [2, 40]]);
  });

  it("moves a component along its direction and turns it about its origin, moves adding up", () => {
    const lift: AnimationEffect = { kind: "move", component: 1, direction: [0, 0, 2], distance: 50, spin: 90, start: 0, duration: 1 };
    const slideX: AnimationEffect = { kind: "move", component: 1, direction: [1, 0, 0], distance: 10, spin: 0, start: 1, duration: 1 };
    const origins = new Map([["c:1", [10, 0, 0]]]);
    const at = (time: number, point: [number, number, number]) => {
      const moved = new Vector3(...point).applyMatrix4(new Matrix4().fromArray(effectsAt([slideX, lift], time, origins).moves.get("c:1")!));
      return [moved.x, moved.y, moved.z].map((value) => Math.round(value * 1e9) / 1e9 + 0);
    };
    expect(at(0, [10, 0, 0])).toEqual([10, 0, 0]);
    expect(at(0.5, [10, 0, 0])).toEqual([10, 0, 25]);
    expect(at(1, [11, 0, 0])).toEqual([10, 1, 50]);
    expect(at(2, [11, 0, 0])).toEqual([20, 1, 50]);
  });

  it("fades a component, its translucencies following one another", () => {
    const fade: AnimationEffect = { kind: "translucency", component: 3, from: 0, to: 80, start: 1, duration: 1 };
    const back: AnimationEffect = { kind: "translucency", component: 3, from: 80, to: 20, start: 3, duration: 1 };
    const of = (time: number) => effectsAt([back, fade], time, new Map()).translucency.get("c:3");
    expect(of(0)).toBe(0);
    expect(of(1.5)).toBe(40);
    expect(of(2.5)).toBe(80);
    expect(of(3.5)).toBe(50);
    expect(of(9)).toBe(20);
  });

  it("keeps the frames computed when only the camera or the effects change", () => {
    const study = { name: "a", fps: 10, duration: 1, tracks: [slide] };
    expect(engineKey({ ...study, camera: [front] })).toBe(engineKey(study));
    expect(engineKey({ ...study, tracks: [{ ...slide, easing: "easeOut" }] })).not.toBe(engineKey(study));
    expect(studyEnd({ tracks: [slide], camera: [side] })).toBe(2);
    expect(studyProblem({ ...study, tracks: [], camera: [front] })).toBeNull();
    expect(studyProblem({ ...study, tracks: [], effects: [{ kind: "translucency", component: 1, from: 0, to: 120, start: 0, duration: 1 }] })).toMatch(/Effect 1/);
  });

  it("reads a kept study leniently, leaving out the keys and effects that do not read", () => {
    const read = readStudy({ name: "a", fps: 10, duration: 1, tracks: [{ ...slide, easing: "wobble" }], camera: [front, { time: -1 }], effects: [{ kind: "spin", component: 1 }, { kind: "move", component: 2, direction: [0, 0, 1], distance: 5, spin: 0, start: 0, duration: 1, easing: "easeOut" }] });
    expect(read.tracks[0]).toEqual(slide);
    expect(read.camera).toEqual([front]);
    expect(read.effects).toEqual([{ kind: "move", component: 2, direction: [0, 0, 1], distance: 5, spin: 0, start: 0, duration: 1, easing: "easeOut" }]);
  });
});

describe("animation effects on bodies, colours, paths and sections", () => {
  const round = (values: number[]) => values.map((value) => Math.round(value * 1e9) / 1e9 + 0);
  const carried = (effects: AnimationEffect[], time: number, point: [number, number, number], key = "b:Body 1") => round(new Vector3(...point).applyMatrix4(new Matrix4().fromArray(effectsAt(effects, time, new Map()).moves.get(key)!)).toArray());

  it("keys effects by their target: a body by its name, a component by its id", () => {
    const lift: AnimationEffect = { kind: "move", body: "Body 1", direction: [0, 0, 1], distance: 10, spin: 0, start: 0, duration: 1 };
    const shown = effectsAt([lift, { ...lift, body: undefined, component: 4 }], 1, new Map());
    expect([...shown.moves.keys()].sort()).toEqual(["b:Body 1", "c:4"]);
    expect(carried([lift], 0.5, [1, 2, 3])).toEqual([1, 2, 8]);
  });

  it("mixes colours channel by channel and holds the first before it starts", () => {
    const tint: ColourEffect ={ kind: "colour", component: 2, from: "#ff0000", to: "#0000ff", start: 1, duration: 2 };
    const of = (time: number) => round([...effectsAt([tint], time, new Map()).colour.get("c:2")!]);
    expect(of(0)).toEqual([1, 0, 0]);
    expect(of(2)).toEqual([0.5, 0, 0.5]);
    expect(of(5)).toEqual([0, 0, 1]);
    expect(studyProblem({ name: "a", fps: 10, duration: 1, tracks: [], effects: [{ ...tint, to: "blue" }] })).toMatch(/Effect 1/);
  });

  it("walks a path by its length, the direction blended at its corners", () => {
    const corner: [number, number, number][] = [[0, 0, 0], [10, 0, 0], [10, 30, 0]];
    expect(round(alongPath(corner, 0.5).at.toArray())).toEqual([10, 10, 0]);
    expect(round(alongPath(corner, 1).at.toArray())).toEqual([10, 30, 0]);
    expect(round(alongPath(corner, 0).tangent.toArray())).toEqual([1, 0, 0]);
    expect(round(alongPath(corner, 0.25).tangent.toArray())).toEqual(round([Math.SQRT1_2, Math.SQRT1_2, 0]));
    expect(round(alongPath(corner, 1).tangent.toArray())).toEqual([0, 1, 0]);
  });

  it("carries a target along a path, turning with it when it follows", () => {
    const line: AnimationEffect = { kind: "path", body: "Body 1", points: [[0, 0, 0], [10, 0, 0], [10, 10, 0]], orientation: "fixed", start: 0, duration: 1 };
    expect(carried([line], 1, [1, 1, 0])).toEqual([11, 11, 0]);
    expect(carried([line], 0.5, [0, 0, 0])).toEqual([10, 0, 0]);
    const follow = { ...line, orientation: "follow" } as AnimationEffect;
    // At the end the path runs along Y, a quarter turn from X: a point one ahead of the start ends one further along Y.
    expect(carried([follow], 1, [1, 0, 0])).toEqual([10, 11, 0]);
    expect(carried([follow], 1, [0, 0, 0])).toEqual([10, 10, 0]);
  });

  it("adds a path to a move of the same target in the order they start", () => {
    const lift: AnimationEffect = { kind: "move", body: "Body 1", direction: [0, 0, 1], distance: 5, spin: 0, start: 0, duration: 1 };
    const line: AnimationEffect = { kind: "path", body: "Body 1", points: [[0, 0, 0], [20, 0, 0]], orientation: "fixed", start: 1, duration: 1 };
    expect(carried([line, lift], 2, [0, 0, 0])).toEqual([20, 0, 5]);
  });

  it("moves the cut of a section, sections following one another", () => {
    const cut: SectionEffect ={ kind: "section", direction: [0, 0, 2], from: -10, to: 10, start: 1, duration: 1 };
    const back: AnimationEffect = { ...cut, from: 10, to: 0, start: 3 };
    const of = (time: number) => effectsAt([back, cut], time, new Map()).section;
    expect(of(0)).toEqual({ direction: [0, 0, 1], offset: -10 });
    expect(of(1.5)?.offset).toBe(0);
    expect(of(2.5)?.offset).toBe(10);
    expect(of(3.5)?.offset).toBe(5);
    expect(effectsAt([], 1, new Map()).section).toBeNull();
  });

  it("joins edges end to end into one path and thins a long one", () => {
    expect(chainedPath([[[10, 0, 0], [0, 0, 0]], [[10, 10, 0], [10, 0, 0]], [[10, 10, 0], [0, 10, 0]]])).toEqual([[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]]);
    expect(chainedPath([[[0, 0, 0], [0, 0, 0], [1, 0, 0]]])).toEqual([[0, 0, 0], [1, 0, 0]]);
    const long = chainedPath([Array.from({ length: 10000 }, (_, k): [number, number, number] => [k, 0, 0])]);
    expect(long.length).toBe(MAX_PATH_POINTS);
    expect([long[0], long.at(-1)]).toEqual([[0, 0, 0], [9999, 0, 0]]);
  });

  it("reads body, colour, path and section effects leniently", () => {
    const path = { kind: "path", body: "Body 1", points: [[0, 0, 0], [1, 0, 0]], orientation: "follow", start: 0, duration: 1 };
    const section = { kind: "section", direction: [1, 0, 0], from: 0, to: 5, start: 0, duration: 1 };
    const colour = { kind: "colour", component: 2, from: "#102030", to: "#405060", start: 0, duration: 1 };
    const read = readStudy({ name: "a", fps: 10, duration: 1, tracks: [], effects: [path, section, colour, { ...path, orientation: "spin" }, { ...colour, to: 3 }, { ...path, body: "" }, { ...path, points: [[0, 0, 0]] }] });
    expect(read.effects).toEqual([path, section, colour]);
  });
});
