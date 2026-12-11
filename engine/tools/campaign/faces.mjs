// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The faces of a part read on its tessellation, and the synchronous modeling operations the interface
// offers on one of them: what the direct-modeling campaigns pick from.

export const TURN = 2;
export const exactArea = async (engine, doc, name) => {
  try {
    return (await engine.call("measure.area", { doc, entity: { type: "face", name } })).area;
  } catch {
    return null;
  }
};
// A refusal that passes on a message of the geometry library, or names an unexpected error.
export const fromLibrary = (message) => /internal error|unexpected|Standard_|exception|geometry (?:library|kernel) failed|\b[A-Z]\w*_\w+::|hasn't/i.test(message ?? "");

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a) => {
  const n = norm(a);
  return n > 0 ? a.map((x) => x / n) : null;
};
export const round = (x, digits = 4) => (Number.isFinite(x) ? Number(x.toPrecision(digits)) : null);
export const median = (list) => {
  if (list.length === 0) return null;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
export const quantile = (list, q) => {
  if (list.length === 0) return null;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

/**
 * Per face: area, centre, mean normal, a hinge, and the radii read between the two
 * ends of each triangle edge. On a surface of revolution p1 - p2 = r (n1 - n2) across the axis,
 * so r = (p1 - p2).(n1 - n2) / |n1 - n2|^2, positive where the face is convex.
 */
export function faceShapes(mesh) {
  const faces = new Map();
  const p = mesh.positions;
  const n = mesh.normals;
  const at = (v) => [p[3 * v], p[3 * v + 1], p[3 * v + 2]];
  const nat = (v) => [n[3 * v], n[3 * v + 1], n[3 * v + 2]];
  for (let k = 0; k < mesh.faceRanges.length; k += 3) {
    const [id, first, count] = [mesh.faceRanges[k], mesh.faceRanges[k + 1], mesh.faceRanges[k + 2]];
    let area = 0;
    const centre = [0, 0, 0];
    const normal = [0, 0, 0];
    const radii = [];
    let axis = null;
    let axisStrength = 0;
    let n0 = null;
    const vectorArea = [0, 0, 0];
    for (let t = first; t < first + count; t += 3) {
      const v = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]];
      const [a, b, c] = v.map(at);
      const w = cross(sub(b, a), sub(c, a));
      const s = norm(w) / 2;
      area += s;
      const sense = dot(w, nat(v[0])) < 0 ? -0.5 : 0.5;
      for (let i = 0; i < 3; i++) vectorArea[i] += sense * w[i];
      for (let i = 0; i < 3; i++) centre[i] += (s * (a[i] + b[i] + c[i])) / 3;
      const ns = v.map(nat);
      for (let i = 0; i < 3; i++) normal[i] += (s * (ns[0][i] + ns[1][i] + ns[2][i])) / 3;
      n0 ??= ns[0];
      for (const m of ns) {
        const c0 = cross(n0, m);
        if (norm(c0) > axisStrength) [axisStrength, axis] = [norm(c0), c0];
      }
      if (radii.length < 4000) {
        for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) {
          const dn = sub(ns[i], ns[j]);
          const dn2 = dot(dn, dn);
          if (dn2 > 1e-6) radii.push(dot(sub([a, b, c][i], [a, b, c][j]), dn) / dn2);
        }
      }
    }
    faces.set(id, {
      area,
      vectorArea,
      centre: area > 0 ? centre.map((x) => x / area) : centre,
      normal: unit(normal),
      axis: axisStrength > 0.05 ? unit(axis) : null,
      radius: median(radii),
      minorRadius: radii.length ? quantile(radii.map(Math.abs), 0.1) : null,
    });
  }
  hinges(mesh, faces);
  return faces;
}

/**
 * The hinge of each planar face: its longest straight edge, as a user picks an edge of the face for
 * the axis of a turn. An edge is the face's when each point of its polyline is a vertex of the
 * face's triangles, which share the edges' points.
 */
export function hinges(mesh, faces) {
  const p = mesh.positions;
  const e = mesh.edgePositions ?? [];
  const key = (a, i) => `${a[i].toFixed(5)},${a[i + 1].toFixed(5)},${a[i + 2].toFixed(5)}`;
  const owners = new Map();
  for (let k = 0; k < mesh.faceRanges.length; k += 3) {
    const [id, first, count] = [mesh.faceRanges[k], mesh.faceRanges[k + 1], mesh.faceRanges[k + 2]];
    for (let t = first; t < first + count; t++) {
      const at = key(p, 3 * mesh.indices[t]);
      if (!owners.has(at)) owners.set(at, new Set());
      owners.get(at).add(id);
    }
  }
  for (let k = 0; k < mesh.edgeRanges.length; k += 3) {
    const [first, count] = [mesh.edgeRanges[k + 1], mesh.edgeRanges[k + 2]];
    if (count < 2) continue;
    const point = (i) => [e[3 * i], e[3 * i + 1], e[3 * i + 2]];
    const a = point(first);
    const b = point(first + count - 1);
    const length = norm(sub(b, a));
    if (!(length > 0)) continue;
    const direction = unit(sub(b, a));
    let straight = true;
    let shared = null;
    for (let i = first; i < first + count && straight; i++) {
      const off = sub(point(i), a);
      straight = norm(sub(off, direction.map((x) => x * dot(off, direction)))) < 1e-4 * Math.max(1, length);
      const here = owners.get(key(e, 3 * i));
      shared = here ? (shared ? new Set([...shared].filter((f) => here.has(f))) : new Set(here)) : new Set();
    }
    if (!straight) continue;
    for (const id of shared) {
      const face = faces.get(id);
      if (!face?.normal || Math.abs(dot(direction, face.normal)) > 1e-6) continue;
      if (!face.hinge || length > face.hinge.length) face.hinge = { point: a, direction, length };
    }
  }
}

