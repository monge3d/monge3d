// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** Side of the thumbnail kept in a part file, in pixels. */
export const THUMBNAIL_SIZE = 256;

/**
 * `content`, the text of a part file as the engine writes it, with `png` (base64) as its first
 * member `thumbnail`. It goes first, by splicing the text, so that a reader that sees only the
 * head of a large file (a file manager's thumbnailer) finds it without parsing the rest, and the
 * engine, which never reads the member, is not asked to carry it. A file that has one already, or
 * is not an object, is returned as it is.
 */
export function withThumbnail(content: string, png: string | null): string {
  if (png === null || !/^[A-Za-z0-9+/]+={0,2}$/.test(png)) return content;
  const open = content.indexOf("{");
  if (open < 0 || content.slice(0, open).trim() !== "") return content;
  const next = content.slice(open + 1).trimStart();
  if (next.startsWith("}") || next.startsWith('"thumbnail"')) return content;
  return `{\n "thumbnail": "${png}",${content.slice(open + 1)}`;
}

/** The base64 text of a PNG's bytes. */
export function base64Of(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

/** The width and height a PNG says it has, or null when `base64` is not a PNG. */
export function pngSize(base64: string): { width: number; height: number } | null {
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(base64.slice(0, 48)), (each) => each.charCodeAt(0));
  } catch {
    return null;
  }
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || signature.some((byte, index) => bytes[index] !== byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}
