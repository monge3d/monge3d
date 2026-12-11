// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { evaluate, expressionValue, type Quantity } from "../commands/formula";
import { SKETCH_X_AXIS, type Expression, type SketchConstraint, type SketchEntity, type SketchParams, type SketchPlaneRef, type Value } from "../engine/types";

/** x and y in the plane of the sketch, each a number or a formula. */
export type ProfilePoint = [Value, Value];

/**
 * A shape of a profile sketch. A rectangle sits on `center` (the origin by default) or on its
 * lower left `corner`; a slot's `length` is between the centres of its ends, `angle` in degrees
 * from X; `circles` are of one diameter; `points` are where a hole drills. The n-th shape (1 for
 * the first) has the curves 100n + 1, 100n + 2, ... in order: a rectangle's bottom, right, top and
 * left sides; a polygon's side from its k-th point to the next (k from 1) is 100n + k; a slot's
 * bottom line, right arc, top line and left arc; circles in their order. Shapes must not cross.
 */
export type ProfileShape =
  | { type: "rectangle"; width: Value; height: Value; center?: ProfilePoint; corner?: ProfilePoint }
  | { type: "circle"; diameter: Value; center?: ProfilePoint }
  | { type: "slot"; length: Value; width: Value; center?: ProfilePoint; angle?: Value }
  | { type: "polygon"; points: ProfilePoint[] }
  | { type: "circles"; diameter: Value; at: ProfilePoint[] }
  | { type: "points"; at: ProfilePoint[] };

/** A sketch given as shapes, every size and coordinate a number or a formula of the part's expressions. */
export interface ProfileSketch {
  plane: SketchPlaneRef;
  shapes: ProfileShape[];
}

type Kind = "size" | "value" | "point" | "points";
const SHAPES: Record<ProfileShape["type"], Record<string, [Kind, boolean]>> = {
  rectangle: { width: ["size", true], height: ["size", true], center: ["point", false], corner: ["point", false] },
  circle: { diameter: ["size", true], center: ["point", false] },
  slot: { length: ["size", true], width: ["size", true], center: ["point", false], angle: ["value", false] },
  polygon: { points: ["points", true] },
  circles: { diameter: ["size", true], at: ["points", true] },
  points: { at: ["points", true] },
};
const TYPES = Object.keys(SHAPES);
const NEAR = 1e-6;
/** The curves of the n-th shape are numbered from `SPAN * n + 1`, so that a face or an edge of a side can be named before the sketch exists. */
const SPAN = 100;
const MOST = SPAN - 1;
const OVERLAP =
  'the shapes of one profile must not cross or touch: give each one its own part.addProfileSketch, extruded with boolean "unite" onto the first (a shape wholly inside another is a hole in it)';
/** Steps of a full circle when loops are compared; an inscribed polygon stays inside its circle. */
const STEPS = 256;

/** A value as given, and what it comes to now. */
interface Known {
  given: Value;
  at: number;
}
interface Place {
  x: Known;
  y: Known;
}

