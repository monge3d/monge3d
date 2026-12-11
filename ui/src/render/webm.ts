// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** EBML element IDs used by the writer and the reader, as written in the file. */
export const ID = {
  EBML: 0x1a45dfa3,
  EBMLVersion: 0x4286,
  EBMLReadVersion: 0x42f7,
  EBMLMaxIDLength: 0x42f2,
  EBMLMaxSizeLength: 0x42f3,
  DocType: 0x4282,
  DocTypeVersion: 0x4287,
  DocTypeReadVersion: 0x4285,
  Segment: 0x18538067,
  SeekHead: 0x114d9b74,
  Seek: 0x4dbb,
  SeekID: 0x53ab,
  SeekPosition: 0x53ac,
  Info: 0x1549a966,
  TimecodeScale: 0x2ad7b1,
  Duration: 0x4489,
  MuxingApp: 0x4d80,
  WritingApp: 0x5741,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackUID: 0x73c5,
  TrackType: 0x83,
  FlagLacing: 0x9c,
  CodecID: 0x86,
  CodecPrivate: 0x63a2,
  DefaultDuration: 0x23e383,
  Video: 0xe0,
  PixelWidth: 0xb0,
  PixelHeight: 0xba,
  Cluster: 0x1f43b675,
  Timecode: 0xe7,
  SimpleBlock: 0xa3,
  Cues: 0x1c53bb6b,
  CuePoint: 0xbb,
  CueTime: 0xb3,
  CueTrackPositions: 0xb7,
  CueTrack: 0xf7,
  CueClusterPosition: 0xf1,
} as const;

const MASTERS = new Set<number>([ID.EBML, ID.Segment, ID.SeekHead, ID.Seek, ID.Info, ID.Tracks, ID.TrackEntry, ID.Video, ID.Cluster, ID.Cues, ID.CuePoint, ID.CueTrackPositions]);

export type WebmCodec = "V_VP9" | "V_AV1";

export interface WebmTrack {
  codec: WebmCodec;
  width: number;
  height: number;
  frameRate: number;
  codecPrivate?: Uint8Array;
}

type Bytes = Uint8Array;

