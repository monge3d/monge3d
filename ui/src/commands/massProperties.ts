// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Frame, Vec3 } from "../engine/types";

export function inWcs(point: Vec3, wcs: Frame): Vec3 {
  const d: Vec3 = [point[0] - wcs.origin[0], point[1] - wcs.origin[1], point[2] - wcs.origin[2]];
  const dot = (a: Vec3) => a[0] * d[0] + a[1] * d[1] + a[2] * d[2];
  return [dot(wcs.x), dot(wcs.y), dot(wcs.normal)];
}