type Flat = [number, number];
/** A closed loop of a shape at the values its formulas come to now, as a polygon, curves stepped. */
interface Loop {
  what: string;
  at: Flat[];
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const atOrigin = (place: Place) => place.x.given === 0 && place.y.given === 0;
const keysText = (type: ProfileShape["type"]) =>
  Object.entries(SHAPES[type])
    .map(([key, [, needed]]) => `${key}${needed ? "" : "?"}`)
    .join(", ");

/** Half of a value, still a formula when it was one. */
const half = (value: Value): Value => (typeof value === "number" ? value / 2 : /^[A-Za-z_][A-Za-z0-9_]*$/.test(value.trim()) ? `${value.trim()} / 2` : `(${value}) / 2`);

const arcPoints = (cx: number, cy: number, r: number, from: number, sweep: number, steps: number): Flat[] =>
  Array.from({ length: steps + 1 }, (_, at): Flat => {
    const turn = from + (sweep * at) / steps;
    return [cx + r * Math.cos(turn), cy + r * Math.sin(turn)];
  });

/** The side of `c` from the line `a` `b`, 0 within `near`. */
const sideOf = (a: Flat, b: Flat, c: Flat, near: number): number => {
  const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const scale = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return Math.abs(cross) <= near * scale ? 0 : Math.sign(cross);
};
const within = (a: Flat, b: Flat, c: Flat, near: number) =>
  Math.min(a[0], b[0]) - near <= c[0] && c[0] <= Math.max(a[0], b[0]) + near && Math.min(a[1], b[1]) - near <= c[1] && c[1] <= Math.max(a[1], b[1]) + near;

/** Where two segments cross or touch, if they do. */
function meeting(a: Flat, b: Flat, c: Flat, d: Flat, near: number): Flat | null {
  const [d1, d2, d3, d4] = [sideOf(c, d, a, near), sideOf(c, d, b, near), sideOf(a, b, c, near), sideOf(a, b, d, near)];
  if (d1 * d2 < 0 && d3 * d4 < 0) {
    const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / ((b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]));
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  }
  for (const [value, point, from, to] of [[d1, a, c, d], [d2, b, c, d], [d3, c, a, b], [d4, d, a, b]] as const) if (value === 0 && within(from, to, point, near)) return point;
  return null;
}

/** The first two loops whose boundaries cross or touch, and where. */
function crossing(loops: Loop[]): { first: Loop; second: Loop; at: Flat } | null {
  type Box = [number, number, number, number];
  const boxes = loops.map(({ at }) => at.reduce<Box>(([x0, y0, x1, y1], [x, y]) => [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)], [Infinity, Infinity, -Infinity, -Infinity]));
  const extent = boxes.reduce((most, [x0, y0, x1, y1]) => Math.max(most, x1 - x0, y1 - y0, Math.abs(x0), Math.abs(y1)), 1);
  const near = 1e-9 * extent;
  for (let i = 0; i < loops.length; i += 1)
    for (let j = i + 1; j < loops.length; j += 1) {
      const [p, q] = [boxes[i]!, boxes[j]!];
      if (p[0] > q[2] + near || q[0] > p[2] + near || p[1] > q[3] + near || q[1] > p[3] + near) continue;
      const [one, two] = [loops[i]!.at, loops[j]!.at];
      for (let a = 0; a < one.length; a += 1)
        for (let c = 0; c < two.length; c += 1) {
          const at = meeting(one[a]!, one[(a + 1) % one.length]!, two[c]!, two[(c + 1) % two.length]!, near);
          if (at) return { first: loops[i]!, second: loops[j]!, at };
        }
    }
  return null;
}

/**
 * The parameters of `addFeature("sketch", ...)` that draw `profile` and hold it fully: every
 * point's freedom is taken by one constraint or one dimension measured from the sketch origin,
 * the dimensions given as the values were. The expressions only place the curves near their
 * solution, so that the solver keeps the orientation of each shape.
 */