/**
 * A turn of a planar face about its hinge, in the sense that lifts the face out of the body, and the
 * first-order change of volume: the face's area times its centre's distance from the hinge, times
 * the tangent of the angle.
 */
export function turnAbout(shape) {
  const { point, direction } = shape.hinge;
  const off = sub(shape.centre, point);
  const across = sub(off, direction.map((x) => x * dot(off, direction)));
  const lever = norm(across);
  if (lever < 1e-6) return null;
  const axis = dot(cross(direction, across), shape.normal) > 0 ? direction : direction.map((x) => -x);
  return { axis: { type: "vector", point: vec(point), direction: vec(axis) }, expected: shape.area * lever * Math.tan((TURN * Math.PI) / 180) };
}

/** Evenly spread picks of a list, its first one included. */
export function spread(list, count) {
  if (list.length <= count) return [...list];
  const out = [];
  for (let k = 0; k < count; k++) out.push(list[Math.floor((k * list.length) / count)]);
  return out;
}

/** The kind of each sampled face: the surface, and for cylinders whether it is convex (a boss, a round) or concave (a hole, a fillet). */
export function kindOfFace(surface, shape) {
  if (surface === "cylinder") return shape.radius > 0 ? "cylinder boss" : "cylinder hole";
  return surface === "other" ? "other (B-spline...)" : surface;
}

/** The planar face of the body parallel to this one, facing the same way, whose plane is nearest: a target for Replace Face. */
export function parallelTarget(face, candidates, shapes) {
  const own = shapes.get(face);
  let best = null;
  for (const id of candidates) {
    const other = shapes.get(id);
    if (id === face || !other.normal || dot(other.normal, own.normal) < 0.99999) continue;
    const gap = Math.abs(dot(sub(other.centre, own.centre), own.normal));
    if (gap > 1e-3 && (!best || gap < best.gap)) best = { id, gap };
  }
  return best?.id ?? null;
}

export const vec = (v) => v.map((x) => round(x, 12));

/** The operations tried on one face: label, feature type and parameters, and the first-order change of volume. */
export function operationsFor(kind, surface, face, shape, names, body, surfaceOf, shapes, only = null) {
  const name = names[face - 1];
  const ops = [];
  const faces = [name];
  if (surface === "plane") {
    for (const d of [1, -1, 3, -3, 5, -5]) {
      ops.push({ op: `moveFace ${d > 0 ? "+" : ""}${d}`, type: "moveFace", params: { faces, motion: { type: "distance", direction: vec(shape.normal), distance: d } }, expected: shape.area * d });
    }
    const turn = shape.hinge ? turnAbout(shape) : null;
    if (turn) {
      ops.push({ op: `moveFace rotate ${TURN} deg`, type: "moveFace", params: { faces, motion: { type: "angle", axis: turn.axis, angle: TURN } }, expected: turn.expected });
    }
    ops.push({ op: "offsetRegion +1", type: "offsetRegion", params: { faces, distance: 1 }, expected: shape.area });
    ops.push({ op: "offsetRegion -1", type: "offsetRegion", params: { faces, distance: -1 }, expected: -shape.area });
    ops.push({ op: "deleteFace", type: "deleteFace", params: { faces } });
    const ids = Array.from({ length: body.faceCount }, (_, i) => body.firstFace + i).filter((id) => surfaceOf.get(id) === "plane" && shapes.get(id)?.normal);
    const target = parallelTarget(face, ids, shapes);
    if (target) ops.push({ op: "replaceFace parallel", type: "replaceFace", params: { faces, replacement: { type: "face", name: names[target - 1] } } });
    return ops.filter((o) => !only || only.test(o.op));
  }
  const r = Math.abs(surface === "torus" ? shape.minorRadius ?? 0 : shape.radius ?? 0);
  const d = r > 0 ? Math.min(0.5, r / 4) : 0.5;
  ops.push({ op: "offsetRegion +", type: "offsetRegion", params: { faces, distance: round(d, 3) }, expected: shape.area * round(d, 3) });
  ops.push({ op: "offsetRegion -", type: "offsetRegion", params: { faces, distance: -round(d, 3) }, expected: -shape.area * round(d, 3) });
  if (surface === "cylinder" && shape.axis) {
    const across = unit(cross(shape.axis, Math.abs(shape.axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
    ops.push({ op: "moveFace translate 1", type: "moveFace", params: { faces, motion: { type: "deltaXyz", translation: vec(across) } } });
  } else if (shape.normal && surface !== "torus") {
    ops.push({ op: "moveFace translate 1", type: "moveFace", params: { faces, motion: { type: "deltaXyz", translation: vec(shape.normal) } } });
  }
  if ((surface === "cylinder" || surface === "torus") && r > 0) {
    ops.push({ op: "resizeBlend x1.25", type: "resizeBlend", params: { faces, radius: round(r * 1.25, 6) } });
  }
  ops.push({ op: "deleteFace", type: "deleteFace", params: { faces } });
  return ops.filter((o) => !only || only.test(o.op)).map((o) => ({ ...o, kind }));
}
