// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { isConvergenceCheck, readTraceQuality, type RenderQuality } from "./rayTraceScene";
import { WebmWriter, type WebmCodec } from "./webm";

export type MovieCodec = "vp9" | "av1";
export type MovieSize = "window" | "720p" | "1080p" | "4k" | "custom";
export type TurntableAxis = "screen" | "partX" | "partY" | "partZ" | "vector";
export type TurntableDirection = "counterclockwise" | "clockwise";
export type MovieBackground = "current" | "white";

export interface TurntableOptions {
  size: MovieSize;
  width: number;
  height: number;
  frameRate: number;
  seconds: number;
  axis: TurntableAxis;
  /** The direction of the axis `vector`, in part coordinates; null until one is specified. */
  vector: [number, number, number] | null;
  direction: TurntableDirection;
  background: MovieBackground;
  codec: MovieCodec;
  datums: boolean;
  /** Ray traced to as many samples a frame at most; undefined for the current style. */
  samples?: number;
  quality?: RenderQuality;
  /** Custom quality only, as fractions: see `TraceFinish`. */
  noise?: number;
  ratio?: number;
}

export const DEFAULT_TURNTABLE: TurntableOptions = { size: "1080p", width: 1280, height: 720, frameRate: 30, seconds: 8, axis: "screen", vector: null, direction: "counterclockwise", background: "current", codec: "vp9", datums: false };

export const FRAME_RATES = [24, 30, 60] as const;
export const MOVIE_LIMIT = 4096;
export const MOVIE_MIME = "video/webm";

const FIXED: Partial<Record<MovieSize, { width: number; height: number }>> = { "720p": { width: 1280, height: 720 }, "1080p": { width: 1920, height: 1080 }, "4k": { width: 3840, height: 2160 } };

const even = (value: number) => Math.max(2, 2 * Math.round(value / 2));

/** The frame size in pixels: even on both sides, as 4:2:0 video needs, and inside `MOVIE_LIMIT`. */
export function movieSize(window: { width: number; height: number }, options: Pick<TurntableOptions, "size" | "width" | "height">): { width: number; height: number } {
  const wanted = options.size === "window" ? window : options.size === "custom" ? { width: options.width, height: options.height } : FIXED[options.size]!;
  const scale = Math.min(1, MOVIE_LIMIT / Math.max(wanted.width, wanted.height, 1));
  return { width: even(wanted.width * scale), height: even(wanted.height * scale) };
}

export function frameCount(options: Pick<TurntableOptions, "frameRate" | "seconds">): number {
  return Math.max(1, Math.round(options.frameRate * options.seconds));
}

/** The turn of frame `index`, in radians: a whole turn over the movie, the last frame one step short of the first. */
export function turntableAngle(index: number, frames: number, direction: TurntableDirection): number {
  return ((direction === "counterclockwise" ? 1 : -1) * 2 * Math.PI * index) / frames;
}

/** The turntable axis in part coordinates, of unit length; null for the screen's vertical, or for a vector missing or of no length. */
export function turntableAxisVector(axis: TurntableAxis, vector: readonly number[] | null): [number, number, number] | null {
  if (axis === "partX") return [1, 0, 0];
  if (axis === "partY") return [0, 1, 0];
  if (axis === "partZ") return [0, 0, 1];
  if (axis === "screen" || !vector || vector.length !== 3 || !vector.every(Number.isFinite)) return null;
  const length = Math.hypot(...vector);
  return length > 1e-12 ? [vector[0]! / length, vector[1]! / length, vector[2]! / length] : null;
}

export function movieFileName(name: string, fallback: string): string {
  return `${name.trim().replace(/\.webm$/i, "") || fallback}.webm`;
}

export interface MovieTexts {
  seconds: string;
  width: string;
  height: string;
  samples?: string;
  noise?: string;
  ratio?: string;
}

export const DEFAULT_MOVIE_SAMPLES = 16;