export function profileSketch(profile: unknown, expressions: readonly Expression[]): SketchParams {
  if (!isObject(profile)) throw new Error("the profile is an object: { plane, shapes: [...] }");
  const extra = Object.keys(profile).filter((key) => key !== "plane" && key !== "shapes");
  if (extra.length > 0) throw new Error(`the profile has no key ${extra.join(", ")}; its keys: plane, shapes`);
  if (!isObject(profile.plane)) throw new Error('the profile needs a plane, as { type: "datum", name: "XY" }');
  if (!Array.isArray(profile.shapes) || profile.shapes.length === 0) throw new Error(`shapes is a list of one shape or more, each { type, ... } with type ${TYPES.join(", ")}`);

  const values: Record<string, Quantity> = {};
  for (const each of expressions) values[each.name.toLowerCase()] = expressionValue(each);
  const names = expressions.map((each) => each.name).join(", ") || "none";

  const read = (value: unknown, what: string): Known => {
    if (typeof value === "number" && Number.isFinite(value)) return { given: value, at: value };
    if (typeof value !== "string" || value.trim() === "") throw new Error(`${what} is a number or a formula as a string, not ${JSON.stringify(value) ?? "nothing"}`);
    const found = evaluate(value.toLowerCase(), values);
    if ("error" in found) throw new Error(`${what}: ${JSON.stringify(value)} cannot be evaluated (${found.error}); the part's expressions: ${names}`);
    return { given: value, at: found.value };
  };
  const size = (value: unknown, what: string): Known => {
    const known = read(value, what);
    if (!(known.at > 0)) throw new Error(`${what} is above 0; ${JSON.stringify(value)} comes to ${known.at}`);
    return known;
  };
  const place = (value: unknown, what: string): Place => {
    if (!Array.isArray(value) || value.length !== 2) throw new Error(`${what} is [x, y], not ${JSON.stringify(value) ?? "nothing"}`);
    return { x: read(value[0], `${what}[0]`), y: read(value[1], `${what}[1]`) };
  };
  const places = (value: unknown, what: string, least: number): Place[] => {
    if (!Array.isArray(value) || value.length < least) throw new Error(`${what} is a list of ${least} [x, y] or more`);
    return value.map((each, at) => place(each, `${what}[${at}]`));
  };

  const entities: SketchEntity[] = [];
  const constraints: SketchConstraint[] = [];
  const loops: Loop[] = [];
  let next = SPAN * (profile.shapes.length + 1) + 1;
  /** The id of the next side of the shape being drawn. */
  let own = 0;
  const point = (x: number, y: number, construction = false): number => {
    entities.push({ id: next, type: "point", x, y, ...(construction ? { construction } : {}) });
    return next++;
  };
  const line = (p1: number, p2: number, construction = false): number => {
    const id = construction ? next++ : ++own;
    entities.push({ id, type: "line", p1, p2, ...(construction ? { construction } : {}) });
    return id;
  };
  const curve = (entity: Omit<SketchEntity, "id">): number => {
    entities.push({ id: ++own, ...entity });
    return own;
  };
  const hold = (type: string, refs: number[], value?: Value): void => {
    constraints.push({ id: next++, type, refs, ...(value === undefined ? {} : { value }) });
  };
  const xOf = (p: number, x: Known) => (x.given === 0 ? hold("verticalAlignment", [p, 0]) : hold("hdistance", [p, 0], x.given));
  const yOf = (p: number, y: Known) => (y.given === 0 ? hold("horizontalAlignment", [p, 0]) : hold("vdistance", [p, 0], y.given));
  /** The origin itself, or a new point dimensioned from it. */
  const located = (where: Place, construction = false): number => {
    if (atOrigin(where)) return 0;
    const p = point(where.x.at, where.y.at, construction);
    xOf(p, where.x);
    yOf(p, where.y);
    return p;
  };
  const origin: Place = { x: { given: 0, at: 0 }, y: { given: 0, at: 0 } };

  profile.shapes.forEach((shape: unknown, index: number) => {
    const head = `shapes[${index}]`;
    if (!isObject(shape)) throw new Error(`${head} is an object { type, ... }, type one of ${TYPES.join(", ")}`);
    const type = shape.type as ProfileShape["type"];
    if (!TYPES.includes(type)) throw new Error(`${head}: no shape type ${JSON.stringify(shape.type) ?? "given"}; the types are ${TYPES.join(", ")}`);
    const what = `${head} (${type})`;
    const spec = SHAPES[type];
    const unknown = Object.keys(shape).filter((key) => key !== "type" && !(key in spec));
    if (unknown.length > 0) throw new Error(`${what} has no key ${unknown.join(", ")}; its keys (? optional): ${keysText(type)}`);
    const missing = Object.entries(spec)
      .filter(([key, [, needed]]) => needed && shape[key] === undefined)
      .map(([key]) => key);
    if (missing.length > 0) throw new Error(`${what} needs ${missing.join(", ")}; its keys (? optional): ${keysText(type)}`);
    const key = (name: string) => `${what}.${name}`;
    own = SPAN * (index + 1);
    const many = (value: unknown, name: string) => {
      if (Array.isArray(value) && value.length > MOST) throw new Error(`${key(name)} has ${value.length} points; a shape takes at most ${MOST}, more go in another shape`);
    };

    if (type === "rectangle") {
      if (shape.center !== undefined && shape.corner !== undefined) throw new Error(`${what} takes center or corner, not both`);
      const width = size(shape.width, key("width"));
      const height = size(shape.height, key("height"));
      const corner = shape.corner === undefined ? null : place(shape.corner, key("corner"));
      const center = shape.center === undefined ? origin : place(shape.center, key("center"));
      const x0 = corner ? corner.x.at : center.x.at - width.at / 2;
      const y0 = corner ? corner.y.at : center.y.at - height.at / 2;
      const p1 = corner ? located(corner) : point(x0, y0);
      const p2 = point(x0 + width.at, y0);
      const p3 = point(x0 + width.at, y0 + height.at);
      const p4 = point(x0, y0 + height.at);
      const sides = [line(p1, p2), line(p2, p3), line(p3, p4), line(p4, p1)];
      hold("horizontal", [sides[0]!]);
      hold("vertical", [sides[1]!]);
      hold("horizontal", [sides[2]!]);
      hold("vertical", [sides[3]!]);
      hold("hdistance", [p2, p1], width.given);
      hold("vdistance", [p4, p1], height.given);
      if (!corner) hold("midpoint", [located(center, true), line(p1, p3, true)]);
      loops.push({ what, at: [[x0, y0], [x0 + width.at, y0], [x0 + width.at, y0 + height.at], [x0, y0 + height.at]] });
      return;
    }
    if (type === "circle" || type === "circles") {
      const diameter = size(shape.diameter, key("diameter"));
      if (type === "circles") many(shape.at, "at");
      const centers = type === "circle" ? [shape.center === undefined ? origin : place(shape.center, key("center"))] : places(shape.at, key("at"), 1);
      let first = 0;
      for (const [at, center] of centers.entries()) {
        loops.push({ what: type === "circle" ? what : `${key("at")}[${at}]`, at: arcPoints(center.x.at, center.y.at, diameter.at / 2, 0, 2 * Math.PI, STEPS).slice(1) });
        const circle = curve({ type: "circle", center: located(center), radius: diameter.at / 2 });
        if (first === 0) {
          hold("diameter", [circle], diameter.given);
          first = circle;
        } else hold("equalRadius", [first, circle]);
      }
      return;
    }
    if (type === "slot") {
      const length = size(shape.length, key("length"));
      const width = size(shape.width, key("width"));
      const center = shape.center === undefined ? origin : place(shape.center, key("center"));
      const angle = shape.angle === undefined ? { given: 0, at: 0 } : read(shape.angle, key("angle"));
      const turn = (angle.at * Math.PI) / 180;
      const [dx, dy] = [Math.cos(turn), Math.sin(turn)];
      const r = width.at / 2;
      const along = (sense: number, side: number) => point(center.x.at + (sense * dx * length.at) / 2 - side * dy * r, center.y.at + (sense * dy * length.at) / 2 + side * dx * r);
      const a1 = along(-1, 0);
      const a2 = along(1, 0);
      const p2 = along(-1, -1);
      const p3 = along(1, -1);
      const p4 = along(1, 1);
      const p5 = along(-1, 1);
      const bottom = line(p2, p3);
      const right = curve({ type: "arc", center: a2, p1: p3, p2: p4 });
      const top = line(p4, p5);
      const left = curve({ type: "arc", center: a1, p1: p5, p2 });
      hold("tangent", [bottom, right]);
      hold("tangent", [right, top]);
      hold("tangent", [top, left]);
      hold("tangent", [left, bottom]);
      const axis = line(a1, a2, true);
      hold("midpoint", [located(center, true), axis]);
      if (typeof angle.given === "number") {
        // The angle between two lines is read by its cosine: -30 and 330 are held as 30, the side kept by where the points start.
        const turned = ((angle.given % 360) + 360) % 360;
        const folded = turned > 180 ? 360 - turned : turned;
        if (folded === 0 || folded === 180) hold("horizontal", [axis]);
        else if (folded === 90) hold("vertical", [axis]);
        else hold("angle", [axis, SKETCH_X_AXIS], folded);
      } else hold("angle", [axis, SKETCH_X_AXIS], angle.given);
      hold("length", [axis], length.given);
      hold("radius", [right], half(width.given));
      hold("equalRadius", [right, left]);
      const [cx, cy] = [center.x.at, center.y.at];
      const ends = (sense: number): [number, number] => [cx + (sense * dx * length.at) / 2, cy + (sense * dy * length.at) / 2];
      loops.push({ what, at: [...arcPoints(...ends(1), r, turn - Math.PI / 2, Math.PI, STEPS / 2), ...arcPoints(...ends(-1), r, turn + Math.PI / 2, Math.PI, STEPS / 2)] });
      return;
    }
    if (type === "points") {
      many(shape.at, "at");
      for (const where of places(shape.at, key("at"), 1)) {
        const p = point(where.x.at, where.y.at);
        if (atOrigin(where)) hold("coincident", [p, 0]);
        else {
          xOf(p, where.x);
          yOf(p, where.y);
        }
      }
      return;
    }
    many(shape.points, "points");
    const corners = places(shape.points, key("points"), 3);
    loops.push({ what, at: corners.map(({ x, y }): Flat => [x.at, y.at]) });
    let area = 0;
    corners.forEach((each, at) => {
      const after = corners[(at + 1) % corners.length]!;
      if (Math.abs(after.x.at - each.x.at) < NEAR && Math.abs(after.y.at - each.y.at) < NEAR) throw new Error(`${key("points")}[${at}] and the point after it are the same point`);
      area += each.x.at * after.y.at - after.x.at * each.y.at;
    });
    if (Math.abs(area) < NEAR) throw new Error(`${key("points")} enclose no area`);
    const ids = corners.map((each) => (atOrigin(each) ? 0 : point(each.x.at, each.y.at)));
    // Vertices joined by vertical sides share one x, by horizontal sides one y: each group gets one dimension.
    const xGroup = corners.map((_, at) => at);
    const yGroup = corners.map((_, at) => at);
    const root = (group: number[], at: number): number => (group[at] === at ? at : root(group, group[at]!));
    corners.forEach((each, at) => {
      const following = (at + 1) % corners.length;
      const after = corners[following]!;
      const side = line(ids[at]!, ids[following]!);
      if (Math.abs(after.y.at - each.y.at) < NEAR) {
        hold("horizontal", [side]);
        yGroup[root(yGroup, following)] = root(yGroup, at);
      } else if (Math.abs(after.x.at - each.x.at) < NEAR) {
        hold("vertical", [side]);
        xGroup[root(xGroup, following)] = root(xGroup, at);
      }
    });
    const dimension = (group: number[], fix: (p: number, value: Known) => void, coordinate: "x" | "y") => {
      const members = new Map<number, number[]>();
      corners.forEach((_, at) => members.set(root(group, at), [...(members.get(root(group, at)) ?? []), at]));
      for (const list of members.values()) {
        if (list.some((at) => ids[at] === 0)) continue;
        const first = list[0]!;
        fix(ids[first]!, corners[first]![coordinate]);
      }
    };
    dimension(xGroup, xOf, "x");
    dimension(yGroup, yOf, "y");
  });
  const crossed = crossing(loops);
  if (crossed) throw new Error(`${crossed.first.what} and ${crossed.second.what} meet near (${crossed.at.map((each) => Number(each.toFixed(3))).join(", ")}): ${OVERLAP}`);
  return { plane: profile.plane as SketchPlaneRef, entities, constraints };
}
