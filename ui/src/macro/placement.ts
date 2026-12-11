// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The placements a journal may give a component, worked out to the rigid frame the engine stores.
import type { PlacementInput, Vec3 } from "../engine/types";

/** A turn of `angle` degrees about `axis`, through the component's origin, right-handed. */
export interface PlacementTurn {
  axis: Vec3 | "X" | "Y" | "Z";
  angle: number;
}

/**
 * Where a component goes, from the origin of the assembly: its frame by axes, by a matrix, by its Z axis
 * (and X, squared onto the plane normal to Z), or by turns applied in order about the assembly's axes.
 */
export type JournalPlacement =
  | PlacementInput
  | { origin?: Vec3; zAxis: Vec3; xAxis?: Vec3 }
  | { origin?: Vec3; rotate: PlacementTurn | PlacementTurn[] };

export const PLACEMENT_FORMS =
  "{ origin: [x, y, z] }, { origin, zAxis: [..], xAxis?: [..] } (xAxis squared onto the plane normal to zAxis; without it, the assembly's X, or Y when zAxis lies along X), { origin, rotate: { axis: [..] | \"X\" | \"Y\" | \"Z\", angle } } (degrees, a list turns in order), { origin, x, y, z } (unit axes at right angles) or { matrix: [16 numbers, column by column] }";

const KEYS = ["origin", "x", "y", "z", "normal", "zAxis", "xAxis", "rotate", "matrix"];
const TOLERANCE = 1e-6;

const refuse = (why: string): never => {
  throw new Error(`a placement: ${why}; a placement is ${PLACEMENT_FORMS}`);
};

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scaled = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);

function vector(value: unknown, what: string): Vec3 {
  if (!Array.isArray(value) || value.length !== 3 || !value.every((each) => typeof each === "number" && Number.isFinite(each))) {
    return refuse(`${what} is three numbers, not ${JSON.stringify(value) ?? "nothing"}`);
  }
  return [value[0], value[1], value[2]];
}

const NAMED_AXES: Record<string, Vec3> = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };

function direction(value: unknown, what: string): Vec3 {
  const named = typeof value === "string" ? NAMED_AXES[value.trim().toUpperCase()] : undefined;
  const given = vector(named ?? value, what);
  const size = length(given);
  if (size < TOLERANCE) refuse(`${what} has no length`);
  return scaled(given, 1 / size);
}

/** The right-handed frame whose Z is `zAxis` and whose X is `xAxis` squared onto the plane normal to it. */
function frameOf(zAxis: Vec3, xAxis: Vec3 | undefined): { x: Vec3; y: Vec3; z: Vec3 } {
  const square = (along: Vec3) => minus(along, scaled(zAxis, dot(along, zAxis)));
  let x = square(xAxis ?? [1, 0, 0]);
  if (length(x) < 1e-3) {
    if (xAxis) refuse("xAxis lies along zAxis: give one square to it, or none");
    x = square([0, 1, 0]);
  }
  x = scaled(x, 1 / length(x));
  return { x, y: cross(zAxis, x), z: zAxis };
}

/** `v` turned by `degrees` about the unit `axis`. */
function turned(v: Vec3, axis: Vec3, degrees: number): Vec3 {
  const angle = (degrees * Math.PI) / 180;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const along = dot(axis, v) * (1 - c);
  const side = cross(axis, v);
  return [v[0] * c + side[0] * s + axis[0] * along, v[1] * c + side[1] * s + axis[1] * along, v[2] * c + side[2] * s + axis[2] * along];
}

function turnsOf(value: unknown): { x: Vec3; y: Vec3; z: Vec3 } {
  const turns = Array.isArray(value) ? value : [value];
  if (turns.length === 0) refuse("rotate is a turn { axis, angle } or a list of them, not an empty list");
  let frame: { x: Vec3; y: Vec3; z: Vec3 } = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
  turns.forEach((turn, at) => {
    const where = turns.length > 1 ? `rotate[${at}]` : "rotate";
    if (typeof turn !== "object" || turn === null || Array.isArray(turn)) return refuse(`${where} is { axis, angle }, not ${JSON.stringify(turn)}`);
    const { axis, angle } = turn as Record<string, unknown>;
    if (typeof angle !== "number" || !Number.isFinite(angle)) return refuse(`${where}.angle is a number of degrees, not ${JSON.stringify(angle) ?? "nothing"}`);
    const unit = direction(axis, `${where}.axis`);
    frame = { x: turned(frame.x, unit, angle), y: turned(frame.y, unit, angle), z: turned(frame.z, unit, angle) };
  });
  return frame;
}

function isRigid({ x, y, z }: { x: Vec3; y: Vec3; z: Vec3 }): boolean {
  const unit = [x, y, z].every((axis) => Math.abs(length(axis) - 1) <= TOLERANCE);
  return unit && Math.abs(dot(x, y)) <= TOLERANCE && length(minus(cross(x, y), z)) <= TOLERANCE;
}

/** `value` as the engine takes a placement: the forms of `JournalPlacement`, refused with what to give when none fits. */
export function placementOf(value: unknown): PlacementInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return refuse(`${JSON.stringify(value) ?? "nothing"} is not an object`);
  const given = value as Record<string, unknown>;
  const unknown = Object.keys(given).filter((key) => !KEYS.includes(key));
  if (unknown.length > 0) refuse(`no key ${unknown.join(", ")}`);
  if (given.matrix !== undefined) {
    if (Object.keys(given).length > 1) refuse("a matrix comes alone");
    return { matrix: given.matrix as number[] };
  }
  const origin = given.origin === undefined ? ([0, 0, 0] as Vec3) : vector(given.origin, "origin");
  const axes = ["x", "y", "z", "normal"].filter((key) => given[key] !== undefined);
  const byAxis = given.zAxis !== undefined || given.xAxis !== undefined;
  if ([axes.length > 0, byAxis, given.rotate !== undefined].filter(Boolean).length > 1) refuse(`give one of x/y/z, zAxis/xAxis and rotate, not ${Object.keys(given).filter((key) => key !== "origin").join(" and ")}`);
  if (given.z !== undefined && given.normal !== undefined) refuse("z and normal are the same axis: give one");
  if (given.rotate !== undefined) return { origin, ...turnsOf(given.rotate) };
  if (byAxis) {
    if (given.zAxis === undefined) refuse("xAxis goes with zAxis");
    return { origin, ...frameOf(direction(given.zAxis, "zAxis"), given.xAxis === undefined ? undefined : direction(given.xAxis, "xAxis")) };
  }
  const zGiven = given.z ?? given.normal;
  if (zGiven !== undefined && given.y === undefined) {
    return { origin, ...frameOf(direction(zGiven, "z"), given.x === undefined ? undefined : direction(given.x, "x")) };
  }
  if (axes.length === 0) return { origin, x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
  const x = given.x === undefined ? ([1, 0, 0] as Vec3) : vector(given.x, "x");
  const y = vector(given.y ?? [0, 1, 0], "y");
  const z = zGiven === undefined ? cross(x, y) : vector(zGiven, "z");
  if (!isRigid({ x, y, z })) refuse("x, y and z must be unit axes at right angles, right-handed (z = x cross y); { origin, zAxis, xAxis } works them out");
  return { origin, x, y, z };
}