function concat(parts: readonly Bytes[]): Bytes {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function idBytes(id: number): Bytes {
  const width = id > 0xffffff ? 4 : id > 0xffff ? 3 : id > 0xff ? 2 : 1;
  return uintBytes(id, width);
}

function uintBytes(value: number, width?: number): Bytes {
  let n = width ?? 1;
  if (width === undefined) while (n < 8 && value >= 2 ** (8 * n)) n++;
  const out = new Uint8Array(n);
  for (let i = n - 1, rest = value; i >= 0; i--, rest = Math.floor(rest / 256)) out[i] = rest % 256;
  return out;
}

/** An element size as an EBML variable-length integer; all ones is reserved for an unknown size. */
function sizeBytes(size: number): Bytes {
  let width = 1;
  while (width < 8 && size >= 2 ** (7 * width) - 1) width++;
  const out = uintBytes(size, width);
  out[0]! |= 1 << (8 - width);
  return out;
}

function element(id: number, payload: Bytes | readonly Bytes[]): Bytes {
  const body = payload instanceof Uint8Array ? payload : concat(payload);
  return concat([idBytes(id), sizeBytes(body.length), body]);
}

const uint = (id: number, value: number, width?: number) => element(id, uintBytes(value, width));
const text = (id: number, value: string) => element(id, new TextEncoder().encode(value));

function float(id: number, value: number): Bytes {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setFloat64(0, value);
  return element(id, out);
}

interface Frame {
  data: Bytes;
  /** Milliseconds from the start. */
  time: number;
  us: number;
  key: boolean;
}

const MAX_RELATIVE = 32767;

/**
 * A WebM file with one video track, written in memory: EBML header, then a Segment of known size
 * with SeekHead, Info (with Duration), Tracks, one Cluster per keyframe and Cues to each of them.
 * Timestamps are in microseconds, as WebCodecs gives them; the file counts milliseconds.
 */
export class WebmWriter {
  private readonly frames: Frame[] = [];

  constructor(private readonly track: WebmTrack) {}

  set codecPrivate(data: Uint8Array | undefined) {
    this.track.codecPrivate = data;
  }

  addFrame(data: Uint8Array, timestampUs: number, key: boolean): void {
    if (this.frames.length === 0 && !key) throw new Error("A movie starts with a keyframe");
    this.frames.push({ data: data.slice(), time: Math.round(timestampUs / 1000), us: timestampUs, key });
  }

  get frameCount(): number {
    return this.frames.length;
  }

  /** The file; `durationUs` defaults to the last frame plus one frame length. */
  finish(durationUs?: number): Uint8Array {
    const frameMs = 1000 / this.track.frameRate;
    const last = (this.frames.at(-1)?.us ?? 0) / 1000;
    const duration = durationUs !== undefined ? durationUs / 1000 : this.frames.length === 0 ? 0 : last + frameMs;

    const header = element(ID.EBML, [uint(ID.EBMLVersion, 1), uint(ID.EBMLReadVersion, 1), uint(ID.EBMLMaxIDLength, 4), uint(ID.EBMLMaxSizeLength, 8), text(ID.DocType, "webm"), uint(ID.DocTypeVersion, 4), uint(ID.DocTypeReadVersion, 2)]);
    const info = element(ID.Info, [uint(ID.TimecodeScale, 1_000_000), float(ID.Duration, duration), text(ID.MuxingApp, "Monge3D"), text(ID.WritingApp, "Monge3D")]);
    const { codec, width, height, codecPrivate } = this.track;
    const entry = [uint(ID.TrackNumber, 1), uint(ID.TrackUID, 1), uint(ID.TrackType, 1), uint(ID.FlagLacing, 0), text(ID.CodecID, codec)];
    if (codecPrivate && codecPrivate.length > 0) entry.push(element(ID.CodecPrivate, codecPrivate));
    entry.push(uint(ID.DefaultDuration, Math.round(1e9 / this.track.frameRate)), element(ID.Video, [uint(ID.PixelWidth, width), uint(ID.PixelHeight, height)]));
    const tracks = element(ID.Tracks, element(ID.TrackEntry, entry));

    const clusters: { time: number; bytes: Bytes }[] = [];
    let open: { time: number; blocks: Bytes[] } | null = null;
    const close = () => open && clusters.push({ time: open.time, bytes: element(ID.Cluster, [uint(ID.Timecode, open.time), ...open.blocks]) });
    for (const frame of this.frames) {
      if (!open || frame.key || frame.time - open.time > MAX_RELATIVE) {
        close();
        open = { time: frame.time, blocks: [] };
      }
      const head = new Uint8Array(4);
      head[0] = 0x81;
      new DataView(head.buffer).setInt16(1, frame.time - open.time);
      head[3] = frame.key ? 0x80 : 0;
      open.blocks.push(element(ID.SimpleBlock, [head, frame.data]));
    }
    close();

    const seek = (id: number, position: number) => element(ID.Seek, [element(ID.SeekID, idBytes(id)), uint(ID.SeekPosition, position, 8)]);
    const seekHead = (cues: number) => element(ID.SeekHead, [seek(ID.Info, 0), seek(ID.Tracks, 0), seek(ID.Cues, cues)]);
    const start = seekHead(0).length;
    const tracksAt = start + info.length;
    const clustersAt = tracksAt + tracks.length;
    const points: Bytes[] = [];
    let at = clustersAt;
    for (const cluster of clusters) {
      points.push(element(ID.CuePoint, [uint(ID.CueTime, cluster.time), element(ID.CueTrackPositions, [uint(ID.CueTrack, 1), uint(ID.CueClusterPosition, at)])]));
      at += cluster.bytes.length;
    }
    const cues = element(ID.Cues, points);
    const head = element(ID.SeekHead, [seek(ID.Info, start), seek(ID.Tracks, tracksAt), seek(ID.Cues, at)]);
    const segment = element(ID.Segment, [head, info, tracks, ...clusters.map((cluster) => cluster.bytes), cues]);
    return concat([header, segment]);
  }
}

export interface EbmlElement {
  id: number;
  /** Offset of the element's ID in the bytes read. */
  start: number;
  /** Offset of the element's data. */
  data: number;
  size: number;
  children?: EbmlElement[];
}

function readVint(bytes: Uint8Array, at: number, keepMarker: boolean): { value: number; width: number } {
  const first = bytes[at];
  if (first === undefined || first === 0) throw new Error(`Bad EBML number at ${at}`);
  const width = Math.clz32(first) - 23;
  let value = keepMarker ? first : first & (0xff >> width);
  for (let i = 1; i < width; i++) value = value * 256 + bytes[at + i]!;
  return { value, width };
}

/** The elements of an EBML file, the masters of a WebM read into their children. */
export function readEbml(bytes: Uint8Array, from = 0, to = bytes.length): EbmlElement[] {
  const out: EbmlElement[] = [];
  let at = from;
  while (at < to) {
    const id = readVint(bytes, at, true);
    const size = readVint(bytes, at + id.width, false);
    const data = at + id.width + size.width;
    if (data + size.value > to) throw new Error(`Element ${id.value.toString(16)} at ${at} runs past its parent`);
    const read: EbmlElement = { id: id.value, start: at, data, size: size.value };
    if (MASTERS.has(id.value)) read.children = readEbml(bytes, data, data + size.value);
    out.push(read);
    at = data + size.value;
  }
  return out;
}

export function readUint(bytes: Uint8Array, element: EbmlElement): number {
  let value = 0;
  for (let i = 0; i < element.size; i++) value = value * 256 + bytes[element.data + i]!;
  return value;
}

export function readFloat(bytes: Uint8Array, element: EbmlElement): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset + element.data, element.size);
  return element.size === 4 ? view.getFloat32(0) : view.getFloat64(0);
}

