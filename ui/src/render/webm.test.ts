// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { ID, readEbml, readUint, summarizeWebm, WebmWriter } from "./webm";

function movie(frames: number, frameRate: number, keyEvery: number, size = 40): Uint8Array {
  const writer = new WebmWriter({ codec: "V_VP9", width: 320, height: 240, frameRate });
  for (let k = 0; k < frames; k++) writer.addFrame(new Uint8Array(size).fill(k % 251), (k * 1e6) / frameRate, k % keyEvery === 0);
  return writer.finish();
}

describe("WebM writer", () => {
  it("writes an EBML header and one Segment that spans the rest of the file", () => {
    const bytes = movie(10, 10, 5);
    const top = readEbml(bytes);
    expect(top.map((each) => each.id)).toEqual([ID.EBML, ID.Segment]);
    const segment = top[1]!;
    expect(segment.data + segment.size).toBe(bytes.length);
    expect(segment.children!.map((each) => each.id)).toEqual([ID.SeekHead, ID.Info, ID.Tracks, ID.Cluster, ID.Cluster, ID.Cues]);
  });

  it("reads back the track, the duration, every frame and its keyframes", () => {
    const summary = summarizeWebm(movie(10, 10, 5));
    expect(summary).toMatchObject({ docType: "webm", codec: "V_VP9", width: 320, height: 240, frames: 10, keyframes: 2, clusters: 2, cues: 2, cuesValid: true });
    expect(summary.durationMs).toBeCloseTo(1000);
    expect(summary.times).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800, 900]);
  });

  it("points the SeekHead at Info, Tracks and Cues", () => {
    const bytes = movie(24, 24, 12);
    const segment = readEbml(bytes)[1]!;
    const seeks = segment.children![0]!.children!;
    expect(seeks).toHaveLength(3);
    for (const seek of seeks) {
      const id = seek.children!.find((each) => each.id === ID.SeekID)!;
      const target = readUint(bytes, id);
      const position = readUint(bytes, seek.children!.find((each) => each.id === ID.SeekPosition)!);
      expect(readEbml(bytes, segment.data + position)[0]!.id).toBe(target);
    }
  });

  it("opens a new cluster before a block would sit more than 32 seconds after its cluster", () => {
    const summary = summarizeWebm(movie(50, 1, 1000));
    expect(summary.frames).toBe(50);
    expect(summary.keyframes).toBe(1);
    expect(summary.clusters).toBe(2);
    expect(summary.times[49]).toBe(49000);
    expect(summary.cuesValid).toBe(true);
  });

  it("writes sizes past one byte and frames of any length", () => {
    const summary = summarizeWebm(movie(3, 30, 1, 70_000));
    expect(summary.frames).toBe(3);
    expect(summary.durationMs).toBeCloseTo(100);
  });

  it("takes the duration given, the AV1 codec and its private data", () => {
    const writer = new WebmWriter({ codec: "V_AV1", width: 1920, height: 1080, frameRate: 30 });
    writer.codecPrivate = new Uint8Array([0x81, 0x08, 0x0c, 0x00]);
    writer.addFrame(new Uint8Array(8), 0, true);
    const bytes = writer.finish(2_500_000);
    const summary = summarizeWebm(bytes);
    expect(summary).toMatchObject({ codec: "V_AV1", width: 1920, height: 1080, frames: 1 });
    expect(summary.durationMs).toBeCloseTo(2500);
    const entry = readEbml(bytes)[1]!.children!.find((each) => each.id === ID.Tracks)!.children![0]!;
    expect(entry.children!.find((each) => each.id === ID.CodecPrivate)!.size).toBe(4);
  });

  it("refuses a movie that does not start on a keyframe", () => {
    const writer = new WebmWriter({ codec: "V_VP9", width: 16, height: 16, frameRate: 24 });
    expect(() => writer.addFrame(new Uint8Array(4), 0, false)).toThrow();
  });
});
