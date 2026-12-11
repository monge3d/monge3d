// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";

import { sameMatrix } from "./motion";

/** Line segments drawn once per instance, with the matrix and colour of each instance. */
export class InstancedLines extends THREE.InstancedMesh {
  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, count: number) {
    super(geometry, material, count);
    // The renderer picks the primitive from these flags and instancing from `isInstancedMesh`: three.js has no instanced lines of its own.
    Object.assign(this, { isMesh: false, isLine: true, isLineSegments: true, type: "LineSegments" });
  }

  override raycast(): void {}
}

/** One instance of a batch: `key` names it across updates, `value` is what the caller reads back by instance index. */
export interface Slot {
  key: string;
  matrix: readonly number[];
  colour: THREE.Color;
  value?: number;
}

export interface Batch {
  object: THREE.InstancedMesh;
  keys: string[];
  matrices: (readonly number[])[];
  colours: THREE.Color[];
  values: (number | undefined)[];
}

const scratch = new THREE.Matrix4();

/**
 * A batch drawn with looks gives its instances white: an instance in any other colour is highlighted and
 * drawn in that colour over its looks, so that a highlight never moves an occurrence out of its batch.
 */
export function highlightOverLooks(material: THREE.Material): void {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", LOOK_HIGHLIGHT);
  };
  material.customProgramCacheKey = () => `${key()}:highlight`;
}

const LOOK_HIGHLIGHT = `#ifdef USE_COLOR
  if (any(lessThan(vColor.rgb, vec3(0.999)))) diffuseColor.rgb = vColor.rgb;
#endif`;


/**
 * Brings a batch to `slots`. With the same keys in the same order, the batch is kept and only the
 * matrices and colours that changed are written; otherwise `make` gives a new object of the right count.
 */
export function syncBatch(held: Batch | undefined, slots: readonly Slot[], make: (count: number) => THREE.InstancedMesh): { batch: Batch; rebuilt: boolean } {
  if (held && held.keys.length === slots.length && slots.every((slot, i) => slot.key === held.keys[i])) {
    let [moved, painted] = [false, false];
    slots.forEach((slot, i) => {
      if (!sameMatrix(held.matrices[i]!, slot.matrix)) {
        held.object.setMatrixAt(i, scratch.fromArray(slot.matrix));
        held.matrices[i] = slot.matrix;
        moved = true;
      }
      if (!held.colours[i]!.equals(slot.colour)) {
        held.object.setColorAt(i, slot.colour);
        held.colours[i] = slot.colour;
        painted = true;
      }
      held.values[i] = slot.value;
    });
    if (moved) moveInstances(held.object);
    if (painted) held.object.instanceColor!.needsUpdate = true;
    return { batch: held, rebuilt: false };
  }
  const object = make(slots.length);
  object.matrixAutoUpdate = false;
  slots.forEach((slot, i) => {
    object.setMatrixAt(i, scratch.fromArray(slot.matrix));
    object.setColorAt(i, slot.colour);
  });
  return { batch: { object, keys: slots.map((slot) => slot.key), matrices: slots.map((slot) => slot.matrix), colours: slots.map((slot) => slot.colour), values: slots.map((slot) => slot.value) }, rebuilt: true };
}

/** Moves one instance of a batch, as a glide does frame by frame; `moveInstances` then sends the batch. */
export function moveInstance(batch: Batch, index: number, matrix: readonly number[]): void {
  batch.object.setMatrixAt(index, scratch.fromArray(matrix));
  batch.matrices[index] = matrix;
}

/** After instances moved: the matrices are sent again, and rays and culling test the bounds where the instances now are. */
export function moveInstances(object: THREE.InstancedMesh): void {
  object.instanceMatrix.needsUpdate = true;
  object.boundingSphere = null;
  object.boundingBox = null;
}

const frustum = new THREE.Frustum();
const viewProjection = new THREE.Matrix4();

/**
 * The draw calls the renderer makes for what lies under `root` in the view of `camera`: one per object, or per
 * group of an object with an array of materials. Unlike a frame's count, it leaves out what else the scene draws,
 * such as a coordinate system that the zoom brings in or out of the view.
 */
export function drawCallsUnder(root: THREE.Object3D, camera: THREE.Camera): number {
  root.updateMatrixWorld();
  camera.updateMatrixWorld();
  frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  let calls = 0;
  root.traverseVisible((object) => {
    const { material, geometry } = object as THREE.Mesh;
    if (!material || !geometry) return;
    if (object instanceof THREE.InstancedMesh && object.count === 0) return;
    if (object.frustumCulled && !frustum.intersectsObject(object)) return;
    if (Array.isArray(material)) calls += geometry.groups.filter((group) => material[group.materialIndex ?? 0]?.visible).length;
    else if (material.visible) calls++;
  });
  return calls;
}

/** The matrix of what a ray hit, the instance's own matrix included. */
export function hitMatrix(hit: THREE.Intersection): THREE.Matrix4 {
  const matrix = hit.object.matrixWorld.clone();
  if (hit.instanceId !== undefined && hit.object instanceof THREE.InstancedMesh) matrix.multiply(hit.object.getMatrixAt(hit.instanceId, new THREE.Matrix4()));
  return matrix;
}

/** What the caller gave the instance a ray hit, from the batch that drew it. */
export function hitValue(batches: Iterable<Batch>, hit: THREE.Intersection): number | undefined {
  if (hit.instanceId === undefined) return undefined;
  for (const batch of batches) if (batch.object === hit.object) return batch.values[hit.instanceId];
  return undefined;
}

/**
 * A pick base carried by an instance colour, as two 16-bit halves the pick shader reads back as integers
 * (`int(instanceColor.r) + (int(instanceColor.g) << 16)`): a float holds integers exactly only below 2^24,
 * each half far below.
 */
export function pickSlotColour(base: number): THREE.Color {
  return new THREE.Color().setRGB(base & 0xffff, base >>> 16, 0);
}

/** The base `pickSlotColour` carries, read as the pick shader reads it. */
export function pickSlotBase(colour: THREE.Color): number {
  return (Math.trunc(colour.r) + Math.trunc(colour.g) * 0x10000) >>> 0;
}

const borrowed = new WeakMap<THREE.BufferGeometry, string[]>();

/** Marks attributes of `geometry` (or "index") as another geometry's, which `disposeGeometry` leaves to their owner. */
export function borrows(geometry: THREE.BufferGeometry, names: string[]): THREE.BufferGeometry {
  borrowed.set(geometry, names);
  return geometry;
}

/**
 * Disposing a geometry deletes the GPU buffers of every attribute it holds, shared ones included, and an
 * object whose vertex array still points at them may then draw nothing: borrowed attributes are let go first.
 */
export function disposeGeometry(geometry: THREE.BufferGeometry): void {
  for (const name of borrowed.get(geometry) ?? []) {
    if (name === "index") geometry.setIndex(null);
    else geometry.deleteAttribute(name);
  }
  geometry.dispose();
}
