// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

/** Where each file was downloaded from: this followed by its name, as `api.polyhaven.com/files/<id>` lists the 1k Radiance file. */
export const HDRI_SOURCE = "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/";

/**
 * The photographed environments shipped in `ui/public/hdri`, from Poly Haven under CC0
 * (https://polyhaven.com/license). Each file is pinned by its SHA-256; the thumbnails are the
 * files downscaled and tone mapped.
 */
export const HDRIS = [
  { id: "studio_small_09", name: "Studio Small 09", category: "Studio", file: "studio_small_09_1k.hdr", sha256: "e7cfda5f4e98e623db12b8bfd0184e048488e4855d9c83e2751fb44a32e80c45", thumbnail: "studio_small_09.png" },
  { id: "studio_small_08", name: "Studio Small 08", category: "Studio", file: "studio_small_08_1k.hdr", sha256: "f6a989f89432eb4eee3191364a9c1ceed195c4ec3544173a3c04fd96cb91d0ba", thumbnail: "studio_small_08.png" },
  { id: "photo_studio_loft_hall", name: "Photo Studio Loft Hall", category: "Studio", file: "photo_studio_loft_hall_1k.hdr", sha256: "2243ac7b3418e0f4ade3a39ebf29856e6c581134ce8e557d9e6464ff15459513", thumbnail: "photo_studio_loft_hall.png" },
  { id: "empty_warehouse_01", name: "Empty Warehouse 01", category: "Indoor", file: "empty_warehouse_01_1k.hdr", sha256: "9b3d611cadc32c3a0c7e084ce5611c0650293881c4a041e7fa13748fe0dc6451", thumbnail: "empty_warehouse_01.png" },
  { id: "lebombo", name: "Lebombo", category: "Indoor", file: "lebombo_1k.hdr", sha256: "a02c9615adeba91a753c3e4737c3ce7a719273df822eeaa85d24982bd43c9ecb", thumbnail: "lebombo.png" },
  { id: "kloofendal_overcast_puresky", name: "Kloofendal Overcast", category: "Outdoor", file: "kloofendal_overcast_puresky_1k.hdr", sha256: "5f98aa01d43a49cd899299751a978b3e5559a76300198b5dd2d9c68ecc4ad130", thumbnail: "kloofendal_overcast_puresky.png" },
  { id: "kloofendal_48d_partly_cloudy_puresky", name: "Kloofendal Partly Cloudy", category: "Outdoor", file: "kloofendal_48d_partly_cloudy_puresky_1k.hdr", sha256: "fd94c84997b8a3c353b62c2125a9b44e19509956986a126e472684432a02d798", thumbnail: "kloofendal_48d_partly_cloudy_puresky.png" },
  { id: "venice_sunset", name: "Venice Sunset", category: "Outdoor", file: "venice_sunset_1k.hdr", sha256: "92fe2b29b1957828fb8925a57633540bbba5bf380d9285ed553443e834249352", thumbnail: "venice_sunset.png" },
] as const satisfies readonly { id: string; name: string; category: "Studio" | "Indoor" | "Outdoor"; file: string; sha256: string; thumbnail: string }[];

export type HdriId = (typeof HDRIS)[number]["id"];

export const isHdri = (map: string): map is HdriId => HDRIS.some(({ id }) => id === map);

/** Served beside the page, as the fonts are: the page policy loads nothing from elsewhere. */
export const hdriUrl = (file: string): string => `/hdri/${file}`;

const loads = new Map<HdriId, Promise<THREE.DataTexture>>();
const loaded = new Map<HdriId, THREE.DataTexture>();

/** The image of an environment, loaded once and kept for the session. */
export function loadHdri(id: HdriId): Promise<THREE.DataTexture> {
  let load = loads.get(id);
  if (!load) {
    const file = HDRIS.find((each) => each.id === id)!.file;
    load = new HDRLoader().loadAsync(hdriUrl(file)).then((texture) => {
      texture.wrapS = THREE.RepeatWrapping;
      loaded.set(id, texture);
      return texture;
    });
    // A failed load may be asked again.
    load.catch(() => loads.delete(id));
    loads.set(id, load);
  }
  return load;
}

/** The image when it is loaded, else null. */
export const loadedHdri = (id: HdriId): THREE.DataTexture | null => loaded.get(id) ?? null;
