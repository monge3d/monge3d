// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MovieCodec, MovieSize } from "../render/movie";
import type { DeformationScale } from "./simulationModel";

/** Export Animation of the Results tab: what the movie holds and how it is written. */
export interface ResultsMovieOptions {
  codec: MovieCodec;
  size: MovieSize;
  width: number;
  height: number;
  /** Frames of one cycle: from no deformation to the full scale and back, or a mode from its negative to its positive. */
  frames: number;
  frameRate: number;
  cycles: number;
  scale: DeformationScale;
}

export const FRAMES_LIMITS = [4, 480] as const;
export const CYCLES_LIMITS = [1, 20] as const;

export const DEFAULT_RESULTS_MOVIE: Omit<ResultsMovieOptions, "scale"> = { codec: "vp9", size: "window", width: 1280, height: 720, frames: 48, frameRate: 24, cycles: 1 };

/** The texts of the dialog read into options, or the first field that holds no allowed value. */
export function readResultsMovie(kept: Omit<ResultsMovieOptions, "frames" | "cycles" | "width" | "height" | "scale">, texts: { frames: string; cycles: string; width: string; height: string; scale: string }, scaleType: DeformationScale["type"]): ResultsMovieOptions | { error: string } {
  const whole = (text: string, [low, high]: readonly [number, number]) => {
    const value = Number(text.trim());
    return Number.isInteger(value) && value >= low && value <= high ? value : null;
  };
  const frames = whole(texts.frames, FRAMES_LIMITS);
  if (frames === null) return { error: `Frames per cycle from ${FRAMES_LIMITS[0]} to ${FRAMES_LIMITS[1]}` };
  const cycles = whole(texts.cycles, CYCLES_LIMITS);
  if (cycles === null) return { error: `Cycles from ${CYCLES_LIMITS[0]} to ${CYCLES_LIMITS[1]}` };
  const width = kept.size === "custom" ? whole(texts.width, [16, 4096]) : 0;
  const height = kept.size === "custom" ? whole(texts.height, [16, 4096]) : 0;
  if (width === null || height === null) return { error: "Width and height from 16 to 4096 pixels" };
  const scale = Number(texts.scale.trim());
  if (texts.scale.trim() === "" || !Number.isFinite(scale) || scale < 0) return { error: "A deformation scale of zero or more" };
  return { ...kept, frames, cycles, width, height, scale: { type: scaleType, value: scale } };
}

/**
 * The share of the deformation at frame `index` of a movie of `frames` per cycle: from none to the
 * full scale and back, or for a mode shape a sine from zero through its positive and its negative.
 */
export function moviePhase(index: number, frames: number, modal: boolean): number {
  const t = (index % frames) / frames;
  if (modal) return Math.sin(2 * Math.PI * t);
  return t <= 0.5 ? 2 * t : 2 - 2 * t;
}