/** The samples a frame of the quality chosen, or typed for Custom, when the movie is ray traced, or what is wrong with them. */
export function readMovieSamples<Options extends { samples?: number; quality?: RenderQuality; noise?: number; ratio?: number }>(options: Options, texts: Pick<MovieTexts, "samples" | "noise" | "ratio"> | string = ""): Options | { error: string } {
  return readTraceQuality(options, typeof texts === "string" ? { samples: texts } : texts);
}

/** What a ray traced movie asks of the window for each frame. */
export interface FrameTracer {
  /** Frame `index` in place, its samples from none. */
  start(index: number): void;
  readonly samples: number;
  /** A batch of tiles, none while the GPU is busy with the last: a sample may take several calls. */
  sample(): void;
  /** Frame `index` drawn from its samples and handed on; false stops the movie. */
  finish(index: number): Promise<boolean>;
  /** Read at each count of `isConvergenceCheck` when the frames stop at a noise. */
  converged?(noise: number, ratio: number): boolean;
}

/** Each frame up to `samples`, or sooner once `converged` holds at `noise` and `ratio`. */
export interface FrameFinish {
  samples: number;
  noise?: number;
  ratio?: number;
}

/**
 * Frame after frame, each traced to its finish before the next starts; `progress` is told each
 * sample of each frame and stops the movie when it returns false. The event loop runs between
 * samples. True when every frame was handed on.
 *
 * The stop is a noise, never a time, so that each frame has the finish of the next whatever the
 * speed of the machine: a movie of frames of different noise flickers.
 */
export async function traceFrames(frames: number, finish: number | FrameFinish, tracer: FrameTracer, progress: (index: number, samples: number) => boolean, pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0))): Promise<boolean> {
  const { samples, noise = 0, ratio = 1 } = typeof finish === "number" ? { samples: finish } : finish;
  for (let index = 0; index < frames; index++) {
    tracer.start(index);
    let told = -1;
    while (tracer.samples < samples) {
      tracer.sample();
      const done = Math.min(tracer.samples, samples);
      if (done !== told) {
        if (!progress(index, (told = done))) return false;
        if (noise > 0 && tracer.converged && isConvergenceCheck(done) && tracer.converged(noise, ratio)) break;
      }
      await pause();
    }
    if (!(await tracer.finish(index))) return false;
  }
  return true;
}

/** The options with the custom size typed, or what is wrong with it. */
export function readMovieFrame<Options extends Pick<TurntableOptions, "size" | "width" | "height">>(options: Options, texts: Pick<MovieTexts, "width" | "height">): Options | { error: string } {
  if (options.size !== "custom") return options;
  const [width, height] = [Number(texts.width.trim()), Number(texts.height.trim())];
  const fits = (value: number) => Number.isInteger(value) && value >= 16 && value <= MOVIE_LIMIT;
  if (!fits(width) || !fits(height)) return { error: `Width and height must be whole numbers of pixels from 16 to ${MOVIE_LIMIT}` };
  return { ...options, width, height };
}

/** The options as typed, or what is wrong with them. */
export function readTurntable(options: TurntableOptions, texts: MovieTexts): TurntableOptions | { error: string } {
  if (options.axis === "vector" && !turntableAxisVector("vector", options.vector)) return { error: "Specify a vector" };
  const seconds = Number(texts.seconds.trim());
  if (!(Number.isFinite(seconds) && seconds >= 0.1 && seconds <= 600)) return { error: "Duration must be from 0.1 to 600 seconds" };
  const framed = readMovieFrame(options, texts);
  if ("error" in framed) return framed;
  const sampled = readMovieSamples(framed, texts);
  return "error" in sampled ? sampled : { ...sampled, seconds };
}

/** Animation Movie: a study kept with the document, rendered as it plays. */
export interface AnimationMovieOptions {
  study: string;
  size: MovieSize;
  width: number;
  height: number;
  frameRate: number;
  background: MovieBackground;
  codec: MovieCodec;
  datums: boolean;
  samples?: number;
  quality?: RenderQuality;
  noise?: number;
  ratio?: number;
}

export const DEFAULT_ANIMATION_MOVIE: AnimationMovieOptions = { study: "", size: "window", width: 1280, height: 720, frameRate: 30, background: "current", codec: "vp9", datums: false };

export function videoEncoderAvailable(): boolean {
  return typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined";
}