export function readText(bytes: Uint8Array, element: EbmlElement): string {
  return new TextDecoder().decode(bytes.subarray(element.data, element.data + element.size));
}

export interface WebmSummary {
  docType: string;
  codec: string;
  width: number;
  height: number;
  durationMs: number;
  frames: number;
  keyframes: number;
  /** Absolute time of each frame, in milliseconds. */
  times: number[];
  clusters: number;
  /** Cue times that point at the start of a cluster with that timecode. */
  cuesValid: boolean;
  cues: number;
}

/** What a WebM file holds, read back from its bytes; throws on a broken structure. */
export function summarizeWebm(bytes: Uint8Array): WebmSummary {
  const top = readEbml(bytes);
  const find = (list: EbmlElement[] | undefined, id: number) => list?.find((each) => each.id === id);
  const all = (list: EbmlElement[] | undefined, id: number) => list?.filter((each) => each.id === id) ?? [];
  const header = find(top, ID.EBML);
  const segment = find(top, ID.Segment);
  if (!header || !segment) throw new Error("No EBML header or Segment");
  const info = find(segment.children, ID.Info);
  const entry = find(find(segment.children, ID.Tracks)?.children, ID.TrackEntry);
  const video = find(entry?.children, ID.Video);
  const scale = readUint(bytes, find(info?.children, ID.TimecodeScale)!) / 1e6;
  const times: number[] = [];
  let keyframes = 0;
  const clusterList = all(segment.children, ID.Cluster);
  const clusterAt = new Map<number, number>();
  for (const cluster of clusterList) {
    const base = readUint(bytes, find(cluster.children, ID.Timecode)!);
    clusterAt.set(cluster.start - segment.data, base);
    for (const block of all(cluster.children, ID.SimpleBlock)) {
      const relative = new DataView(bytes.buffer, bytes.byteOffset + block.data + 1, 2).getInt16(0);
      times.push((base + relative) * scale);
      if (bytes[block.data + 3]! & 0x80) keyframes++;
    }
  }
  const points = all(find(segment.children, ID.Cues)?.children, ID.CuePoint);
  const cuesValid = points.every((point) => {
    const time = readUint(bytes, find(point.children, ID.CueTime)!);
    const position = readUint(bytes, find(find(point.children, ID.CueTrackPositions)?.children, ID.CueClusterPosition)!);
    return clusterAt.get(position) === time;
  });
  return {
    docType: readText(bytes, find(header.children, ID.DocType)!),
    codec: readText(bytes, find(entry?.children, ID.CodecID)!),
    width: readUint(bytes, find(video?.children, ID.PixelWidth)!),
    height: readUint(bytes, find(video?.children, ID.PixelHeight)!),
    durationMs: readFloat(bytes, find(info?.children, ID.Duration)!) * scale,
    frames: times.length,
    keyframes,
    times,
    clusters: clusterList.length,
    cuesValid,
    cues: points.length,
  };
}
