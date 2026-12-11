// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { base64Of, pngSize, THUMBNAIL_SIZE, withThumbnail } from "./thumbnail";

/** The first bytes of a PNG: signature, then the IHDR chunk with its size. */
function header(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

describe("the thumbnail of a part file", () => {
  const written = '{\n "features": [],\n "format": "monge3d-part",\n "version": 40\n}';
  const png = base64Of(header(THUMBNAIL_SIZE, THUMBNAIL_SIZE));

  it("is the first member, a PNG of 256 by 256 that decodes", () => {
    const content = withThumbnail(written, png);
    expect(content.startsWith('{\n "thumbnail": "')).toBe(true);
    const file = JSON.parse(content);
    expect(Object.keys(file)[0]).toBe("thumbnail");
    expect(file.features).toEqual([]);
    expect(pngSize(file.thumbnail)).toEqual({ width: 256, height: 256 });
  });

  it("leaves a file without a picture, or already holding one, as it is", () => {
    expect(withThumbnail(written, null)).toBe(written);
    const once = withThumbnail(written, png);
    expect(withThumbnail(once, png)).toBe(once);
    expect(withThumbnail("{}", png)).toBe("{}");
    expect(withThumbnail(written, 'a"b')).toBe(written);
  });

  it("recognises what is not a PNG", () => {
    expect(pngSize("AAAA")).toBeNull();
    expect(pngSize("!!")).toBeNull();
  });
});