const WEBM_CODEC: Record<MovieCodec, WebmCodec> = { vp9: "V_VP9", av1: "V_AV1" };

/** The WebCodecs codec string: profile 0, 8 bits, at a level that carries the frame size. */
export function codecString(codec: MovieCodec, width: number, height: number): string {
  const pixels = width * height;
  if (codec === "vp9") return `vp09.00.${pixels > 2_228_224 ? "51" : pixels > 983_040 ? "41" : "31"}.08`;
  return `av01.0.${pixels > 2_228_224 ? "12" : pixels > 983_040 ? "08" : "05"}M.08`;
}

function encoderConfig(codec: MovieCodec, width: number, height: number, frameRate: number): VideoEncoderConfig {
  return { codec: codecString(codec, width, height), width, height, framerate: frameRate, bitrate: Math.round(Math.max(width * height * frameRate * 0.12, 500_000)), latencyMode: "quality" };
}

export async function codecSupported(codec: MovieCodec, width = 1920, height = 1080, frameRate = 30): Promise<boolean> {
  if (!videoEncoderAvailable()) return false;
  try {
    return (await VideoEncoder.isConfigSupported(encoderConfig(codec, width, height, frameRate))).supported === true;
  } catch {
    return false;
  }
}

/** Frames of a canvas encoded by WebCodecs into a WebM file, a keyframe every two seconds. */
export class MovieEncoder {
  private readonly writer: WebmWriter;
  private readonly encoder: VideoEncoder;
  private failure: Error | null = null;
  private count = 0;

  private constructor(codec: MovieCodec, readonly width: number, readonly height: number, readonly frameRate: number) {
    this.writer = new WebmWriter({ codec: WEBM_CODEC[codec], width, height, frameRate });
    this.encoder = new VideoEncoder({
      output: (chunk, metadata) => {
        const description = metadata?.decoderConfig?.description;
        if (description && this.writer.frameCount === 0) this.writer.codecPrivate = ArrayBuffer.isView(description) ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength).slice() : new Uint8Array(description);
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        try {
          this.writer.addFrame(data, chunk.timestamp, chunk.type === "key");
        } catch (error) {
          this.failure = error instanceof Error ? error : new Error(String(error));
        }
      },
      error: (error) => (this.failure = error),
    });
    this.encoder.configure(encoderConfig(codec, width, height, frameRate));
  }

  static async open(codec: MovieCodec, width: number, height: number, frameRate: number): Promise<MovieEncoder> {
    if (!videoEncoderAvailable()) throw new Error("This browser has no video encoder");
    if (!(await codecSupported(codec, width, height, frameRate))) throw new Error(`The ${codec === "vp9" ? "VP9" : "AV1"} encoder does not take ${width} x ${height} at ${frameRate} frames per second`);
    return new MovieEncoder(codec, width, height, frameRate);
  }

  get queued(): number {
    return this.encoder.encodeQueueSize;
  }

  /** One frame at `timestampUs`; waits while the encoder is behind, so a long render keeps memory flat. */
  async add(source: CanvasImageSource, timestampUs: number): Promise<void> {
    this.push(source, timestampUs);
    while (this.encoder.encodeQueueSize > 4 && !this.failure) await new Promise((resolve) => setTimeout(resolve, 5));
  }

  push(source: CanvasImageSource, timestampUs: number): void {
    if (this.failure) throw this.failure;
    const frame = new VideoFrame(source, { timestamp: Math.round(timestampUs), duration: Math.round(1e6 / this.frameRate) });
    try {
      this.encoder.encode(frame, { keyFrame: this.count % Math.max(1, Math.round(2 * this.frameRate)) === 0 });
    } finally {
      frame.close();
    }
    this.count++;
  }

  async finish(durationUs?: number): Promise<Blob> {
    await this.encoder.flush();
    this.encoder.close();
    if (this.failure) throw this.failure;
    return new Blob([this.writer.finish(durationUs) as BlobPart], { type: MOVIE_MIME });
  }

  abort(): void {
    if (this.encoder.state !== "closed") this.encoder.close();
  }
}
