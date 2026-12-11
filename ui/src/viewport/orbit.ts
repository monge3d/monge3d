// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";

import { hitMatrix } from "./instances";

function shown(object: THREE.Object3D): boolean {
  for (let at: THREE.Object3D | null = object; at; at = at.parent) if (!at.visible) return false;
  return true;
}

/**
 * The first point where a sight line meets a shaded face among `objects`, in world coordinates, or
 * null. Only meshes count: edges, points and handles lying in front of a face never take its place.
 * What the section `planes` cut away is passed through; where the line then runs inside a closed
 * solid, it meets the cap, drawn when `capped`, on the plane it enters the kept side by.
 */
export function surfacePivot(objects: readonly THREE.Object3D[], origin: THREE.Vector3, direction: THREE.Vector3, far: number, planes: readonly THREE.Plane[], capped: boolean): THREE.Vector3 | null {
  const meshes = objects.filter((object): object is THREE.Mesh => (object as THREE.Mesh).isMesh === true && shown(object));
  for (const mesh of meshes) mesh.updateWorldMatrix(true, false);
  // Back faces are wanted too: one met first on the kept side says the line is inside a solid.
  const materials = [...new Set(meshes.flatMap((mesh) => [mesh.material].flat()))];
  const sides = materials.map((material) => material.side);
  for (const material of materials) material.side = THREE.DoubleSide;
  let hits: THREE.Intersection[];
  try {
    hits = new THREE.Raycaster(origin, direction, 0, far).intersectObjects(meshes, false);
  } finally {
    materials.forEach((material, k) => (material.side = sides[k]!));
  }
  const kept = (point: THREE.Vector3) => planes.every((plane) => plane.distanceToPoint(point) >= -1e-6);
  const entry = planes.reduce((latest, plane) => {
    const along = plane.normal.dot(direction);
    return along > 0 ? Math.max(latest, -plane.distanceToPoint(origin) / along) : latest;
  }, 0);
  for (const hit of hits) {
    if (!kept(hit.point) || !hit.face) continue;
    const material = [(hit.object as THREE.Mesh).material].flat()[hit.face.materialIndex] ?? [(hit.object as THREE.Mesh).material].flat()[0]!;
    const facing = hit.face.normal.clone().transformDirection(hitMatrix(hit)).dot(direction) < 0;
    if (facing || material.side !== THREE.FrontSide) return hit.point.clone();
    if (planes.length > 0 && capped && entry > 0 && entry <= hit.distance) return origin.clone().addScaledVector(direction, entry);
  }
  return null;
}

/**
 * The view after the model turns by `turn`, given in view space, about `pivot`: the camera turns the
 * other way, and the view centre moves so that the pivot keeps its place on screen.
 */
export function orbitAbout(centre: THREE.Vector3, orientation: THREE.Quaternion, turn: THREE.Quaternion, pivot: THREE.Vector3): { centre: THREE.Vector3; orientation: THREE.Quaternion } {
  const turned = orientation.clone().multiply(turn.clone().invert()).normalize();
  const world = turned.clone().multiply(orientation.clone().invert());
  return { centre: centre.clone().sub(pivot).applyQuaternion(world).add(pivot), orientation: turned };
}
