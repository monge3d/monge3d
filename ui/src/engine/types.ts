// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

/** A plane in space with its in-plane axes. */
export interface Frame {
  origin: Vec3;
  x: Vec3;
  y: Vec3;
  normal: Vec3;
}

export type DatumName = "XY" | "XZ" | "YZ";
export type AxisName = "X" | "Y" | "Z";

/** A number, or a formula evaluated with the expressions of the part at every replay. */
export type Value = number | string;
export type Vector = [Value, Value, Value];

/** The persistent name of a body: the id of the feature that created it, with a suffix when it created several. */
export type BodyName = string;

/**
 * An entity of a body, by its persistent name or by its id in the current mesh. The engine stores
 * names: an id is converted when the feature is added or edited. `body` may be left out when one
 * body only has an entity of that name.
 */
export type EntityRef<K extends "face" | "edge" | "vertex"> = { type: K; name: string; body?: BodyName } | { type: K; id: number };
export type FaceRef = EntityRef<"face">;
export type EdgeRef = EntityRef<"edge">;
export type VertexRef = EntityRef<"vertex">;
/** A datum plane, datum axis or datum coordinate system feature. */
export type FeatureRef = { type: "feature"; id: number; plane?: DatumName; axis?: AxisName };

type Reversible = { reverse?: boolean };
/**
 * An object built in place inside a reference, point or plane in a
 * feature dialog: the parameters a feature of that kind takes, evaluated at every replay and never
 * in the history. A coordinate system gives a plane or an axis with `plane` or `axis`, as a
 * `FeatureRef` does.
 */
export type EmbeddedRef =
  | { type: "embedded"; kind: "point"; params: PointParams }
  | { type: "embedded"; kind: "datumAxis"; params: DatumAxisParams }
  | { type: "embedded"; kind: "datumPlane"; params: DatumPlaneParams }
  | { type: "embedded"; kind: "datumCsys"; params: DatumCsysParams; plane?: DatumName; axis?: AxisName };
export type PlaneRef = ({ type: "datum"; name: DatumName } | FaceRef | FeatureRef | EmbeddedRef) & Reversible;
export type AxisRef =
  | Vector
  | ((
      | { type: "datum"; name: AxisName }
      | EdgeRef
      | FaceRef
      | FeatureRef
      | EmbeddedRef
      | { type: "sketch"; sketch: number; entity: number }
      | { type: "vector"; direction: Vector; point?: PointRef }
      /** The direction of a vector expression of the part, by its name. */
      | { type: "expression"; expression: string; point?: PointRef }
    ) &
      Reversible);
export type PointRef =
  | Vector
  | { type: "point"; at: Vector }
  | VertexRef
  | (EdgeRef & { at?: "start" | "end" | "middle" | "centre" })
  | { type: "sketch"; sketch: number; entity: number }
  | FeatureRef
  | EmbeddedRef;
/**
 * What turns the frame of a sketch in its plane: the reference gives the horizontal axis (the
 * default) or the vertical one. A line gives its direction projected onto the plane; a plane gives
 * the line along which it meets the plane of the sketch.
 */
export interface SketchOrientation {
  axis?: "horizontal" | "vertical";
  reference: AxisRef | PlaneRef;
  reverse?: boolean;
}
/**
 * The plane of a sketch: a plane reference, optionally turned by a reference and moved to an
 * origin, the point given being projected onto the plane. Resolved at every replay.
 */
export type SketchPlaneRef = PlaneRef & { orientation?: SketchOrientation; origin?: PointRef };

/** The axes of a sketch, as lines a constraint or an axis reference may refer to. They are never stored. */
export const SKETCH_X_AXIS = 4294967294;
export const SKETCH_Y_AXIS = 4294967295;

/** What a measurement is taken on. */
export type MeasureRef = FaceRef | EdgeRef | VertexRef | { type: "point"; at: Vec3 };

export interface SketchEntity {
  id: number;
  type: "point" | "line" | "circle" | "arc" | "ellipse" | "spline";
  x?: number;
  y?: number;
  p1?: number;
  p2?: number;
  center?: number;
  /** Circle; ellipse: its major radius. */
  radius?: number;
  /** Ellipse: its minor radius, and the direction of its major radius in degrees from x. A part of an ellipse has `p1` and `p2`, counter-clockwise. */
  minorRadius?: number;
  rotation?: number;
  /** Spline: its defining points in order, which it passes through or which are its poles. */
  points?: number[];
  closed?: boolean;
  poles?: boolean;
  /** By poles only: a spline through points is cubic. */
  degree?: number;
  /** Open, by poles only: the whole knot vector, clamped; absent, the knots are uniform. */
  knots?: number[];
  construction?: boolean;
  /**
   * Project Curve: the model edge, sketch curve or datum axis the curve was projected from, by the
   * reference the engine gave; the engine holds the curve where it projects, and moves it there at
   * each update when `associative`.
   */
  projected?: { object: Record<string, unknown>; associative: boolean; intersect?: number };
}

/**
 * A curve `sketch.project` gives: `object` names the one edge it comes from. With `intersect`, a
 * point where an edge crosses the plane, or a curve where a face meets it, the `intersect`-th one
 * counted from 0 along the edge or among the edges of the cut.
 */
export interface ProjectedCurve {
  object: Record<string, unknown>;
  type: "line" | "circle" | "arc" | "point";
  intersect?: number;
  start?: Vec2;
  end?: Vec2;
  center?: Vec2;
  radius?: number;
}

export interface ProjectedCurves {
  curves: ProjectedCurve[];
  refused: { object: Record<string, unknown>; message: string }[];
}

export interface SketchConstraint {
  id: number;
  type: string;
  refs: number[];
  /** A dimension may be driven by a formula. */
  value?: Value;
  /** Where the dimension text sits, in sketch coordinates. Display only. */
  label?: Vec2;
  /**
   * `angle`: the sector measured, between the ray along the first line taken with the first sign
   * and the ray along the second line taken with the second. A value above 180 is the reflex angle.
   * `splineTangent`: the first sign is the sense the end leaves along the curve, 1 along a line from
   * its first point or counter-clockwise around a round.
   */
  sector?: [1 | -1, 1 | -1];
  /**
   * `offset`: which ends of the copy are held level with those of the base; none when absent.
   * `splineTangent`: the end of the spline that leaves along the curve.
   */
  ends?: "first" | "second" | "both" | "start" | "end";
  /** The associative Offset or Pattern Curve this relation belongs to; the engine ignores it. */
  copy?: number;
  /** The gear this relation holds in place; the engine ignores it. */
  gear?: number;
  /** `translated`, `rotated`, `equalRadius` of a pattern: which copy, 1 for the first. */
  step?: number;
  /**
   * An Equal Length or Equal Radius inferred while drawing, which the sketcher deletes as soon as
   * the other constraints repeat or contradict it. Absent, as in older files, the relation is the user's.
   */
  inferred?: true;
}

export interface SketchParams {
  plane: SketchPlaneRef;
  entities: SketchEntity[];
  constraints: SketchConstraint[];
  /** Made from the dialog of the feature that uses it, and listed under that feature. */
  internal?: boolean;
}

/** `new` is the older spelling of `none`. `inferred` is resolved by the engine, for extrude and revolve. */
export type BooleanKind = "new" | "none" | "unite" | "subtract" | "intersect" | "inferred";

/** What features that make material share: how it is combined, and with which body. */
export interface Combination {
  boolean?: BooleanKind;
  target?: BodyName;
}

/** A region of a sketch: the curves on its boundary, and a point inside to tell it from another bounded by the same curves. */
export interface RegionRef {
  curves?: number[];
  point?: Vec2;
}

/** The section a sweep takes from a sketch: all of it, some curves, or some regions. */
export interface Section {
  sketch: number;
  curves?: number[];
  regions?: RegionRef[];
}

export type SectionOffset = { type: "none" } | { type: "singleSided"; end: Value } | { type: "twoSided"; start?: Value; end: Value } | { type: "symmetric"; end: Value };

export type ExtrudeLimit =
  | Value
  | { type: "value"; value: Value }
  | { type: "symmetricValue"; value: Value }
  | { type: "throughAll" }
  | { type: "untilNext" }
  /** `offset` moves the limit further the way it looks. */
  | { type: "untilSelected"; face: PlaneRef; offset?: Value }
  | { type: "untilSelected"; body: string; offset?: Value }
  | { type: "untilSelected"; faces: FaceRef[]; offset?: Value }
  /** The plane of a planar face taken beyond its edges. */
  | { type: "untilExtended"; face: PlaneRef; offset?: Value };

export type RevolveLimit = Value | { type: "value"; value: Value } | { type: "untilSelected"; face: PlaneRef } | { type: "untilSelected"; body: string };

export interface ExtrudeParams extends Section, Combination {
  start?: ExtrudeLimit;
  end: ExtrudeLimit;
  direction?: "normal" | "reversed" | AxisRef;
  draft?: { type: "none" } | { type: "fromStartLimit"; angle: Value };
  offset?: SectionOffset;
  /** Older form: with a numeric `end` whose sign gives the side. */
  throughAll?: boolean;
}

export interface RevolveParams extends Section, Combination {
  axis: AxisRef;
  start?: RevolveLimit;
  end?: RevolveLimit;
}

export interface HoleParams {
  sketch: number;
  form?: "simple" | "counterbored" | "countersunk" | "tapered";
  diameter: Value;
  depthLimit?: "value" | "throughBody" | "untilNext" | "untilSelected";
  /** Older spelling of `depthLimit`, with a flat bottom by default. */
  depthType?: "through" | "value";
  depth?: Value;
  depthTo?: "cylinderBottom" | "coneTip";
  tipAngle?: Value;
  cboreDiameter?: Value;
  cboreDepth?: Value;
  csinkDiameter?: Value;
  csinkAngle?: Value;
  taperAngle?: Value;
  until?: PlaneRef;
  /** 1 along the normal of the sketch, -1 against it, 0 or absent to let the engine go into the body. */
  direction?: -1 | 0 | 1 | "normalToFace" | AxisRef;
  /** Carries the opening back from the point, out of the target body. */
  extendStart?: boolean;
  startChamfer?: HoleChamfer;
  endChamfer?: HoleChamfer;
  relief?: { depth: Value; diameter?: Value; angle?: Value };
  boolean?: "subtract" | "none";
  target?: BodyName;
}

/** A cone at a mouth of a hole, `angle` from its axis, out to `diameter` or to the bore widened by `offset`. */
export type HoleChamfer = ({ offset: Value; diameter?: never } | { diameter: Value; offset?: never }) & { angle?: Value };

export type BlockParams = Combination &
  (
    | { type?: "originAndEdgeLengths"; origin?: PointRef; dx: Value; dy: Value; dz: Value }
    | { type: "twoPointsAndHeight"; origin?: PointRef; point2: PointRef; height: Value }
    | { type: "twoDiagonalPoints"; origin?: PointRef; point2: PointRef }
  );

export interface CylinderParams extends Combination {
  axis?: AxisRef;
  point?: PointRef;
  diameter: Value;
  height: Value;
}

export type ConeParams = Combination & { axis?: AxisRef; point?: PointRef } & (
    | { type?: "diametersAndHeight"; baseDiameter: Value; topDiameter: Value; height: Value }
    | { type: "diametersAndHalfAngle"; baseDiameter: Value; topDiameter: Value; halfAngle: Value }
    | { type: "baseDiameterHeightAndHalfAngle"; baseDiameter: Value; height: Value; halfAngle: Value }
    | { type: "topDiameterHeightAndHalfAngle"; topDiameter: Value; height: Value; halfAngle: Value }
  );

export interface SphereParams extends Combination {
  center?: PointRef;
  diameter: Value;
}

export interface BooleanParams {
  target: BodyName;
  tools: BodyName[];
  keepTools?: boolean;
  keepTarget?: boolean;
}

export type DatumPlaneParams = Reversible & { offset?: Value } & (
    | { type?: "atDistance"; plane: PlaneRef; distance?: Value }
    | { type: "atAngle"; plane: PlaneRef; axis: AxisRef; angle: Value }
    | { type: "bisector"; plane: PlaneRef; plane2: PlaneRef; alternate?: boolean }
    | { type: "threePoints"; points: [PointRef, PointRef, PointRef] }
    | { type: "pointAndDirection"; point: PointRef; direction: AxisRef }
    | { type: "tangent"; face: FaceRef; point?: PointRef; angle?: Value }
    | { type: "throughObject"; object: PlaneRef | AxisRef }
    | { type: "onCurve"; curve: EdgeRef; location?: { type: "arcLength" | "percent"; value: Value }; fromEnd?: boolean }
    | { type: "twoLines"; line: AxisRef; line2: AxisRef }
    | { type: "xcyc" | "xczc" | "yczc"; distance?: Value }
  );

export type DatumAxisParams = Reversible &
  (
    | { type?: "twoPoints"; points: [PointRef, PointRef] }
    | { type: "curveFaceAxis"; object: EdgeRef | FaceRef }
    | { type: "intersection"; plane: PlaneRef; plane2: PlaneRef }
    | { type: "pointAndDirection"; point: PointRef; direction: AxisRef }
    | { type: "xc" | "yc" | "zc" }
  );

export interface DatumCsysParams {
  type?: "offset" | "absolute";
  reference?: FeatureRef;
  translation?: Vector;
  /** Degrees about the X, then the Y, then the Z axis of the reference. */
  rotation?: Vector;
  /** Rotated first, the translation runs along the turned axes. */
  order?: "translateRotate" | "rotateTranslate";
}

/** Names, or ids of the mesh that the engine converts to names. */
type Edges = { edges: string[] } | { edgeIds: number[] };
type Faces = { faces: string[] } | { faceIds: number[] };
type OnBody = { body?: BodyName };

export type EdgeBlendParams = OnBody & ((Edges & { radius: Value }) | { sets: (Edges & { radius: Value })[] });

/** The distances of one set of a chamfer; which apply is the feature's cross section. */
export type ChamferDistances = { distance: Value; distance2?: Value; angle?: Value };
export type ChamferParams = OnBody & { reverse?: boolean; crossSection?: "symmetric" | "asymmetric" | "offsetAndAngle" } & ((Edges & ChamferDistances) | { sets: (Edges & ChamferDistances)[] });

export type Spacing =
  | { spacing?: "countAndPitch"; count: Value; pitch: Value }
  | { spacing: "countAndSpan"; count: Value; span: Value }
  | { spacing: "pitchAndSpan"; pitch: Value; span: Value };

/** The layouts added to those of `PatternParams`: see "Pattern and mirror of features" in the protocol. */
export type PatternLayoutMore =
  | { layout: "general"; from: AnyPointRef; to: AnyPointRef[] | { type: "sketch"; sketch: number } }
  | { layout: "along"; path: CurveRef | CurveRef[]; pathMethod?: "translate" | "rigid"; along: Spacing & { percent?: boolean } };
/** Stagger and frame only need `direction2`; radiate and `sameAsInput` need `from`, the reference point. */
type LinearLayout = { layout?: "linear"; direction1: LinearDirection; direction2?: LinearDirection; stagger?: "none" | "direction1" | "direction2"; frameOnly?: boolean };
type CircularLayout = { layout: "circular"; axis: AxisRef; angular: Spacing; orientation?: "followPattern" | "sameAsInput"; from?: AnyPointRef; radiate?: Spacing };
type PatternLayout = LinearLayout | CircularLayout;

/** The patterns of a body and of faces, laid out like a pattern of features. */
export interface PatternMoreParams {
  patternGeometry: OnBody & { suppressed?: [number, number][] } & (PatternLayout | PatternLayoutMore);
  patternFace: OnBody & Faces & { suppressed?: [number, number][] } & (PatternLayout | PatternLayoutMore);
  mirrorFace: OnBody & Faces & { plane: PlaneRef };
}

export type PatternParams = { features: number[]; suppressed?: [number, number][] } & (
  | LinearLayout
  | CircularLayout
);
export type LinearDirection = Spacing & { direction: AxisRef; symmetric?: boolean };

export type ShellParams = OnBody & { thickness: Value; direction?: "inward" | "outward"; alternate?: (Faces & { thickness: Value })[] } & (({ type?: "removeFaces" } & Faces) | { type: "shellAllFaces" });

/**
 * What follows, down to `ReferenceFeatureParams`, describes points, curves in space and the datums
 * built on them. It is kept apart from the types above, which it widens, so that code written
 * against those keeps compiling; `ExtendedFeatureParams` is the whole of what the engine accepts.
 */

/** An edge or a vertex of a curve feature, by its persistent name or by its id in the wireframe (above `firstEdge`). */
export type CurveEdgeRef = { type: "edge"; curve: number; name: string } | { type: "edge"; id: number };
export type CurveVertexRef = { type: "vertex"; curve: number; name: string } | { type: "vertex"; id: number };
/** A whole curve feature, or one of its edges with `edge`. */
export type WholeCurveRef = { type: "curve" | "feature"; id: number; edge?: string };
export type Continuity = "G0" | "G1" | "G2";
/** A curve: a curve feature, one of its edges, an edge of a body, a curve of a sketch, or every curve of a sketch. */
export type CurveRef = WholeCurveRef | CurveEdgeRef | EdgeRef | { type: "sketch"; sketch: number; entity?: number };

type PlaceOnCurve = "start" | "end" | "middle" | "centre";
/** Coordinates along the axes of a datum coordinate system, or in the work coordinate system as it is when they are entered. */
export type PlacedPoint = { type: "point"; at: Vector; csys?: FeatureRef; relativeTo?: "wcs" | "absolute"; frame?: Frame };
export type AnyPointRef =
  | PointRef
  | PlacedPoint
  | CurveVertexRef
  | (CurveEdgeRef & { at?: PlaceOnCurve })
  | { type: "curve" | "feature"; id: number; at?: PlaceOnCurve; vertex?: string }
  | { type: "sketch"; sketch: number; entity: number; at?: PlaceOnCurve };
export type AnyAxisRef =
  | AxisRef
  | ((CurveEdgeRef | { type: "curve"; id: number } | { type: "twoPoints"; points: [AnyPointRef, AnyPointRef] } | { type: "wcs"; axis: AxisName } | { type: "vector"; direction: Vector; point?: AnyPointRef }) &
      Reversible);
export type AnyPlaneRef = PlaneRef | (({ type: "curve"; id: number } | { type: "frame"; frame: Frame } | { type: "wcs"; plane?: DatumName }) & Reversible);

/** Where along an edge: a length from its start, a percent of its length, or a percent of the range of its parameter. */
export interface CurveLocation {
  type: "arcLength" | "percent" | "parameter";
  value: Value;
}
type OnCurve = { curve: CurveRef; location?: CurveLocation; fromEnd?: boolean };

export type PointParams =
  | { type?: "coordinates"; at: Vector; csys?: FeatureRef; relativeTo?: "wcs" | "absolute"; frame?: Frame }
  /**
   * `offset` is Delta X, Y, Z; cylindrical, Radius, Angle and Delta Z; spherical, Radius, Angle 1 and Angle 2, in degrees.
   * Along a vector or a curve, `distance` is a length; along a curve, `percent` is a percentage of its length instead.
   */
  | {
      type: "existing";
      point: AnyPointRef;
      offset?: Vector;
      offsetType?: "cylindrical" | "spherical" | "alongVector" | "alongCurve";
      offsetVector?: AxisRef;
      offsetCurve?: CurveRef;
      distance?: Value;
      percent?: Value;
      csys?: FeatureRef;
      relativeTo?: "wcs" | "absolute";
      frame?: Frame;
    }
  | { type: "centre"; object: CurveRef | FaceRef }
  | { type: "angleOnArc"; curve: CurveRef; angle: Value }
  | { type: "quadrant"; curve: CurveRef; quadrant: 0 | 1 | 2 | 3 }
  | ({ type: "onCurve" } & OnCurve)
  | { type: "onFace"; face: FaceRef; u?: Value; v?: Value }
  | { type: "between"; point: AnyPointRef; point2: AnyPointRef; percent?: Value }
  /** The pole, or the point at a knot, of the spline nearest to `near`; the first without it. */
  | { type: "splinePole" | "splineDefiningPoint"; curve: CurveRef; near?: Vector }
  /** The value of a point expression of the part, by its name. */
  | { type: "expression"; expression: string }
  | { type: "intersection"; object: CurveRef | AnyPlaneRef; object2: CurveRef | AnyPlaneRef; near?: AnyPointRef }
  | { type: "projection"; point: AnyPointRef; onto: CurveRef | AnyPlaneRef; direction?: AnyAxisRef }
  /** The centre of mass of bodies of the part, each weighed by the density of its material, which the engine keeps in `densities`. */
  | { type: "centroid"; targets: BodyName[]; densities?: Record<BodyName, number> }
  /** On bodies of components: the engine measures `at` again as they change and move. */
  | { type: "centroid"; occurrences: { occurrence: number[]; body: BodyName }[]; at: Vec3 };

export type LineLimit = Value | { type: "value"; value: Value } | { type: "atPoint" } | { type: "untilSelected"; object: AnyPointRef | CurveRef | AnyPlaneRef };
export type LineParams = { start?: LineLimit; end?: LineLimit; length?: Value } & (
  | { type?: "twoPoints"; points: [AnyPointRef, AnyPointRef] }
  | { type: "pointAndDirection"; point?: AnyPointRef; direction: AnyAxisRef }
  | { type: "tangent"; point: AnyPointRef; curve: CurveRef; alternate?: boolean }
  | { type: "normalToFace"; point: AnyPointRef; face: AnyPlaneRef }
  | { type: "atAngle"; point: AnyPointRef; reference: AnyAxisRef; angle: Value; plane?: AnyPlaneRef }
);

type ThreePoints = { startPoint: AnyPointRef; midPoint: AnyPointRef; endPoint: AnyPointRef } | { points: [AnyPointRef, AnyPointRef, AnyPointRef] };
type CircleOnSupport = { center?: AnyPointRef; plane?: AnyPlaneRef; axis?: AnyAxisRef } & ({ radius: Value } | { diameter: Value });
export type ArcParams = { full?: boolean; complement?: boolean } & (
  | ({ type?: "threePoints" } & ThreePoints)
  | { type: "centre"; center: AnyPointRef; startPoint: AnyPointRef; endPoint: AnyPointRef; plane?: AnyPlaneRef }
  | ({ type: "centreRadius"; startAngle?: Value; endAngle?: Value } & CircleOnSupport)
);
export type CircleParams =
  | ({ type?: "centreRadius" } & CircleOnSupport)
  | ({ type: "threePoints" } & ThreePoints)
  | { type: "centre"; center: AnyPointRef; startPoint: AnyPointRef; endPoint: AnyPointRef; plane?: AnyPlaneRef };

export type RectangleParams = { plane?: AnyPlaneRef } & (
  | { type?: "twoPoints"; point: AnyPointRef; point2: AnyPointRef }
  | { type: "originAndSize"; origin?: AnyPointRef; width: Value; height: Value; angle?: Value }
);

export type PolygonParams = { plane?: AnyPlaneRef; center?: AnyPointRef; sides: Value; angle?: Value } & (
  | { sizeType?: "inscribedRadius" | "circumscribedRadius"; radius: Value }
  | { sizeType: "sideLength"; sideLength: Value }
);

export type HelixParams = { axis?: AnyAxisRef; point?: AnyPointRef; pitch: Value; startAngle?: Value; handedness?: "right" | "left" } & (
  | { diameter: Value }
  | { radius: Value }
) &
  ({ turns: Value } | { height: Value });

export interface SplineParams {
  points: AnyPointRef[];
  startTangent?: AnyAxisRef;
  endTangent?: AnyAxisRef;
  closed?: boolean;
  degree?: 3;
}

/** A face, a plane, or a whole body, as one side of an intersection. */
export type IntersectionOperand = FaceRef | AnyPlaneRef | BodyName | { type: "body"; name: BodyName };

/** A section of curves in space, swept with the curves of the sketch or in their place. */
export interface CurveSection {
  sketch?: number;
  curves?: number[];
  section?: CurveRef | CurveRef[];
}

export type DatumPlaneParamsMore = Reversible &
  (
    | { type: "bisector"; plane: AnyPlaneRef; plane2: AnyPlaneRef; alternate?: boolean; percent?: Value }
    | { type: "twoPoints"; points: [AnyPointRef, AnyPointRef] }
    | { type: "threePoints"; points: [AnyPointRef, AnyPointRef, AnyPointRef] }
    | { type: "pointAndPlane"; point: AnyPointRef; plane: AnyPlaneRef }
    | { type: "pointAndCurve"; point: AnyPointRef; curve: CurveRef | AnyAxisRef }
    | { type: "pointAndDirection"; point: AnyPointRef; direction: AnyAxisRef }
    | { type: "atDistance"; plane: AnyPlaneRef; distance?: Value }
    | { type: "atAngle"; plane: AnyPlaneRef; axis: AnyAxisRef; angle: Value }
    | { type: "twoLines"; line: AnyAxisRef; line2: AnyAxisRef }
    | { type: "tangent"; face: FaceRef; point?: AnyPointRef; angle?: Value; throughPoint?: AnyPointRef; throughLine?: AnyAxisRef; alternate?: boolean }
    | { type: "throughObject"; object: AnyPlaneRef | AnyAxisRef | CurveRef }
    | ({ type: "onCurve"; point?: AnyPointRef; orientation?: "tangent" | "normal" | "binormal" } & OnCurve)
    | { type: "byCoefficients"; direction: Vector; distance?: Value }
  );

export type DatumAxisParamsMore = Reversible &
  (
    | { type?: "twoPoints"; points: [AnyPointRef, AnyPointRef] }
    | { type: "curveFaceAxis"; object: CurveRef | FaceRef | AnyAxisRef }
    | { type: "intersection"; plane: AnyPlaneRef; plane2: AnyPlaneRef }
    | { type: "pointAndDirection"; point: AnyPointRef; direction: AnyAxisRef }
    | { type: "pointPerpendicular"; point: AnyPointRef; line: AnyAxisRef }
    | { type: "normalToFace"; face: AnyPlaneRef; point: AnyPointRef }
    | ({ type: "onCurve"; point?: AnyPointRef; orientation?: "tangent" | "normal" | "binormal" } & OnCurve)
  );

export type DatumCsysParamsMore =
  | { type: "originXPointYPoint"; origin: AnyPointRef; xPoint: AnyPointRef; yPoint: AnyPointRef }
  | { type: "xAxisYAxisOrigin"; xAxis: AnyAxisRef; yAxis: AnyAxisRef; origin?: AnyPointRef }
  | { type: "zAxisXAxisOrigin"; zAxis: AnyAxisRef; xAxis: AnyAxisRef; origin?: AnyPointRef }
  | { type: "zAxisYAxisOrigin"; zAxis: AnyAxisRef; yAxis: AnyAxisRef; origin?: AnyPointRef }
  | { type: "planeXAxisPoint"; plane: AnyPlaneRef; xAxis: AnyAxisRef; point: AnyPointRef }
  | { type: "planeYAxisPoint"; plane: AnyPlaneRef; yAxis: AnyAxisRef; point: AnyPointRef }
  | { type: "threePlanes"; planes: [AnyPlaneRef, AnyPlaneRef, AnyPlaneRef] };

export type BridgeContinuity = "G0" | "G1" | "G2";
/**
 * A bridge between two objects, 1 the start and 2 the end: a curve, or a point with a direction for G1.
 * The place on a curve is one of `percent`, `arcLength` (from the start of the curve), `parameter` (percent
 * of the parameter of a curve of one edge), or the end nearest `near`; by default the end of the first
 * curve and the start of the second.
 */
export interface BridgeCurveParams {
  curve1?: CurveRef | CurveRef[];
  point1?: AnyPointRef;
  direction1?: AnyAxisRef;
  continuity1?: BridgeContinuity;
  percent1?: Value;
  arcLength1?: Value;
  parameter1?: Value;
  near1?: Vec3;
  magnitude1?: Value;
  reverse1?: boolean;
  curve2?: CurveRef | CurveRef[];
  point2?: AnyPointRef;
  direction2?: AnyAxisRef;
  continuity2?: BridgeContinuity;
  percent2?: Value;
  arcLength2?: Value;
  parameter2?: Value;
  near2?: Vec3;
  magnitude2?: Value;
  reverse2?: boolean;
}

/** The feature types that make points and curves, or sweep along them. */
export interface ReferenceFeatureParams {
  point: PointParams;
  line: LineParams;
  arc: ArcParams;
  circle: CircleParams;
  rectangle: RectangleParams;
  polygon: PolygonParams;
  helix: HelixParams;
  spline: SplineParams;
  projectCurve: { curves: CurveRef | CurveRef[]; onto: AnyPlaneRef; direction?: "normal" | AnyAxisRef };
  intersectionCurve: { object: IntersectionOperand; object2: IntersectionOperand };
  offsetCurve: { curve: CurveRef | CurveRef[]; distance: Value; plane?: AnyPlaneRef; reverse?: boolean };
  extractCurve: OnBody & ({ edges: (string | EdgeRef)[] } | { edgeIds: number[] } | { face: FaceRef });
  compositeCurve: { curves: CurveRef[] };
  bridgeCurve: BridgeCurveParams;
  sweepAlongGuide: CurveSection & Combination & { guide: CurveRef | CurveRef[]; offset?: SectionOffset };
  tube: Combination & { path: CurveRef | CurveRef[]; outerDiameter: Value; innerDiameter?: Value };
}

export type ReferenceFeatureType = keyof ReferenceFeatureParams;

/** The radius of a blend at a percent of the length of one of its edges, from its start. */
export interface RadiusPoint {
  edge: string;
  percent: Value;
  radius: Value;
}
type VariableEdges = Edges & { radius: Value; points?: RadiusPoint[] };
/** An edge blend whose radius varies along its edges; without `body` its edges may be on several bodies. */
export type VariableEdgeBlendParams = OnBody & (VariableEdges | { sets: VariableEdges[] });
/** A conic cross-section; `radius` is the boundary radius, absent by center and rho. */
type ConicEdges = Edges & { radius?: Value; centerRadius?: Value; rho?: Value };
export type ConicEdgeBlendParams = OnBody & { shape: "conic"; conicMethod?: "boundaryAndRho" | "boundaryAndCenter" | "centerAndRho" } & (ConicEdges | { sets: ConicEdges[] });

/** A rigid motion of faces: see "Faces edited whatever made them" in the protocol. */
export type FaceMotion =
  | { type?: "distance"; direction: AnyAxisRef; distance: Value }
  | { type: "angle"; axis: AnyAxisRef; angle: Value }
  | { type: "distanceAngle"; axis: AnyAxisRef; distance?: Value; angle?: Value }
  | { type: "deltaXyz"; translation: Vector }
  | { type: "pointToPoint"; point: AnyPointRef; point2: AnyPointRef }
  | { type: "distanceBetweenPoints"; direction: AnyAxisRef; point: AnyPointRef; point2: AnyPointRef }
  | { type: "radialDistance"; axis: AnyAxisRef; point: AnyPointRef; point2: AnyPointRef }
  | { type: "rotateByThreePoints"; axis: AnyAxisRef; point: AnyPointRef; point2: AnyPointRef }
  | { type: "alignAxisToVector"; axis: AnyAxisRef; vector: AnyAxisRef; pivot?: AnyPointRef }
  | { type: "csysToCsys"; from: CsysRef; to: CsysRef };

/** The Extrude or Revolve tool of a split: a section swept through the whole body. */
export type SplitTool = (Section | { section: CurveRef[] }) & ({ type: "extrude"; direction?: AxisRef } | { type: "revolve"; axis: AnyAxisRef });

/** A coordinate system: a datum CSYS, one built in place, or the absolute one. */
export type CsysRef = FeatureRef | Extract<EmbeddedRef, { kind: "datumCsys" }> | { type: "absolute" };

/** The motion of Move Object: the same as Move Face. */
export type ObjectMotion = FaceMotion;

export type BodyKind = "solid" | "sheet";

/** Where a form feature stands: see "Form features, groove and thread" in the protocol. */
export interface FormPlacement {
  face: FaceRef;
  point?: AnyPointRef;
  horizontal?: AnyAxisRef;
}

export type ThreadParams = { face: FaceRef; type?: "symbolic" | "detailed"; length?: Value; startFace?: AnyPlaneRef; reverse?: boolean; handedness?: "right" | "left"; starts?: number; method?: "cut" | "rolled" | "milled" | "ground"; angle?: Value; chamfer?: boolean; includeInstances?: boolean } & (
  | { size?: string }
  | { majorDiameter: Value; pitch: Value; minorDiameter?: Value; form?: string; callout?: string }
);

/** A symbolic thread, as a feature reports it and as a body carries it. */
export interface ThreadData {
  callout: string;
  form: string;
  internal: boolean;
  majorDiameter: number;
  minorDiameter: number;
  pitch: number;
  angle: number;
  starts: number;
  handedness: "right" | "left";
  full: boolean;
  /** Absent for a full thread of a hole, whose length is that of the hole. */
  length?: number;
  tapDrill?: number;
  method?: string;
  /** The names of the faces that carry it. */
  faces: string[];
  feature: number;
  /** A `thread` feature: symbolic or detailed, and whether it chamfers its start. */
  type?: "symbolic" | "detailed";
  chamfer?: boolean;
  /** A `thread` feature: the points of the axis it runs between. */
  start?: Vec3;
  end?: Vec3;
}

export interface FormFeatureParams {
  boss: FormPlacement & { diameter: Value; height: Value; taperAngle?: Value };
  pocket: FormPlacement & { depth: Value; floorRadius?: Value; taperAngle?: Value } & (
      | { shape?: "cylindrical"; diameter: Value }
      | { shape: "rectangular"; length: Value; width: Value; cornerRadius?: Value }
    );
  pad: FormPlacement & { length: Value; width: Value; height: Value; cornerRadius?: Value; taperAngle?: Value };
  slot: FormPlacement & { width: Value; depth: Value; length: Value } & ({ shape?: "rectangular" | "ballEnd" } | { shape: "uSlot"; cornerRadius: Value });
  groove: { face: FaceRef; point?: AnyPointRef; diameter: Value; width: Value } & ({ shape?: "rectangular" | "ballEnd" } | { shape: "uGroove"; cornerRadius: Value });
  thread: ThreadParams;
  /** See "Rib" in the protocol. */
  rib: {
    target?: BodyName;
    section: CurveRef | CurveRef[];
    walls?: "perpendicular" | "parallel";
    dimension?: "symmetric" | "asymmetric";
    thickness: Value;
    flipSide?: boolean;
    reverse?: boolean;
    combine?: boolean;
    /** Perpendicular walls only: the plane the rib starts from, parallel to the section plane; the section plane when absent. */
    capPlane?: PlaneRef;
    /** Moves the cap along the direction the rib grows. */
    capOffset?: Value;
    /** Degrees: the thickness holds at the cap and the sides lean outward from it. */
    draftAngle?: Value;
  };
}

/** The sheet metal preferences of a part: see "Sheet metal" in the protocol. */
export interface SheetMetalPreferences {
  thickness: number;
  radius: number;
  reliefDepth: number;
  reliefWidth: number;
  neutralFactor: number;
}

/**
 * Sheet metal features: see "Sheet metal" in the protocol. A value left out follows the part's sheet
 * metal preferences; one given is the feature's own.
 */
export interface SheetMetalFeatureParams {
  sheetTab: (Section | { section: CurveRef[] }) & { type?: "base" | "secondary"; thickness?: Value; reverse?: boolean };
  sheetFlange: {
    edge: { type: "edge"; name: string; body?: BodyName };
    widthOption?: "full" | "atCenter" | "atEnd" | "fromEnd" | "fromBothEnds";
    width?: Value;
    distance?: Value;
    distance2?: Value;
    otherEnd?: boolean;
    length: Value;
    angle?: Value;
    lengthReference?: "inside" | "outside" | "web";
    inset?: "materialInside" | "materialOutside" | "bendOutside";
    flangeOffset?: Value;
    reverseOffset?: boolean;
    radius?: Value;
    neutralFactor?: Value;
    relief?: "square" | "round" | "none";
    reliefDepth?: Value;
    reliefWidth?: Value;
    extendRelief?: boolean;
  };
  sheetHem: {
    edge: { type: "edge"; name: string; body?: BodyName };
    type?: "open";
    length: Value;
    inset?: "materialInside" | "materialOutside" | "bendOutside";
    radius?: Value;
    neutralFactor?: Value;
  };
  sheetBreakCorner: {
    edges: { type: "edge"; name: string; body?: BodyName }[];
    method?: "blend" | "chamfer";
    radius?: Value;
    distance?: Value;
  };
  /** Two adjacent bends of 90 degrees closed at their corner (side 1 the first), or a relief alone cut there. */
  sheetClosedCorner: {
    bends: { type: "face"; name: string; body?: BodyName }[];
    type?: "closeAndRelief" | "relief";
    treatment?: "open" | "circular" | "u" | "v";
    overlap?: "none" | "side1" | "side2";
    overlapRatio?: Value;
    gap?: Value;
    diameter?: Value;
    length?: Value;
    angle1?: Value;
    angle2?: Value;
    offset?: Value;
  };
  /** An open profile of lines and arcs; base swept by its width, secondary along the edge it starts on. */
  sheetContourFlange: {
    sketch: number;
    curves?: number[];
    type?: "base" | "secondary";
    thickness?: Value;
    reverse?: boolean;
    widthOption?: "finite" | "symmetric" | "toEnd";
    width?: Value;
    reverseWidth?: boolean;
    edge?: { type: "edge"; name: string; body?: BodyName };
    radius?: Value;
    neutralFactor?: Value;
    relief?: "square" | "round" | "none";
    reliefDepth?: Value;
    reliefWidth?: Value;
    extendRelief?: boolean;
  };
  sheetFlatSolid: FlatParams;
  sheetFlatPattern: FlatParams;
  /** A flat face bent along one sketch line, the side of less material moving unless `reverseSide`. */
  sheetBend: SheetBendLine & {
    inset?: "outerMoldLine" | "bendCenterLine" | "innerMoldLine" | "materialInside" | "materialOutside";
  };
  /** Two opposite bends along one sketch line, the side beyond lifted by `height`. */
  sheetJog: SheetBendLine & {
    height: Value;
    heightReference?: "outside" | "inside";
    inset?: "materialInside" | "materialOutside" | "bendOutside";
  };
  /** The bends whose curved faces are given laid flat, `face` keeping its place when given. */
  sheetUnbend: {
    bends: { type: "face"; name: string; body?: BodyName }[];
    face?: { type: "face"; name: string; body?: BodyName };
  };
  /** The bends an Unbend laid flat bent again: those of `unbend`, else of the last Unbend with bends still flat. */
  sheetRebend: { unbend?: number };
}

/** What Bend and Jog share: the line, its face (the one it lies on by default), and the bend. */
export interface SheetBendLine {
  sketch: number;
  curves?: number[];
  face?: { type: "face"; name: string; body?: BodyName };
  angle?: Value;
  reverse?: boolean;
  reverseSide?: boolean;
  extend?: boolean;
  radius?: Value;
  neutralFactor?: Value;
  relief?: "square" | "round" | "none";
  reliefDepth?: Value;
  reliefWidth?: Value;
  extendRelief?: boolean;
}

/** A flat solid or flat pattern: the stationary (upward) face, the face of the base tab away from its sketch by default. */
export interface FlatParams {
  face?: { type: "face"; name: string; body?: BodyName };
  orientation?: "default" | "edge";
  edge?: { type: "edge"; name: string; body?: BodyName };
  /** Fix at Current Timestamp: left where it is in the history rather than kept last. */
  fixed?: boolean;
}

/** A curve of a flat pattern in the coordinates of its frame, in millimetres. */
export type FlatPatternCurve = { kind: "exterior" | "interiorCutout" | "bendUpCentre" | "bendDownCentre" | "bendTangent"; bend?: number } & (
  | { type: "line" | "polyline"; points: [number, number][] }
  | { type: "arc"; center: [number, number]; radius: number; startAngle: number; endAngle: number }
);

/** The `info.flatPattern` of a flat pattern feature. */
export interface FlatPatternInfo {
  view: string;
  frame: { origin: Vec3; x: Vec3; y: Vec3; normal: Vec3 };
  curves: FlatPatternCurve[];
  bends: { sequence: number; direction: "up" | "down"; angle: number; radius: number; label: string; at: [number, number]; along: number }[];
  interiorCutouts: number;
  minimum: [number, number];
  exteriorCutLength: number;
  interiorCutLength: number;
  totalCutLength: number;
}

/** The holes whose sizes are read from the ISO tables; the depth, direction and target are those of `HoleParams`. */
export type StandardHoleParams = Omit<HoleParams, "diameter" | "form"> &
  (
    | { type: "screwClearance"; size: string; fit?: "close" | "normal" | "loose"; form?: "simple" | "counterbored" | "countersunk"; screwType?: "ISO 7721" | "ISO 10642" }
    | { type: "screwClearance"; size: string; fit: "custom"; form?: "simple" | "counterbored" | "countersunk"; screwType?: "ISO 7721" | "ISO 10642"; diameter: Value }
    | { type: "threaded"; size: string; threadDepthType?: "full" | "1.0x" | "1.5x" | "2.0x" | "2.5x" | "3.0x"; handedness?: "right" | "left"; tapDrill?: Value }
    | { type: "threaded"; size: string; threadDepthType: "custom"; threadDepth: Value; handedness?: "right" | "left"; tapDrill?: Value }
  );

/** A side of a face blend: faces of one body; `reverse` turns the side of them the ball lies on. */
export type FaceBlendSide = OnBody & { faces: string[]; reverse?: boolean };

/** A side of a trim and extend: edges to extend, or faces as they are, of one body. */
export type TrimSide = OnBody & { reverse?: boolean } & ({ edges: string[]; faces?: never } | { faces: string[]; edges?: never });

/** The features that make sheet bodies, join them and turn them into solids: see "Sheet bodies" in the protocol. */
export interface SheetFeatureParams {
  boundedPlane: Section | CurveSection;
  thicken: Combination & OnBody & { offset1?: Value; offset2?: Value; pierce?: string[]; regions?: { faces: string[]; offset1: Value; offset2: Value }[] };
  sew: { target: BodyName; tools: BodyName[]; tolerance?: number; optimizeFaces?: boolean; checkTangency?: boolean; keepTarget?: boolean; keepTool?: boolean };
  /** The sheet cut by its boundary objects; the region nearest to `point` kept or discarded. */
  trimSheet: OnBody & {
    boundary: (PlaneRef | CurveRef)[];
    projection?: "normal" | "curvePlane" | "vector";
    direction?: AxisRef;
    bothSides?: boolean;
    point: PointRef;
    region?: "keep" | "discard";
  };
  /** By a distance, or until a face or a plane, extended then trimmed there. */
  extendSheet: OnBody & { edges: string[]; shape?: "naturalCurvature" | "tangent"; edgeShape?: "automatic" | "tangent" | "orthogonal" } & ({ limit?: "offset"; distance: Value } | { limit: "untilSelected"; tool: { faces: string[]; body?: string } | { plane: PlaneRef } });
  /** One set of faces at one distance, or several sets each at its own. */
  offsetSurface: OnBody & { partial?: boolean } & ({ faces: string[]; distance: Value; sets?: never } | { sets: { faces: string[]; distance: Value }[]; faces?: never });
  /** One face moved by distances at four points (corners by default, else fractions of its parameter ranges), interpolated Cubic or Linear. */
  variableOffset: OnBody & { faces: string[]; offsetA: Value; offsetB: Value; offsetC: Value; offsetD: Value; locations?: [number, number][]; method?: "linear" | "cubic" };
  /** One face cut by curves projected along its normals into regions, each offset by its own distance or bridging those around it; regions not designated take `offset`. */
  variableOffsetFace: OnBody & {
    faces: string[];
    boundary: CurveRef[];
    offset?: Value;
    regions?: ({ point: PointRef; offset: Value; bridge?: never } | { point: PointRef; bridge: true; offset?: never })[];
    reverse?: boolean;
    continuity?: "g0" | "g1";
    output?: "newBody" | "original";
  };
  unsew: OnBody & ({ type?: "edge"; edges: string[]; faces?: never } | { type: "face"; faces: string[]; edges?: never });
  untrim: OnBody & { faces: string[] };
  /** The target extended until the tool and trimmed there, or both trimmed to a corner and sewn. */
  trimAndExtend: {
    type?: "untilSelected" | "makeCorner";
    target: TrimSide;
    tool: TrimSide | { plane: PlaneRef; reverse?: boolean };
    shape?: "naturalCurvature" | "tangent";
  };
  /** The region of the target inside the open edges of the tool replaced by the tool. */
  patch: { target: BodyName; tool: BodyName; reverse?: boolean; tolerance?: number };
  throughCurves: Combination & {
    sections: (CurveRef | CurveRef[])[];
    startPoint?: PointRef;
    endPoint?: PointRef;
    ruled?: boolean;
    normalToEnds?: boolean;
    alignment?: ThroughCurvesAlignment;
    alignPoints?: PointRef[][];
    /** In place of `alignPoints`: each point as its length along its section from the start of the section. Set by the rebuild of a source history. */
    alignLengths?: number[][];
    alignVector?: AxisRef;
    spine?: CurveRef | CurveRef[];
    firstContinuity?: Continuity;
    lastContinuity?: Continuity;
    firstFaces?: string[];
    lastFaces?: string[];
    firstFlow?: ThroughCurvesFlow;
    lastFlow?: ThroughCurvesFlow;
    patchType?: "single" | "multiple" | "matchString";
    preserveShape?: boolean;
    construction?: "normal" | "splinePoints" | "simple";
    /** Simple only: the rank of the curve section whose spans the others follow. */
    sectionTemplate?: number;
    closedV?: boolean;
    rebuildDegree?: number;
    /** `rebuildDegree` is then the highest degree tried. */
    rebuildAutoFit?: boolean;
    rebuildSegments?: number;
    splitOutput?: boolean;
    /** One per section, null where none. */
    originCurves?: (CurveRef | null)[];
    /** One per section, null where none: where the section starts and the way it runs. Set by the rebuild of a source history; the dialog does not hold it. */
    sectionStarts?: ({ point: [number, number, number]; direction: [number, number, number] } | null)[];
    toleranceG0?: number;
    toleranceG1?: number;
    bodyType?: BodyKind;
  };
  ruled: Combination & {
    /** One curve section with `startPoint` or `endPoint` when the other section is a point. */
    sections: (CurveRef | CurveRef[])[];
    startPoint?: PointRef;
    endPoint?: PointRef;
    alignment?: "parameter" | "byPoints" | "arcLength" | "distance" | "angle" | "spine" | "developable";
    alignVector?: AxisRef;
    spine?: CurveRef | CurveRef[];
    toleranceG0?: number;
    bodyType?: BodyKind;
  };
  fillSurface: { boundary: (CurveRef & { continuity?: Continuity })[]; continuity?: Continuity; constraintFaces?: string[]; points?: AnyPointRef[] };
  /** Trimmed: the fill of the loop through the centre point; triangular: that fill cut into one face per side round the centre. */
  nSidedSurface: {
    type?: "trimmed" | "triangular";
    boundary: (CurveRef & { continuity?: Continuity })[];
    continuity?: Continuity;
    constraintFaces?: string[];
    center?: AnyPointRef;
    /** Shape Control sliders of 0 to 100, 50 when absent; Trimmed takes `centerFlat` only, Tilting no `centerZ`. */
    centerControl?: "position" | "tilting";
    centerX?: number;
    centerY?: number;
    centerZ?: number;
    centerFlat?: number;
  };
  /** A ball of a constant radius rolled between two sets of faces; trimmed, the faces are cut where it touches them and joined with it into the body of the first. */
  faceBlend: {
    face1: FaceBlendSide;
    face2: FaceBlendSide;
    /** The boundary radius of a symmetric conic or curvature section; absent by center and rho and when asymmetric. */
    radius?: Value;
    shape?: "circular" | "conic" | "curvature" | "tangentAsymmetric" | "curvatureAsymmetric";
    conicMethod?: "boundaryAndRho" | "boundaryAndCenter" | "centerAndRho";
    /** Of an asymmetric section: how far its centre stands from the first set of faces and from the second. */
    offset1?: Value;
    offset2?: Value;
    centerRadius?: Value;
    /** Of a curvature section: how far its second poles stand toward the corner, 0 to 1. */
    depth?: Value;
    trim?: boolean;
  } & ExtensionLaw<"rho", "endRho", "rho">;
  lawExtension: {
    curve: CurveRef | CurveRef[];
    type?: "face" | "vector";
    vector?: AxisRef;
    /** Faces the angle is measured from, in place of the face of each edge. */
    faces?: string[];
    side?: "one" | "symmetric" | "asymmetric";
  } & ExtensionLaw<"length", "endLength", "length"> &
    ExtensionLaw<"angle", "endAngle", "angle"> &
    ExtensionLaw<"otherLength", "otherEndLength", "otherLength">;
  /** The body carried from a base curve onto a control curve; in place unless `keepInput`. */
  globalShaping: OnBody & {
    type?: "byCurve";
    baseCurve: CurveRef | CurveRef[];
    controlCurve: CurveRef | CurveRef[];
    /** Default true; false stretches the base onto the rest of the control curve. */
    keepBaseLength?: boolean;
    /** Where the start of the base lands on the control curve, in percent of its length; default 0. */
    startPercent?: Value;
    /** A new body, the input kept. */
    keepInput?: boolean;
    /** Default: the kind of the body; solid only when the result is closed. */
    bodyType?: "solid" | "sheet";
    /** The largest distance in mm between a fitted face and its exact image; default 0.01. */
    tolerance?: Value;
  } & ExtensionLaw<"twist", "endTwist", "twist">;
  bridgeSurface: {
    edge1: CurveRef;
    edge2: CurveRef;
    continuity1?: Continuity;
    continuity2?: Continuity;
    flow?: "notSpecified" | "isoparametric" | "perpendicular";
    tangentControl?: "constant" | "linear";
    magnitude1?: Value;
    magnitude2?: Value;
    magnitude1End?: Value;
    magnitude2End?: Value;
    limit1Start?: Value;
    limit1End?: Value;
    limit2Start?: Value;
    limit2End?: Value;
    limit1Offset?: Value;
    limit2Offset?: Value;
    reverse?: boolean;
  };
  throughCurveMesh: {
    primaries: (CurveRef | CurveRef[])[];
    crosses: (CurveRef | CurveRef[])[];
    continuity?: Partial<Record<"firstPrimary" | "lastPrimary" | "firstCross" | "lastCross", Continuity>>;
    tolerance?: Value;
    /** Where the surface runs when a primary and a cross miss each other: half-way by default. */
    emphasis?: "both" | "primary" | "cross";
    /** A point before the first primary curve or after the last. */
    startPoint?: PointRef;
    endPoint?: PointRef;
    /** The crosses are run along it, between the primaries, through the planes square to it. */
    spine?: CurveRef | CurveRef[];
    /** Closed primaries crossed round close into a solid unless a sheet is asked for. */
    bodyType?: "solid" | "sheet";
  };
  patchOpenings: { body?: string; edges?: string[]; continuity?: Continuity };
  swept: Combination & {
    sections: (CurveRef | CurveRef[])[];
    guide: CurveRef | CurveRef[];
    guide2?: CurveRef | CurveRef[];
    guide3?: CurveRef | CurveRef[];
    /** With two or three guides: the sections lie in the planes square to it. */
    spine?: CurveRef | CurveRef[];
    location?: "anywhere" | "ends";
    orientation?: SweptOrientation;
    vector?: AxisRef;
    orientationFaces?: string[];
    orientationCurve?: CurveRef | CurveRef[];
    orientationPoint?: PointRef;
    angleLaw?: "constant" | "linear";
    angleStart?: Value;
    angleEnd?: Value;
    /** One guide: constant to point; two guides: uniform or lateral; three guides: none. */
    scaling?: SweptScaling;
    factor?: Value;
    blend?: "linear" | "cubic";
    scaleStart?: Value;
    scaleEnd?: Value;
    scalingCurve?: CurveRef | CurveRef[];
    scalingPoint?: PointRef;
    law?: "constant" | "linear";
    lawStart?: Value;
    lawEnd?: Value;
    bodyType?: BodyKind;
  };
}

export type ThroughCurvesAlignment = "automatic" | "parameter" | "byPoints" | "arcLength" | "distance" | "angle" | "spine";
export type ThroughCurvesFlow = "notSpecified" | "isoparametric" | "perpendicular" | "adjacentEdges";
export type SweptOrientation = "fixed" | "faceNormals" | "vector" | "curve" | "point" | "angularLaw" | "forced";
export type SweptScaling = "constant" | "blend" | "curve" | "point" | "area" | "perimeter" | "uniform" | "lateral";

/** What `extrude` and `revolve` accept besides their own parameters: a sheet instead of a solid. */
export interface SweptBodyType {
  bodyType?: BodyKind;
}

/** The features that edit faces of a body whatever made them (synchronous modelling). */
export interface SynchronousFeatureParams {
  deleteFace: OnBody & Faces & { cap?: AnyPlaneRef; holeSize?: Value };
  moveFace: OnBody & Faces & { motion: FaceMotion; behavior?: "moveAndAdapt" | "cutAndPaste" };
  offsetRegion: OnBody & Faces & { distance: Value };
  replaceFace: OnBody & Faces & { replacement: AnyPlaneRef; distance?: Value };
  resizeBlend: OnBody & Faces & { radius: Value };
  /** A size left out keeps the one recognised on the hole the faces belong to. */
  resizeHole: OnBody &
    Faces & {
      form?: "simple" | "counterbored" | "countersunk";
      diameter?: Value;
      depth?: Value;
      through?: boolean;
      tipAngle?: Value;
      cboreDiameter?: Value;
      cboreDepth?: Value;
      csinkDiameter?: Value;
      csinkAngle?: Value;
    };
  linearDimension: OnBody & Faces & { origin: AnyPlaneRef; measurement: AnyPlaneRef; distance: Value };
}

export interface FeatureParams {
  sketch: SketchParams;
  extrude: ExtrudeParams;
  revolve: RevolveParams;
  hole: HoleParams;
  block: BlockParams;
  cylinder: CylinderParams;
  cone: ConeParams;
  sphere: SphereParams;
  unite: BooleanParams;
  subtract: BooleanParams;
  intersect: BooleanParams;
  datumPlane: DatumPlaneParams;
  datumAxis: DatumAxisParams;
  datumCsys: DatumCsysParams;
  edgeBlend: EdgeBlendParams;
  chamfer: ChamferParams;
  pattern: PatternParams;
  mirrorFeature: { features: number[]; plane: PlaneRef };
  mirrorBody: OnBody & { plane: PlaneRef };
  extractBody: (OnBody & { type?: "body" }) | (OnBody & Faces & { type: "face" });
  shell: ShellParams;
  draft:
    | (OnBody & { type?: "face"; plane: PlaneRef; direction?: AxisRef } & ((Faces & { angle: Value }) | { sets: (Faces & { angle: Value })[] }))
    | (OnBody & { type: "edges"; direction?: AxisRef } & ((Edges & { angle: Value }) | { sets: (Edges & { angle: Value })[] }));
  offsetFace: OnBody & ((Faces & { distance: Value }) | { sets: (Faces & { distance: Value })[] });
  scaleBody: OnBody & { factor: Value; point?: PointRef };
  /** `plane`: a plane, a planar face, or any face of another body: of a solid, that face; of a sheet, the whole sheet. */
  trimBody: OnBody & { plane: PlaneRef };
  splitBody: OnBody & ({ plane: PlaneRef } | { tool: SplitTool });
  /** The bodies leave the part from this point of the history on. */
  deleteBody: { bodies: BodyName[] };
  moveObject: OnBody & { motion: ObjectMotion; copy?: boolean; copies?: Value };
  /** `content` is absent from `doc.state`; an update without it keeps the file imported. */
  importedBody: { format?: "step" | "shapes"; content?: string } | StlImportParams;
  /** A stored exact shape that replaces every body standing there; `basis` measures what it was frozen over. */
  frozenBody: { format?: "step"; content?: string; basis?: { bodies: number; volume: number; area: number; faces: number; edges: number } };
  /** A feature of a source history that was not rebuilt, named by its source type; it builds nothing. */
  placeholder: { source: string };
}

export type FeatureType = keyof FeatureParams;

/** STL import (decision 223): the file in base64, the length of its unit, and whether a closed mesh is made a solid. */
export type StlUnits = "mm" | "in" | "m";

/** The application protocol a STEP file is written in. */
export type StepSchema = "ap214" | "ap242";
export interface StlImportParams {
  format: "stl";
  content?: string;
  units?: StlUnits;
  convert?: boolean;
  /** "each": a body for each volume of the file; absent in documents saved before, one body. */
  bodies?: "each" | "one";
}

// Raster Image: a picture laid on a plane to draw over (decision 224).
export interface RasterImageParams {
  plane: PlaneRef;
  /** A data URL; absent from `doc.state` (`client.featureContent` gives it), and an update without it keeps it. */
  content?: string;
  /** Another raster image of the part whose picture this one takes, in place of `content`. */
  imageOf?: number;
  fileName?: string;
  /** The size of the picture in pixels, as the page decoded it. */
  pixels?: [number, number];
  width: Value;
  height: Value;
  scaling?: "userDefined" | "imageSize" | "reference";
  lockAspect?: boolean;
  /** Millimetres of the plane from its origin; the origin when absent. */
  insertion?: [number, number];
  /** Fractions of the width and the height from the lower left corner; the centre when absent. */
  basepoint?: [number, number];
  direction?: "horizontal" | "vertical";
  /** Degrees about the basepoint. */
  angle?: Value;
  colorMode?: "rgb" | "greyscale" | "monochrome";
  transparency?: "none" | "fromImage" | "pixelColor";
  pixelColor?: [number, number, number];
  tolerance?: number;
  /** 0 to 100. */
  translucency?: number;
  /**
   * Reference Scaling: image points in pixels from the top left corner, model points in millimetres of
   * the plane or points of the part, which the engine lays onto the plane and works out the size from.
   */
  reference?: { image: [[number, number], [number, number]]; model: [[number, number] | PointRef, [number, number] | PointRef] };
}
export interface RasterImageFeatureParams {
  rasterImage: RasterImageParams;
}
/** What the engine works out for a raster image. */
export interface RasterImageInfo {
  corners: [Vec3, Vec3, Vec3, Vec3];
  imageKey: string;
}

/** Every feature the engine accepts: those of `FeatureParams`, with datums and sweeps widened, and those of `ReferenceFeatureParams`. */
export type ExtendedFeatureParams = Omit<FeatureParams, "datumPlane" | "datumAxis" | "datumCsys" | "extrude" | "revolve" | "hole" | "pattern" | "edgeBlend"> &
  ReferenceFeatureParams &
  SynchronousFeatureParams &
  SheetFeatureParams &
  FormFeatureParams &
  SheetMetalFeatureParams &
  PatternMoreParams &
  RasterImageFeatureParams & {
    hole: HoleParams | StandardHoleParams;
    edgeBlend: EdgeBlendParams | VariableEdgeBlendParams | ConicEdgeBlendParams;
    pattern: PatternParams | ({ features: number[]; suppressed?: [number, number][] } & PatternLayoutMore);
    datumPlane: DatumPlaneParams | DatumPlaneParamsMore;
    datumAxis: DatumAxisParams | DatumAxisParamsMore;
    datumCsys: DatumCsysParams | DatumCsysParamsMore;
    extrude: (ExtrudeParams | (Omit<ExtrudeParams, "sketch" | "regions" | "offset" | "direction"> & CurveSection & { direction?: "normal" | "reversed" | AnyAxisRef })) & SweptBodyType;
    revolve: (RevolveParams | (Omit<RevolveParams, "sketch" | "regions" | "axis"> & CurveSection & { axis: AnyAxisRef })) & SweptBodyType;
  };
export type ExtendedFeatureType = keyof ExtendedFeatureParams;

/**
 * Selection intent: a rule stored in a feature in place of a list of what it selected, and resolved
 * again at every replay. A rule goes wherever a list of points, curves, edges or faces goes, alone or
 * among explicit names and references. See "Selection rules" in protocol/README.md.
 */
type FaceSeed = string | { type: "face"; name: string; body?: BodyName } | { type: "face"; id: number };
type EdgeSeed = string | { type: "edge"; name: string; body?: BodyName } | { type: "edge"; id: number };
type VertexSeed = string | { type: "vertex"; name: string; body?: BodyName } | { type: "vertex"; id: number };
/** In `faces`. */
export type FaceRule = { type: "rule"; body?: BodyName } & (
  | { rule: "tangentFaces" | "adjacentFaces"; seed: FaceSeed }
  | { rule: "regionFaces"; seed: FaceSeed; boundary?: FaceSeed[] }
  | { rule: "featureFaces"; feature: number }
  | { rule: "bodyFaces" }
  /** Face Finder: the faces bearing one of the relations to a seed; `reference` is the frame Symmetric is about, the absolute one when absent. */
  | { rule: "relatedFaces"; seeds: FaceSeed[]; relations: FinderRelationName[]; reference?: Frame; tolerance?: number; angleTolerance?: number }
);
export type FinderRelationName = "coplanar" | "coaxial" | "tangent" | "coplanarAxes" | "equalRadius" | "symmetric" | "offset" | "exactMatch" | "looseMatch";

/** `select.related`: for faces of one body, the faces related to them, relation by relation. `before`: in the part as it was before that feature. */
export interface SelectRelated {
  doc: number;
  faces: number[];
  before?: number;
  relations?: FinderRelationName[];
  reference?: Frame;
}
/** In `edges` of a blend or a chamfer. */
export type EdgeRule = { type: "rule"; body?: BodyName } & (
  | { rule: "tangentEdges"; seed: EdgeSeed }
  | { rule: "faceEdges"; face: FaceSeed }
  | { rule: "vertexEdges"; vertex: VertexSeed }
  | { rule: "featureEdges"; feature: number }
  | { rule: "bodyEdges" }
);
/** In `section`, `guide`, `path`, `sections`, `curves` of a derived curve: wherever a curve reference goes. */
export type CurveRule = { type: "rule" } & (
  | { rule: "featureCurves"; feature: number }
  | { rule: "connectedCurves" | "tangentCurves"; seed: { type: "sketch"; sketch: number; entity: number } | CurveEdgeRef | EdgeRef }
  | { rule: "faceEdges"; face: FaceSeed }
  | { rule: "bodyEdges"; body: BodyName }
);
/** In `points` of a hole and `to` of a general pattern. */
export type PointRule = { type: "rule" } & ({ rule: "sketchPoints"; sketch: number } | { rule: "featurePoints"; feature: number });
export type SelectionRule = FaceRule | EdgeRule | CurveRule | PointRule;
/** What one rule of a feature resolved to at the last replay: names of faces or edges, names of curve edges, or points. */
export interface RuleResolution {
  /** The parameter the rule is in: `faces`, `edges`, `sets.0.edges`, `points`, `to`, or what a curve parameter is called in refusals. */
  param: string;
  rule: SelectionRule["rule"];
  count: number;
  resolved: string[] | [number, number, number][];
}

/** What an embedded object of a feature came to at the last replay, for display. */
export interface EmbeddedInfo {
  /** What it stands for, in plain words: "the axis of the revolution". */
  of: string;
  kind: EmbeddedRef["kind"];
  point?: [number, number, number];
  axis?: { point: [number, number, number]; direction: [number, number, number] };
  frame?: Frame;
  /** The objects nested in it, in the order they were resolved. */
  embedded?: EmbeddedInfo[];
}

/** What a replay learned about a feature. Which fields are present depends on the kind of feature. */
/** A copy of a pattern or a mirror left out, and why. */
export interface FailedCopy {
  instance: string;
  feature: number;
  reason: string;
}

export interface FeatureInfo {
  /** The embedded objects of the feature, in the order they were resolved. */
  embedded?: EmbeddedInfo[];
  /** One entry for each rule of the feature, in the order they were read. Absent when it has none. */
  rules?: RuleResolution[];
  /** What each number of the feature came to, formulas evaluated and defaults included, keyed by parameter. */
  values?: Record<string, number>;
  /** The boolean applied, `inferred` resolved. */
  boolean?: Exclude<BooleanKind, "new" | "inferred">;
  /** The body the feature was combined with, or worked on. */
  target?: BodyName;
  body?: BodyName;
  /** The bodies the feature created. */
  bodies?: BodyName[];
  /** An `importedBody`: closed shells or sewn faces of the file made solids. */
  madeSolid?: number;
  /** An `importedBody`: open sheets and loose faces of the file left out, enclosing nothing. */
  leftOpen?: number;
  /** An `importedBody`: invalid solids of the file repaired and kept. */
  healed?: number;
  /** An STL `importedBody`: its triangles, whether they close, whether they were made a solid. */
  triangles?: number;
  closed?: boolean;
  /** Of several bodies, how many are open. */
  open?: number;
  converted?: boolean;
  /** Drawn from a decimated copy, the body keeping every triangle of the file. */
  displaySimplified?: boolean;
  /** A `frozenBody`: the bodies it replaced, and whether they differ now from those it was frozen over. */
  replaced?: BodyName[];
  upstreamChanged?: boolean;
  /** A `sew` with `checkTangency`: the edges it joined where two faces meet at a corner. */
  notTangent?: string[];
  /** An `offsetSurface` with `partial`: the faces of the body left out, each with why. */
  skippedFaces?: { face: string; reason: string }[];
  /** A `pattern` or `mirrorFeature`: the copies left out because they could not be applied, by instance (`"i,j"`, empty for a mirror) and feature copied. */
  failed?: FailedCopy[];
  /** A blend or chamfer: every edge of the chains of the edges given. */
  edges?: string[];
  /** A blend or chamfer: the bodies it worked on. */
  targets?: BodyName[];
  /** A pattern: how many instances were built besides the original. */
  instances?: number;
  /** A Move Face, Offset Region or Linear Dimension: the blend faces removed because the edge they rounded vanished. */
  droppedBlends?: string[];
  /** A Move Face, Offset Region or Linear Dimension: the other faces it swallowed. */
  absorbedFaces?: string[];
  /** A Move Face: the faces taken with those given as the rest of their feature. */
  addedFaces?: string[];
  /** A groove: turned from inside a bore. */
  internal?: boolean;
  /** A `thread`, a threaded `hole`. */
  thread?: ThreadData;
  /** A hole of a standard type: what was read from the tables. */
  standard?: { size: string; fit?: string; screwDiameter?: number; tapDrill?: number };
  /** `"sheet"` when a sweep made a sheet; what a `sew` made. */
  kind?: BodyKind;
  /** A mirror of features: those it rebuilt with mirrored inputs; the others had their tools reflected. */
  rebuilt?: number[];
  /** A sketch, a datum plane, a datum coordinate system. */
  frame?: Frame;
  /** A datum axis. */
  axis?: { point: Vec3; direction: Vec3 };
}

/** What a replay learned about a point, a curve or a datum built on them, besides `FeatureInfo`. */
export interface ReferenceFeatureInfo extends Omit<FeatureInfo, "edges"> {
  /** A point. */
  point?: Vec3;
  /** A curve: the sum of the lengths of its edges. */
  length?: number;
  closed?: boolean;
  /** A curve: the names of its edges and vertices. */
  edges?: string[];
  vertices?: string[];
  /** A curve that is one open chain. */
  start?: Vec3;
  end?: Vec3;
  /** A line. */
  direction?: Vec3;
  /** An arc or a circle. */
  center?: Vec3;
  radius?: number;
  circumscribedRadius?: number;
  turns?: number;
  height?: number;
  /** A composite curve: whether its curves make one chain. */
  chained?: boolean;
  /** An intersection point: how many places its two objects meet at. */
  solutions?: number;
  /** A datum plane: the box around what it was built on, in its frame. A datum axis: from and to along it. */
  extent?: { min: Vec2; max: Vec2 } | Vec2;
}

/** A feature of one of the types of `ReferenceFeatureParams`, as `doc.state` lists it among the others. */
export type ReferenceFeature = {
  [T in ReferenceFeatureType]: {
    id: number;
    type: T;
    params: ReferenceFeatureParams[T];
    suppressed: boolean;
    error: string;
    info: ReferenceFeatureInfo;
    inactive: boolean;
    dependsOn: number[];
    layer?: number;
  };
}[ReferenceFeatureType];

/**
 * The state of a point or a curve: `conflicting` when a constraint of the conflict refers to it (or to
 * one of its points), `overconstrained` when a redundant one does, otherwise by its remaining freedom:
 * `fully` (none), `unconstrained` (all it has alone) or `partially`.
 */
export type SketchEntityState = "fully" | "partially" | "unconstrained" | "overconstrained" | "conflicting";

/** What the constraints leave a point free to do: `direction`, a unit vector, when it can only move along a line. */
export interface SketchPointStatus {
  id: number;
  dof: 0 | 1 | 2;
  direction?: Vec2;
  state: SketchEntityState;
}

/** A curve is constrained when none of its points can move and, for a circle, its radius cannot change. */
export interface SketchCurveStatus {
  id: number;
  constrained: boolean;
  /** Its independent freedoms, those of its points taken together: 4 for a free line, 3 for a free circle, 5 for a free arc. */
  dof: number;
  state: SketchEntityState;
}

export interface SketchConstraintStatus {
  id: number;
  state: "ok" | "redundant" | "conflicting";
}

/** One entry for each point and each curve, in the order of the entities, and one for each constraint. */
export interface SketchStatus {
  points: SketchPointStatus[];
  curves: SketchCurveStatus[];
  constraints: SketchConstraintStatus[];
}

export interface SketchInfo extends Omit<FeatureInfo, "failed"> {
  solved?: boolean;
  dof?: number;
  /** Constraints that cannot hold together; empty when solved. */
  failed?: number[];
  /** Constraints the others already imply; the sketch is solved all the same. */
  redundant?: number[];
  status?: SketchStatus;
}

export interface ExtrudeDirection {
  direction: -1 | 0 | 1;
  forward: boolean;
  backward: boolean;
}

export type Feature = {
  [T in FeatureType]: {
    id: number;
    type: T;
    params: FeatureParams[T];
    suppressed: boolean;
    /** Why the last recomputation could not apply the feature; empty when it did. */
    error: string;
    info: T extends "sketch" ? SketchInfo : FeatureInfo;
    /** After the current feature of a part that is rolled back: kept, not built. */
    inactive: boolean;
    /** The features this one refers to. */
    dependsOn: number[];
    /** The name its user gave it; empty when it has none. Always sent by the engine. */
    name?: string;
    /** 1 to 256: the layer of what it makes. Always sent by the engine. */
    layer?: number;
    /** An internal sketch: the feature that uses it. */
    owner?: number;
  };
}[FeatureType];

export interface SolidStats {
  volume: number;
  area: number;
  faces: number;
  edges: number;
  vertices: number;
  valid: boolean;
}

/** Where a body starts in the ids that run over all the bodies of the part. */
export interface BodyRange {
  name: BodyName;
  /** Always sent by the engine. */
  kind?: BodyKind;
  /** A mesh of triangles, which modeling operations refuse; `kind` says whether it closes. */
  facet?: boolean;
  /** The feature that created the body. */
  feature: number;
  firstFace: number;
  faceCount: number;
  firstEdge: number;
  edgeCount: number;
  firstVertex: number;
  vertexCount: number;
}

export interface Body extends BodyRange {
  stats: SolidStats;
  /** Always sent by the engine; optional so that records built by hand keep compiling. */
  kind?: BodyKind;
  /** What the document holds about the body besides its shape; only what was set. */
  attributes?: BodyAttributes;
  /** The symbolic threads the faces of the body carry. */
  threads?: ThreadData[];
  /** Its `layer` attribute when set, the layer of the feature that made it otherwise. Always sent by the engine. */
  layer?: number;
  /** The physical material the body takes, absent when it has none and no density of its own. */
  material?: BodyMaterial;
  /** How it looks: absent when it has neither a visual material nor a physical one with a default aspect. */
  visual?: BodyVisual;
}

/** How a body is drawn, as `doc.looks` gives it: the colour and translucency of Edit Object Display, and its visual materials. */
export interface PartLook {
  firstFace: number;
  faceCount: number;
  attributes: Pick<BodyAttributes, "color" | "translucency" | "name" | "visible">;
  visual?: BodyVisual;
}

/** A visual material: how a body or a face looks. Numbers from 0 to 1 but `ior`, 1 to 3. */
export interface VisualMaterialRecord {
  name: string;
  category: string;
  /** Red, green, blue, from 0 to 1. */
  color: Vec3;
  metalness: number;
  roughness: number;
  /** 0 opaque to 1 clear. */
  transmission: number;
  ior: number;
  clearcoat: number;
  clearcoatRoughness: number;
  /** Marks of the finish, drawn at their size in mm whatever the size of the part. */
  texture?: SurfaceTexture;
}

export type SurfaceTexture = "brushed" | "spun" | "turned" | "milled" | "blasted" | "cast" | "knurled";

/** The aspect a body shows, its own (`body`) or its physical material's default (`material`), and the faces with their own. */
export interface BodyVisual {
  material?: VisualMaterialRecord;
  source?: "body" | "material";
  faces?: { id: number; name: string; material: VisualMaterialRecord }[];
}

/** What a body is made of: its own material or the part's default, and the density its mass is measured with. */
export interface BodyMaterial {
  /** Absent for a body with a density of its own and no material. */
  name?: string;
  source?: "body" | "part";
  /** kg/m³. */
  density: number;
  /** Where the density comes from: the material, a density set on the body (files from before the library), or 7830.64 kg/m³. */
  densitySource: "material" | "body" | "default";
}

/** A physical material of the library or of the part, in SI units. */
export interface MaterialRecord {
  name: string;
  category: string;
  /** kg/m³. */
  density: number;
  /** Pa. */
  youngsModulus: number;
  poissonRatio: number;
  /** Pa; absent where the material has no standard one. */
  yieldStrength?: number;
  tensileStrength?: number;
  /** 1/K. */
  thermalExpansion: number;
  /** W/(m K); absent where not known. */
  thermalConductivity?: number;
  /** Red, green, blue, from 0 to 1. */
  color: Vec3;
  /** A library material loaded into the part because the part uses it: read-only, deleted once unused. */
  library?: boolean;
}

/** A vertex of a body, as `doc.vertices` lists them. */
export interface BodyVertex {
  /** Its id among the vertices of all the bodies, as in a mesh and in `doc.names`. */
  id: number;
  name: string;
  body: BodyName;
  position: Vec3;
}

/** Set by `body.setAttributes`: how a body is shown, and what it is made of. */
export interface BodyAttributes {
  /** Red, green, blue, from 0 to 1. */
  color?: Vec3;
  /** From 0 (opaque) to 100. */
  translucency?: number;
  /** False for a body that is hidden. */
  visible?: boolean;
  /** From 1 to 256. */
  layer?: number;
  name?: string;
  material?: string;
  /** Mass per unit of volume: what `measure.body` uses for this body unless told another. */
  density?: number;
  /** The line font and width of its edges. */
  font?: LineFont;
  width?: number;
  /** Edit Object Display on its faces and edges, by name. */
  faceDisplay?: Record<string, Pick<ObjectDisplaySettings, "color" | "translucency">>;
  edgeDisplay?: Record<string, Pick<ObjectDisplaySettings, "color" | "font" | "width">>;
}

/** The line fonts of Edit Object Display, as `display.set` names them. */
export type LineFont = "solid" | "dashed" | "phantom" | "centerline" | "dotted" | "longDashed" | "dottedDashed";

/** What Edit Object Display sets on an object: `color` 0 to 1, `translucency` 0 to 100, `width` in millimetres. */
export interface ObjectDisplaySettings {
  color?: Vec3;
  translucency?: number;
  font?: LineFont;
  width?: number;
  /** Of a datum coordinate system: the display of each of its axes and planes of its own. */
  parts?: Partial<Record<CsysPart, ObjectDisplaySettings>>;
}

export type CsysPart = "X" | "Y" | "Z" | "XY" | "XZ" | "YZ";

/** An object of `display.set`: a body, a face or an edge by name, a feature by id. */
export type DisplayObject = { body: BodyName } | { face: string } | { edge: string } | { feature: number; part?: CsysPart };
export type BodyAttributeChanges = { [K in keyof BodyAttributes]?: BodyAttributes[K] | null };

/** A named set of features and of other groups, shown as one node of the history. */
export interface FeatureGroup {
  id: number;
  name: string;
  features: number[];
  /** The groups it holds, when it holds one. */
  groups?: number[];
}

export type ExpressionUnit = "length" | "angle" | "none";
export type ExpressionType = "number" | "point" | "vector";

export interface Expression {
  name: string;
  formula: string;
  unit: ExpressionUnit;
  /** Absent for a number. */
  type?: "point" | "vector";
  /** The coordinates of a point, in millimetres, or the components of a vector. */
  xyz?: [number, number, number];
  value: number;
  /** The power of length of the value: 1 for a length, in millimetres, 0 for a plain number. */
  length?: number;
  /** Why the expression has no value; empty when it has one. */
  error: string;
  usedBy: { expressions: string[]; features: number[] };
  /**
   * For the expression of a sketch dimension: the sketch feature, and the constraint. For that of a
   * feature parameter: the feature, and the path of the parameter in its parameters (`end.value`).
   */
  owner?: number;
  dimension?: number;
  parameter?: string;
  /** An associative measurement: what is measured again with every change of the part, and why it last could not be. */
  measure?: MeasuredTerms;
  measureError?: string;
  /** Why an expression of another part its formula reads is out of date: its last value is used. */
  outOfDate?: string;
}

/** What a formula of the part reads from an expression of another part, written `"part"::name`. */
export interface InterpartReference {
  part: string;
  expression: string;
  /** The value last read, kept while the part is not loaded or has no such expression. */
  value: number;
  state: "upToDate" | "notLoaded" | "missing" | "noValue" | "cycle";
  message: string;
}

/** What a frame of `animation.frames` drives: an expression of an open document, or the value of a constraint of the assembly. */
export type AnimationDrive = { doc: number; expression: string } | { constraint: number };

export interface AnimationFrameReply {
  error?: string;
  /** The parts whose shape is not that of the model, with the state that names their mesh. */
  parts: { doc: number; key: string; volume: number }[];
  /** For an assembly: every occurrence and its matrix. */
  placements?: { path: number[]; matrix: number[] }[];
}

// Simulation: see "Simulation" in the protocol. Lengths in mm, forces in N, pressures and stresses in Pa,
// torques in N m, accelerations in m/s2; temperatures in K, heat in W.
export type Vector3 = [number, number, number];
/** A component held at a value, or null for free. */
export type HeldComponents = [number | null, number | null, number | null];

/** Fixed, User Defined and Enforced Displacement also hold whole bodies, every face of each. */
type HeldBodies = { bodies?: string[] };

/** A suppressed constraint or load stays in the study and is left out of its check and its solve. */
type Suppressible = { suppressed?: boolean };

export type SimulationConstraint = Suppressible &
  (
  | ({ name: string; type: "fixed"; faces: string[] } & HeldBodies)
  | { name: string; type: "pinned" | "symmetric" | "simplySupported"; faces: string[] }
  | ({ name: string; type: "userDefined"; faces: string[]; dofs: HeldComponents } & HeldBodies)
  /** `directionRef`: the reference of the part `direction` is taken from when the study is saved. */
  | ({ name: string; type: "enforcedDisplacement"; faces: string[]; mode: "direction"; direction: Vector3; directionRef?: AxisRef; magnitude: number } & HeldBodies)
  | ({ name: string; type: "enforcedDisplacement"; faces: string[]; mode: "normal"; magnitude: number } & HeldBodies)
  | ({ name: string; type: "enforcedDisplacement"; faces: string[]; mode: "components"; components: HeldComponents } & HeldBodies)
  | { name: string; type: "temperature"; faces: string[]; temperature: number }
  /** `coefficient` in W/(m2 K). */
  | { name: string; type: "convection"; faces: string[]; coefficient: number; ambient: number }
  );

export type SimulationLoad = Suppressible &
  (
  | { name: string; type: "force"; faces: string[]; mode: "direction"; direction: Vector3; directionRef?: AxisRef; magnitude: number }
  | { name: string; type: "force"; faces: string[]; mode: "normal"; magnitude: number }
  | { name: string; type: "force"; faces: string[]; mode: "components"; components: Vector3 }
  | { name: string; type: "pressure"; faces: string[]; pressure: number }
  | { name: string; type: "torque"; faces: string[]; torque: number; reverse?: boolean }
  | { name: string; type: "gravity"; acceleration: Vector3 }
  /** W/m2, positive into the part. */
  | { name: string; type: "heatFlux"; faces: string[]; flux: number }
  /** W/m3 in the bodies named, every body of the study when empty. */
  | { name: string; type: "heatGeneration"; bodies: string[]; power: number }
  /** K in the bodies named, every body of the study when empty; a thermal-structural study only. */
  | { name: string; type: "bodyTemperature"; bodies: string[]; temperature: number }
  /** N across the axis of cylindrical faces, pushing the half it faces as P cos(theta). */
  | { name: string; type: "bearing"; faces: string[]; direction: Vector3; directionRef?: AxisRef; force: number }
  );

export interface SimulationMeshSettings {
  /** Element size in mm; null for the automatic size. */
  size: number | null;
  spanAngle: "coarse" | "medium" | "fine";
  /** Ratio of the sizes of two successive layers of elements, above 1, at most 2. */
  growthRate: number;
  controls: { type: "faceSize" | "edgeSize"; refs: string[]; size: number }[];
}

/** How many modes a modal study finds, lowest first, rigid ones included, within a range in Hz. */
export interface SimulationModes {
  count: number;
  low: number | null;
  high: number | null;
}

export interface SimulationStudy {
  name: string;
  type: "linearStatics" | "modal" | "thermal" | "thermalStructural";
  /** K, where the thermal strain is 0; a thermal-structural study only. */
  referenceTemperature?: number;
  /** In a modal study only. */
  modes?: SimulationModes;
  /** Body names; empty for every solid body. */
  bodies: string[];
  mesh: SimulationMeshSettings;
  constraints: SimulationConstraint[];
  loads: SimulationLoad[];
  /** The face pairs glued; without it, a study glues every pair of solids touching within 0.01 mm. */
  gluing?: SimulationGluing;
  /** Touching face pairs left out of the gluing found without `gluing`. */
  unglued?: { source: string; target: string }[];
  /** Faces that press on each other and may open or slide; a linear statics study only. */
  contacts?: SimulationContact[];
  /** The contact regions; beside it `gluing`, `unglued` and `contacts` are ignored. */
  connections?: SimulationConnections;
}

export type ContactType = "bonded" | "frictionless";

/** A contact region as the study keeps it: what changes the region found between two bodies, or a region given by its faces. */
export interface SimulationContactRegion {
  name?: string;
  type: ContactType;
  suppressed?: boolean;
  flipped?: boolean;
  bodies?: [string, string];
  contact?: string[];
  target?: string[];
  /** mm */
  searchDistance?: number;
}

export interface SimulationConnections {
  /** mm: the tolerance within which touching faces are found. */
  searchDistance?: number;
  regions: SimulationContactRegion[];
}

export interface ContactSide {
  faces: string[];
  /** Each body of the side, by its piece when it is one solid of several (0 when whole). */
  bodies: { body: string; piece: number }[];
  /** mm² */
  area: number;
}

/** A contact region of a study as the engine reads it. */
export interface ContactRegion {
  /** Stable while the study keeps its bodies: `auto:<body>|<body>` or `manual:<rank>`. */
  id: string;
  /** The two bodies of a region found, as the study keeps them. */
  key?: [string, string];
  scope: "automatic" | "manual";
  type: ContactType;
  /** Empty until renamed: the region is then named by its definition. */
  name: string;
  suppressed: boolean;
  flipped: boolean;
  searchDistance: number;
  contact: ContactSide;
  target: ContactSide;
}

export interface StudyConnections {
  searchDistance: number;
  regions: ContactRegion[];
  assembly: boolean;
  components: StudyComponentBody[];
  solids: number;
}

/** Surface-to-Surface Contact: faces as "body/face". */
export interface SimulationContact {
  name: string;
  source: string[];
  target: string[];
  /** mm */
  searchDistance: number;
}

/** How the contact iterations went: one step per linear solve. */
export interface ContactReport {
  iterations: number;
  /** penetration in mm; forceChange relative to the largest traction. */
  steps: { penetration: number; forceChange: number; closed: number; changed: number }[];
  /** The force the target exerts on the source, N. */
  /** `id`: the contact region it is solved for. */
  contacts: { name: string; id: string; normalForce: Vector3 }[];
}

/** Two faces of different bodies bonded where they touch, as "body/face". */
export interface SimulationGluePair {
  name: string;
  source: string;
  target: string;
}

export interface SimulationGluing {
  /** mm */
  searchDistance: number;
  pairs: SimulationGluePair[];
}

export interface StudyGluing extends SimulationGluing {
  /** Found by the engine: the study keeps no list of its own. */
  automatic: boolean;
  /** The study takes the bodies of the components of an assembly. */
  assembly: boolean;
  /** Each body of the components, by its occurrence and its name in its part; its faces are `<name>/<face>`. */
  components: StudyComponentBody[];
  /** The solids the study meshes, each solid of a body apart. */
  solids: number;
}

/** A piece of the mesh its constraints leave free: the bodies it spans, its rank among the pieces of the first when it has several (0 when whole). */
export interface FreePiece {
  bodies: string[];
  piece: number;
  pieces: number;
  motions: string[];
  low: Vec3;
  high: Vec3;
}

export interface StudyCheck {
  problems: string[];
  free: FreePiece[];
}

export interface StudyComponentBody {
  occurrence: number[];
  body: string;
  name: string;
}

export interface MeshQuality {
  aspectMax: number;
  aspectMean: number;
  /** Elements of aspect ratio above 10. */
  poor: number;
  /** Smallest ratio of the curved Jacobian to the straight one. */
  jacobianMin: number;
  /** Curved elements whose mid-nodes were put back on their chords. */
  straightened: number;
}

export interface MeshedBody {
  body: string;
  size: number;
  seconds: number;
  nodes?: number;
  elements?: number;
  volume?: number;
  bodyVolume?: number;
  quality?: MeshQuality;
  /** Set when the body could not be meshed, in words. */
  error?: string;
  /** Set when the mesh does not follow curved faces between its corners, in words. */
  warning?: string;
  /** In a mesh state: whether the mesh is still that of the body's shape and mesh settings. */
  current?: boolean;
}

export interface MeshReport {
  bodies: MeshedBody[];
  failed: { body: string; message: string }[];
}

/** `bodies` lists every study body that has a mesh, also when only some have one; `meshed` is true once all have. */
export interface MeshState extends MeshReport {
  meshed: boolean;
  current: boolean;
  /** How many bodies the engine meshes at once. */
  threads: number;
  /** The bodies of the study, in its order. */
  studyBodies: string[];
  /** mm, the element size of an automatic mesh: one size from the box round every body of the study. */
  defaultSize?: number;
  /** mm: the automatic size of each study body, in the order of `studyBodies`; a thin body's is below the study's. */
  defaultSizes?: number[];
}

/** The boundary of a mesh, for display: the vertices the result fields are given on. */
export interface MeshSurface {
  positions: number[];
  triangles: number[];
  edges: number[];
  bodies: { body: string; firstVertex: number; vertexCount: number; firstTriangle: number; triangleCount: number }[];
  faces: { body: string; face: string | null; firstTriangle: number; triangleCount: number }[];
}

export type ResultField = "displacement" | "displacementX" | "displacementY" | "displacementZ" | "vonMises" | "principal1" | "principal2" | "principal3";
/** The scalar fields of a thermal study; `heatFluxVector` gives three values per vertex. */
export type ThermalField = "temperature" | "heatFlux" | "heatFluxX" | "heatFluxY" | "heatFluxZ";
/** What a thermal-structural study adds to the fields of statics. */
export type CoupledField = "temperature" | "thermalStrain";
/** What a study with contacts adds: the pressure, and the status as 0 none, 1 open, 2 sliding. */
export type ContactField = "contactPressure" | "contactStatus";
export type AnyField = ResultField | ThermalField | CoupledField | ContactField;

export interface ResultPlace {
  body: string;
  point: Vector3;
}

export interface FieldRange {
  /** Empty for a mode shape, scaled to 1 for its largest displacement. */
  unit: "mm" | "Pa" | "K" | "W/m2" | "mm/mm" | "";
  min: number;
  max: number;
  minAt: ResultPlace;
  maxAt: ResultPlace;
}

export interface StaticSummary {
  type: "linearStatics";
  fields: Record<ResultField, FieldRange> & Partial<Record<ContactField, FieldRange>>;
  contact?: ContactReport;
  reactions: { constraint: string; force: Vector3 }[];
  reactionTotal: Vector3;
  applied: Vector3;
  /** The axis each torque turns about, its sense the right hand. */
  torqueAxes: { load: string; point: Vector3; direction: Vector3 }[];
  /** Each body's material and its yield in Pa, absent where the material has none. */
  materials?: { body: string; material: string; yieldStrength?: number }[];
  unknowns: number;
  method: "cholmod" | "amg-cg";
  iterations: number;
  residual: number;
  threads: number;
  seconds: number;
}

export interface ModalMode {
  /** From 1. */
  mode: number;
  frequency: number;
  /** A motion the constraints leave free, near 0 Hz. */
  rigid: boolean;
  /** kg, along X, Y and Z. */
  effectiveMass: Vector3;
  /** The effective mass over the mass of the bodies. */
  participation: Vector3;
}

export interface ModalSummary {
  type: "modal";
  modes: ModalMode[];
  /** kg */
  mass: number;
  participationTotal: Vector3;
  rigidModes: number;
  freeBodies: { body: string; motions: string[] }[];
  unknowns: number;
  /** `dense`: a model small enough to be solved whole. */
  method: "lanczos" | "dense";
  iterations: number;
  /** The largest ||K x - w² M x|| / (w² ||M x||) of the modes, a rigid one taking the first elastic w². */
  residual: number;
  shift: number;
  threads: number;
  seconds: number;
}

export interface ThermalSummary {
  type: "thermal";
  fields: Record<ThermalField, FieldRange>;
  /** W into the part through each constraint and load, in the order of the study. */
  heatFlows: { name: string; type: (SimulationConstraint | SimulationLoad)["type"]; heat: number }[];
  /** |sum of the heat flows| over the sum of their magnitudes. */
  imbalance: number;
  unknowns: number;
  method: "cholmod" | "amg-cg" | "none";
  iterations: number;
  residual: number;
  threads: number;
  seconds: number;
}

export interface ThermalStructuralSummary extends Omit<StaticSummary, "type" | "fields"> {
  type: "thermalStructural";
  fields: Record<ResultField | CoupledField, FieldRange>;
  referenceTemperature: number;
  /** Present when the temperatures come from a conduction of the study's thermal items. */
  heatFlows?: ThermalSummary["heatFlows"];
}

export type ResultsSummary = StaticSummary | ModalSummary | ThermalSummary | ThermalStructuralSummary;

export type SolveReply = ResultsSummary & { mesh: MeshReport };

/** The fields a mode shape has. */
export type ShapeField = "displacement" | "displacementX" | "displacementY" | "displacementZ";

/** A plane cut through a study's mesh: a value and a displacement (three numbers) per point. */
export interface ResultSection {
  field: AnyField;
  positions: number[];
  triangles: number[];
  values: number[];
  deformation: number[];
}

/** One value per vertex of `MeshSurface`; three for `deformation`, which has no range. A mode shape gives its `mode` and `frequency`. */
export type ResultFieldValues = (
  | ({ field: AnyField; values: number[]; current: boolean } & FieldRange)
  | { field: "deformation"; unit: "mm" | ""; values: number[]; current: boolean }
  | { field: "heatFluxVector"; unit: "W/m2"; values: number[]; current: boolean }
) & { mode?: number; frequency?: number };

// Part families: see "Part families" in the protocol.
export interface FamilyRow {
  name: string;
  description: string;
  /** One per column, as text; empty for the template's own value. */
  values: string[];
  /** One per feature column: Yes keeps the feature, No suppresses it, empty takes the template's state. */
  features?: string[];
}
export interface FamilyTable {
  columns: string[];
  /** Feature columns, by feature id; absent when there are none. */
  features?: number[];
  rows: FamilyRow[];
  folder: string;
}
/** What Part Families offers as columns. */
export interface FamilyAvailable {
  columns: { name: string; formula: string; unit: string }[];
  features: FamilyFeature[];
}
export interface FamilyFeature {
  id: number;
  type: string;
  name: string;
  suppressed: boolean;
}
export interface FamilyMemberOf {
  template: string;
  templateName: string;
  templateFile: string;
  row: string;
  description: string;
  values: Record<string, string>;
}
export interface FamilyMemberRow extends FamilyRow {
  part: string;
  doc: number | null;
  current?: boolean;
}
export interface FamilyMade {
  members: ({ name: string; valid: false; message: string } | { name: string; valid: true; doc: number; part: string; file: string })[];
  files: { part: string; doc: number; name: string; file: string; content: string }[];
}
/** A standard part of the reuse library: a member of the family table its standard ships. */
export interface LibraryMember {
  /** The standard designation, which is also the part name: "ISO 4762 M6x20". */
  name: string;
  description: string;
  /** "M6"; a bare diameter for pins: "6". */
  size: string;
  d: number;
  length: number | null;
  values: Record<string, number>;
}
export type LibraryCategory = "Screws" | "Nuts" | "Washers" | "Pins";
export interface LibraryStandard {
  standard: string;
  /** The identity of the template its members are made from. */
  template: string;
  category: LibraryCategory;
  title: string;
  source: string;
  columns: string[];
  members: LibraryMember[];
}
/** The member open in the session, `made` when it was not open or was out of date. */
export interface LibraryMemberMade {
  doc: number;
  part: string;
  name: string;
  made: boolean;
  files: FamilyMade["files"];
}
/** What fits a hole: the sizes that pass it, the lengths of the screw standard and size, and a proposal of each. */
export interface FastenerFit {
  diameter: number;
  thickness: number;
  /** "through" takes a washer and a nut; "blind" and "threaded" the screw alone. */
  hole: "through" | "blind" | "threaded";
  /** A countersunk hole: the countersink's diameter on the face, and how far the head stands out of it. */
  countersink?: number;
  seat?: number;
  /** Blind or threaded: the deepest the screw may go from the face under its head. */
  reach?: number;
  sizes: string[];
  size: string;
  lengths: number[];
  length: number;
  screws: string[];
}
export interface FastenerInserted {
  components: number[];
  constraints: number[];
  members: string[];
  files: FamilyMade["files"];
}
/** By column, the criterion of Choose Family Member: a value, comparisons joined by && and ||, or Largest(...) and Smallest(...) of them. */
export type FamilyCriteria = Record<string, string>;
export interface FamilyMatch {
  matching: string[];
  /** The member the criteria choose, null when none or several are left. */
  chosen: string | null;
  /** By column, why its criterion cannot be read. */
  problems: Record<string, string>;
}
/** A component that shows a member, in the Family Report. */
export interface FamilyComponent {
  component: number;
  name: string;
  member: string;
  part: string;
  doc: number | null;
  template: string;
  templateName: string;
  templateDoc: number | null;
  criteria: FamilyCriteria;
  /** Of the member's file against its template's table; unknown while the template is not open. */
  state: "current" | "stale" | "orphan" | "missing" | "unknown";
  chosen: string | null;
  /** Whether the criteria still choose the member shown; null without criteria or template. */
  holds: boolean | null;
  message: string;
  /** Part Family Update would make it again or replace it. */
  update: boolean;
}
export interface FamilyUpdated {
  components: FamilyComponent[];
  regenerated: string[];
  replaced: { component: number; name: string; from: string; to: string; criteria: FamilyCriteria }[];
  problems: string[];
  files: FamilyMade["files"];
}

export interface DocumentState {
  /** The family table of a template part. */
  family?: FamilyTable;
  /** Set on a member of a family: edits stay in the session, its file is never written. */
  member?: FamilyMemberOf;
  /** The simulation studies kept with the document, by name. Always sent by the engine. */
  studies?: SimulationStudy[];
  /** The user lights of Studio kept with the document, read by `readLights`. Always sent by the engine. */
  lights?: unknown[];
  /** The floor of Studio kept with the document, read by `readFloor`; null for the default floor. */
  floor?: unknown;
  /** The scene of Studio kept with the document, read by `readStudioScene`; null for a part saved without one. */
  scene?: unknown;
  /** The animation studies kept with the document, by name. Always sent by the engine. */
  animations?: { name: string; fps: number; duration: number; tracks: { expression?: string; part?: string; constraint?: number; from: number; to: number; start: number; duration: number; backAndForth?: boolean; easing?: string }[]; camera?: unknown[]; effects?: unknown[] }[];
  features: Feature[];
  bodies: Body[];
  /** The local materials of the part and its default material. Always sent by the engine for a part. */
  materials?: { local: MaterialRecord[]; part: string | null };
  /** Every visual material the part was given. Always sent by the engine for a part. */
  visualMaterials?: VisualMaterialRecord[];
  hasSolid: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** The measures of the body, or their sums over the bodies. */
  stats?: SolidStats;
  /** The feature the part is rolled back to; 0 when it is not. */
  current: number;
  /** How the part shows and reads lengths, chosen when it is made. Every length sent stays in millimetres. */
  units?: "mm" | "in";
  expressions: Expression[];
  /** Always sent by the engine. */
  interpart?: InterpartReference[];
  /** The work coordinate system. Always sent by the engine. */
  wcs?: Frame;
  /** The groups of features. Always sent by the engine. */
  groups?: FeatureGroup[];
  /** The work layer, the statuses of the other layers and the layers by kind. Always sent by the engine. */
  layers?: LayerSettings;
  /** How each datum CSYS whose display was set is drawn, by feature id; "0" for the absolute CSYS. Always sent by the engine. */
  csysDisplay?: Record<string, CsysDisplaySettings>;
  /** Hide and Show of sketches, datums, curves and images kept with the part, by feature id; a feature absent has no setting. */
  featureVisibility?: Record<string, boolean>;
  /** Edit Object Display on features (sketches, datums, curves, points), by feature id. Always sent by the engine. */
  objectDisplay?: Record<string, ObjectDisplaySettings>;
  /** False once DCS (0) is deleted. Always sent by the engine. */
  absoluteCsys?: boolean;
  /** The views saved under a name with the document, in their order. Always sent by the engine. */
  namedViews?: NamedViewSettings[];
  /** The sheet metal preferences of the part, every value given. Always sent by the engine. */
  sheetMetal?: SheetMetalPreferences;
  /** The view layouts saved under a name with the document, in their order. Always sent by the engine. */
  layouts?: SavedLayoutSettings[];
  /** The selections saved under a name with the document, in their order. Always sent by the engine. */
  selectionSets?: SelectionSet[];
  /** Attributes of the user of the document, by title. Always sent by the engine. */
  userAttributes?: UserAttributes;
  /** The view sections saved under a name with the document, in their order: Sections node. Always sent by the engine. */
  sections?: ViewSectionSettings[];
  /** The analysis objects kept with the part, in their order. Always sent by the engine. */
  analyses?: SavedAnalysis[];
  measurements?: KeptMeasurement[];
  /** The PMI kept with the part, in their order. */
  pmi?: StoredPmi[];
}

/** The annotation plane of a PMI: unit normal towards whoever reads it, unit X axis in it; `yAxis` is normal cross X. */
export interface PmiPlane {
  origin: Vec3;
  normal: Vec3;
  xAxis: Vec3;
  yAxis?: Vec3;
}

export type PmiType = "linear" | "radial" | "angular" | "chamfer" | "thickness" | "arcLength" | "ordinate";
export type PmiMethod = "inferred" | "horizontal" | "vertical" | "pointToPoint" | "radius" | "diameter" | "angular" | "chamfer" | "thickness" | "arcLength";
export type PmiToleranceType = "equalBilateral" | "bilateral" | "unilateralPlus" | "unilateralMinus" | "limitsTwoLines" | "basic";

/** A PMI dimension as the part keeps it: never its value, which is measured each time it is laid out. */
export interface StoredPmiDimension {
  name: string;
  type: PmiType;
  method: PmiMethod;
  refs: AnyMeasureRef[];
  plane: PmiPlane;
  /** Where the text is, in millimetres of the plane from its origin. */
  origin: Vec2;
  tolerance?: { type: PmiToleranceType; upper?: number; lower?: number; precision?: number };
  precision?: number;
  /** The model views that show it. */
  views: string[];
  allViews: boolean;
}

/** A PMI request to `pmi.lay`: `rapid` infers its type; without a plane the plane is inferred, `alternate` taking the next candidates. */
export interface PmiRequest extends Omit<Partial<StoredPmiDimension>, "type" | "refs"> {
  type: PmiType | "rapid";
  refs: AnyMeasureRef[];
  alternate?: number;
  /** Specify Plane: the planar face whose plane the PMI is laid on, in place of `plane` or `alternate`. */
  planeOn?: AnyMeasureRef;
}

/** A PMI measured and laid out on its plane, in millimetres of the plane. */
export interface LaidPmi extends Omit<StoredPmiDimension, "name" | "plane"> {
  name?: string;
  plane: Required<PmiPlane>;
  value: number;
  laid: Omit<LaidDimension, "id" | "view" | "sheet" | "references" | "state"> & { style: { arrowLength: number; arrowAngle: number } };
  /** Every candidate plane; `alternate` the one taken when the plane was inferred, absent when the request gave it. */
  planes?: Required<PmiPlane>[];
  alternate?: number;
}

export type PmiAnnotationType = "datumFeature" | "datumTarget" | "featureControlFrame" | "note" | "surfaceFinish" | "holeCallout";

/** The fields of a frame beyond its first row, of a datum target and of a datum feature symbol's triangle, as a drawing annotation has them. */
export type PmiExtraFields = Pick<AnnotationFields, "unequal" | "cz" | "freeState" | "projected" | "composite" | "segments" | "between" | "around" | "number" | "target" | "area" | "width" | "hatched" | "filled"> & { height?: string };

/** ISO 1302 material removal: any process, removal required, removal prohibited. */
export type SurfaceFinishType = "basic" | "removal" | "noRemoval";

/** A datum of a feature control frame: a letter, typed or of a datum feature symbol, and its material modifier. */
export interface PmiDatumReference {
  letter: string;
  modifier?: "M" | "L";
}

/** A datum feature symbol, a single feature control frame, a note or a surface finish symbol as the part keeps it, its fields those of a drawing annotation. */
export interface StoredPmiAnnotation extends PmiExtraFields {
  name: string;
  type: PmiAnnotationType;
  /** The associated faces (and edges for a note); the leader ends on the first. Empty when attached to a dimension, or for a note without leader. */
  refs: AnyMeasureRef[];
  /** The PMI dimension it is attached to (stacked under, or a feature of size), whose plane it follows. */
  dimension?: string;
  plane: PmiPlane;
  /** The centre of the box of a symbol, the left of the middle of a frame, the top left of a note, the tip of a surface finish symbol, in millimetres of the plane. */
  origin: Vec2;
  /** A note's text, lines separated by a line feed. */
  text?: string;
  /** Where a datum target is put on its face, a point of the model; without it, the middle of the face. */
  at?: Vec3;
  /** A note Parallel to Screen, turned to face the viewer. */
  screen?: boolean;
  symbol?: SurfaceFinishType;
  /** Ra in micrometres, as typed. */
  ra?: string;
  allAround?: boolean;
  lay?: SurfaceLay;
  process?: string;
  /** A surface finish symbol standing on its face, without leader. */
  standing?: boolean;
  letter?: string;
  characteristic?: GeometricCharacteristic;
  zone?: "" | "diameter" | "sphericalDiameter";
  /** The tolerance value of a frame, as typed. */
  tolerance?: string;
  material?: "" | "M" | "L";
  datums?: PmiDatumReference[];
  views: string[];
  allViews: boolean;
}

export type StoredPmi = StoredPmiDimension | StoredPmiAnnotation;

export interface PmiAnnotationRequest extends Omit<Partial<StoredPmiAnnotation>, "type" | "refs"> {
  type: PmiAnnotationType;
  refs: AnyMeasureRef[];
  alternate?: number;
  /** Specify Plane: the planar face whose plane the PMI is laid on, in place of `plane` or `alternate`. */
  planeOn?: AnyMeasureRef;
}

/** A symbol or a frame laid out on its plane: `laid.items` draw it, in millimetres of the plane. */
export interface LaidPmiAnnotation extends Omit<StoredPmiAnnotation, "name" | "plane"> {
  name?: string;
  plane: Required<PmiPlane>;
  /** `pivot`, for a note Parallel to Screen: the point it turns about to face the viewer. */
  laid: { kind: PmiAnnotationType; origin: Vec2; items: FrameItem[]; pivot?: Vec2; /** A hole callout: its lines, written plainly. */ lines?: string[] };
  planes?: Required<PmiPlane>[];
  alternate?: number;
}

/**
 * A PMI kept by the part, laid out; retained, a reference or its dimension gone, as it was last laid out
 * with `retained` the reason; or, never laid out, with the reason it could not be measured.
 */
export type ListedPmi = (LaidPmi & { name: string; error?: undefined; retained?: string }) | (LaidPmiAnnotation & { name: string; error?: undefined; retained?: string }) | (StoredPmi & { error: string; retained?: undefined });

/** A measurement kept by Display Annotation; associative, its terms and leader are measured again by `measurement.list`. */
export interface KeptMeasurement {
  name: string;
  rows: { label: string; text: string; terms?: MeasuredTerms["terms"] }[];
  leader?: { what: string; params: Record<string, unknown>; a: string; b: string };
  lines: number[];
  at: Vec3;
  associative: boolean;
  visible: boolean;
}

/** A kept measurement as it reads now: a row measured again has `value`, one that failed `error`. */
export interface ListedMeasurement extends Omit<KeptMeasurement, "rows" | "leader"> {
  rows: { label: string; text: string; value?: number; error?: string }[];
  error?: string;
}

/** An analysis object as the part keeps it; its settings are the page's, read back with their defaults. */
export interface SavedAnalysis {
  name: string;
  kind: "comb" | "shade" | "reflection" | "draft" | "section" | "continuity" | "deviation";
  refs: AnyMeasureRef[];
  settings: Record<string, unknown>;
  visible: boolean;
}

/**
 * A view section as the part keeps it. The active plane passes through `origin + offset * normal`
 * and the side `normal` points to is cut away; Two Parallel Planes keep the slab `thickness` deep
 * behind it; Box keeps that slab within `size` along `xAxis` and the third axis, centred on
 * `origin`. A colour is "body" or RGB from 0 to 1.
 */
export interface ViewSectionSettings {
  name: string;
  type: "one" | "two" | "box";
  origin: Vec3;
  normal: Vec3;
  xAxis: Vec3;
  offset: number;
  thickness: number;
  size: [number, number];
  cap: { show: boolean; colour: "body" | [number, number, number] };
  curves: { show: boolean; colour: "body" | [number, number, number]; width: number };
  manipulator: boolean;
}

/** A view layout saved under a name: its arrangement (L1 to L9), the standard view in each cell, the Work View, the separators as shares, and the camera of each view. */
export interface SavedLayoutSettings {
  name: string;
  layout: { name: string; views: string[]; work: number; columns: number[]; rows: number[] };
  cameras: { orientation: [number, number, number, number]; centre: Vec3; half: number }[];
}

/** A view saved under a name: its orientation as a quaternion, its centre and its half height in millimetres. */
export interface NamedViewSettings {
  name: string;
  orientation: [number, number, number, number];
  centre: Vec3;
  half: number;
}

/** What was set of the display of a CSYS: `size` and `width` in pixels, `color` from 0 to 255, absent for the default. */
export interface CsysDisplaySettings {
  size?: number;
  width?: number;
  color?: [number, number, number];
  /** The axes ("X") and planes ("XY") of the CSYS that are not drawn. */
  hidden?: string[];
}

/** The status of a layer other than the work layer, which is always selectable. */
export type LayerStatus = "selectable" | "visibleOnly" | "invisible";

/** While `enabled`, a new feature goes on the layer of its kind instead of the work layer. */
export interface LayerDefaults {
  enabled: boolean;
  /** Every feature that is not one of the kinds below. */
  solid: number;
  sketch: number;
  /** Points and curves in space. */
  curve: number;
  /** Datum planes, axes and coordinate systems. */
  datum: number;
}

/** 256 layers, numbered from 1. */
export interface LayerSettings {
  work: number;
  /** The layers that are not selectable, by number written as text; the work layer is never listed. */
  statuses: Record<string, LayerStatus>;
  defaults: LayerDefaults;
}

/** What `wcs.set` places the work coordinate system from: resolved once, kept as numbers. */
export type WcsPlacement = { translation?: Vector; rotation?: Vector } & (
  | { absolute: true }
  | { csys: FeatureRef }
  | { plane: AnyPlaneRef & { orientation?: SketchOrientation; origin?: AnyPointRef } }
  | { points: [AnyPointRef, AnyPointRef, AnyPointRef] }
  | { origin: AnyPointRef; xAxis?: AnyAxisRef; yAxis?: AnyAxisRef }
  | object
);

export interface WireframePoint {
  feature: number;
  at: Vec3;
  ref: FeatureRef;
}

export interface WireframeEdge {
  /** Above every id of a body: `firstEdge` and up, over the curves in order. */
  id: number;
  name: string;
  kind: "line" | "circle" | "other";
  length: number;
  start: Vec3;
  end: Vec3;
  /** A circular edge. */
  center?: Vec3;
  radius?: number;
  axis?: Vec3;
  /** Its polyline: that run of vertices in `positions`. Only from `tessellateWireframe`. */
  first?: number;
  count?: number;
  ref: { type: "edge"; curve: number; name: string };
}

export interface WireframeVertex {
  id: number;
  name: string;
  at: Vec3;
  ref: { type: "vertex"; curve: number; name: string };
}

export interface WireframeCurve {
  feature: number;
  type: ReferenceFeatureType;
  length: number;
  closed: boolean;
  /** The plane of a curve that lies in one. */
  frame?: Frame;
  edges: WireframeEdge[];
  vertices: WireframeVertex[];
  ref: { type: "curve"; id: number };
}

/** Everything a part holds besides its bodies, for display and picking. Each `ref` is the reference to send back. */
export interface Wireframe {
  points: WireframePoint[];
  curves: WireframeCurve[];
  /** `extent` suggests what to draw, in the coordinates of the frame: origin + u x + v y. */
  planes: { feature: number; frame: Frame; extent: { min: Vec2; max: Vec2 }; ref: FeatureRef }[];
  /** `extent`: from and to along the direction, from the point. */
  axes: { feature: number; point: Vec3; direction: Vec3; extent: Vec2; ref: FeatureRef }[];
  systems: { feature: number; origin: Vec3; x: Vec3; y: Vec3; z: Vec3; ref: FeatureRef }[];
  wcs: Frame;
  firstEdge: number;
  firstVertex: number;
}

/** A wireframe with the polylines of its curves: 3 numbers per vertex, each edge saying where its run is. */
export interface WireframeMesh extends Wireframe {
  positions: Float32Array;
}

/** A point of an edge, `normal` towards its centre of curvature, null where straight. */
export interface CurvatureSample {
  point: Vec3;
  normal: Vec3;
  curvature: number;
}

/** Principal curvatures are positive where a face bends away from its outward normal, negative towards it. */
/**
 * How the two faces of an edge meet at a point of it: `gap` in mm, `angle` in degrees between their outward
 * normals, and the curvatures of the first and the second face, `sectional` being the one across the edge.
 */
export interface ContinuitySample {
  point: Vec3;
  /** The mean outward normal of the two faces. */
  normal: Vec3;
  gap: number;
  angle: number;
  sectional: [number, number];
  gaussian: [number, number];
  mean: [number, number];
  absolute: [number, number];
}

export type CurvatureAnalysis =
  | { kind: "edge"; samples: CurvatureSample[] }
  | { kind: "continuity"; edges: { edge: string; samples: ContinuitySample[] }[] }
  /** Signed when the reference is faces or a plane: positive on the side its outward normal points to. */
  | { kind: "deviation"; positions: number[]; triangles: number[]; distances: number[]; signed: boolean }
  | { kind: "sections"; sections: CurvatureSample[][] }
  | { kind: "face"; positions: number[]; normals: number[]; triangles: number[]; gaussian: number[]; mean: number[]; minimum: number[]; maximum: number[] };

/** What a measurement is taken on, points, curves and datums included. */
export type AnyMeasureRef =
  | MeasureRef
  | (EdgeRef & { at: PlaceOnCurve })
  | PlacedPoint
  | CurveEdgeRef
  | CurveVertexRef
  | { type: "curve"; id: number }
  | (FeatureRef & { edge?: string; vertex?: string })
  | { type: "datum"; name: DatumName | AxisName }
  | { type: "axis"; of: AnyMeasureRef };

/** The axis of a face of revolution or of a circular or straight edge; a sphere gives its centre instead. */
export type MeasuredAxisGeometry = { point: Vec3; direction: Vec3 } | { centre: Vec3 };

export interface SketchRegion {
  curves: number[];
  point: Vec2;
  area: number;
}

export interface DistanceMeasure {
  distance: number;
  pointA: Vec3;
  pointB: Vec3;
}

/** Every measure between two sides, each one object or a set measured as one. */
export interface BetweenMeasure {
  minimum: DistanceMeasure;
  /** Absent where a side has no bounds. */
  maximum?: DistanceMeasure;
  /** Along `direction` (unit): the least gap between the extents of the two sides, 0 where they overlap. */
  projected?: DistanceMeasure & { direction: Vec3 };
  /** Between the centres of circular edges and spheres, or the axes of cylinders and cones. */
  centre?: DistanceMeasure;
  /** `outer` is absent when the directions are parallel or opposite: no wedge lies between them. */
  angle?: { inner: number; outer?: number };
  /** Why a maximum or projected distance is absent: it could not be measured. */
  notes?: string[];
}

/** What a measured expression sums: for each term, the result at JSON pointer `key` of the measure request `what` with `params`. */
export interface MeasuredTerms {
  terms: { what: "between" | "length" | "area" | "radius" | "body"; params: Record<string, unknown>; key: string }[];
  /** Measured on the part as its last feature leaves it now, whatever features follow. */
  fixed?: boolean;
}

/** The mass properties of several bodies together; `centroid` is their centre of mass. */
export type BodiesMeasure = Pick<BodyMeasure, "volume" | "area" | "centroid" | "density" | "mass" | "principalMoments" | "principalAxes" | "radiiOfGyration" | "inertia" | "inertiaAtOrigin"> & { bodies: number };

export interface BodyMeasure {
  volume: number;
  area: number;
  centroid: Vec3;
  density: number;
  mass: number;
  /** About the centroid, in increasing order. */
  principalMoments: Vec3;
  kind: BodyKind | "facet" | "set" | "assembly";
  /** The unit axis of each principal moment. */
  principalAxes: [Vec3, Vec3, Vec3];
  /** The square root of each principal moment over the mass. */
  radiiOfGyration: Vec3;
  /** About the centroid, along the axes of the world: moments on the diagonal, products of inertia, negated, off it. */
  inertia: [Vec3, Vec3, Vec3];
  /** The same about the origin of the world. */
  inertiaAtOrigin: [Vec3, Vec3, Vec3];
  /** The material of the body, when it has one. */
  material?: string;
  materialSource?: "body" | "part";
  densitySource: "material" | "body" | "given" | "default";
  /** Several bodies measured as one: each one's share, and the centre of mass of the set. */
  each?: { body: BodyName; volume: number; area: number; mass: number; densitySource: BodyMeasure["densitySource"] }[];
  centerOfMass?: Vec3;
  /** A facet body: its triangles, whether they close (if not, volume and mass are 0, not measured), its box. */
  triangles?: number;
  closed?: boolean;
  box?: [Vec3, Vec3];
}

/** Names indexed by id - 1, over all the bodies. */
/** What a selection set keeps of an object: a face, an edge or a body by its name, a feature by its id, a component by its path. */
export type SelectionSetMember = { kind: "face" | "edge" | "body"; name: string } | { kind: "feature"; id: number } | { kind: "component"; path: number[] };
export interface SelectionSet {
  name: string;
  members: SelectionSetMember[];
}

export interface EntityNames {
  faces: string[];
  edges: string[];
  vertices: string[];
  bodies: BodyRange[];
}

export interface SolveResult {
  sketch: { entities: SketchEntity[]; constraints: SketchConstraint[] };
  solved: boolean;
  dof: number;
  failed: number[];
  redundant: number[];
  /** Absent when the solve was asked without it. */
  status?: SketchStatus;
}

/** One document of a saved session: `content` is what `doc.save` gives. */
export interface SavedDocument {
  doc: number;
  content: string;
  undo?: unknown[];
  redo?: unknown[];
  /** The imported files `undo` and `redo` name by key instead of repeating them. */
  contents?: Record<string, string>;
  /** Every key of `contents`, including those left out of the answer because the page holds them. */
  contentKeys?: string[];
  /** The facets kept for the contents of its undo and redo, `[model, key]`: texts it can do without. */
  facets?: [string, string][];
  contentsVersion?: number;
  /** The revision of the document this was written at. */
  revision?: number;
  saved?: boolean;
  /** Written at the revision the caller said it holds: nothing else is given. */
  unchanged?: boolean;
}

/** A part or assembly file whose imported files are named by key; see `EngineClient.savePooled`. */
export interface PooledSave {
  content: string;
  contents: Map<string, string>;
  /** The keys the content names. */
  keys: string[];
  sent: string[];
}

/** Everything needed to bring the documents of a session back after the engine was restarted. */
/**
 * A part an opening with the structure only left unloaded, whose file content the engine keeps so that a save
 * writes it through; without `content` it is named but not held, and a save that would leave it out is refused.
 */
export interface SavedCarriedPart {
  part: string;
  name: string;
  content?: string;
  contentKeys?: string[];
  contents?: Record<string, string>;
}

export interface SavedSession {
  documents: SavedDocument[];
  nextDocument: number;
  carried?: SavedCarriedPart[];
}

export interface Mesh {
  /** Triplets: face id, first index, index count. */
  faceRanges: Uint32Array;
  /** Triplets: edge id, first vertex, vertex count. */
  edgeRanges: Uint32Array;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  edgePositions: Float32Array;
  /** For each body: first face id, face count, first edge id, edge count. */
  bodyRanges: Uint32Array;
}

// Assemblies: see "Assemblies" in protocol/README.md.

/** Where the origin of a part is and the unit vectors of its axes, in what holds it. */
export interface Placement {
  origin: Vec3;
  x: Vec3;
  y: Vec3;
  z: Vec3;
}

/** A placement as a request may give it: axes left out are the world's, `z` is x cross y unless given. */
export type PlacementInput = { origin?: Vec3; x?: Vec3; y?: Vec3; z?: Vec3; normal?: Vec3 } | { matrix: number[] };

/** Component ids from the assembly down; empty for the assembly itself. */
export type ComponentPath = number[];

export type ReferenceSetName = "model" | "entire" | "empty";
/** What a request may name: an automatic set, `maintain` (keep the current one), or a set of the part by name or id. */
export type ReferenceSetChoice = ReferenceSetName | "entirePart" | "maintain" | string | number;

/** Geometry of an occurrence in its persistent form; without `ref`, the whole component. */
export interface OccurrenceRef {
  occurrence: ComponentPath;
  ref?: AnyMeasureRef;
}

/** Any form a reference to geometry takes in an assembly; a plain reference is geometry of the assembly itself. */
export type AssemblyRef = OccurrenceRef | AnyMeasureRef | { type: "face" | "edge" | "vertex"; assemblyId: number } | { type: "edge"; assemblyId: number; at: PlaceOnCurve };

export type ComponentPosition = "fixed" | "fullyConstrained" | "partiallyConstrained" | "unconstrained" | "suppressed";

/** What the constraints leave a component: unit vectors it can be translated along, axes it can be turned about. */
export interface ComponentFreedom {
  count: number;
  translations: Vec3[];
  rotations: { axis: Vec3; point: Vec3 }[];
}

/** A display override of an occurrence: each setting given, or null to take it away. */
/** The colour and translucency of faces of one occurrence, by face name of its part. */
export type OccurrenceFaceDisplay = Record<string, { color?: Vec3; translucency?: number }>;

export interface OccurrenceDisplay {
  color?: Vec3;
  translucency?: number;
  font?: LineFont;
  width?: number;
  visualMaterial?: VisualMaterialRecord;
  faceDisplay?: OccurrenceFaceDisplay;
}

export interface AssemblyComponent {
  id: number;
  path: ComponentPath;
  /** The identity of its part. */
  part: string;
  partName: string;
  name: string;
  /** The document of its part; 0 when it is not loaded. */
  doc: number;
  loaded: boolean;
  /** Those of its part, when it is loaded. */
  units?: "mm" | "in";
  /** In the assembly that holds the component. */
  transform: Placement;
  /** The same as sixteen numbers, column by column. */
  matrix: number[];
  /** `model`, `entire`, `empty`, or the name of a set of its part (then `referenceSetId` gives its id). */
  referenceSet: string;
  referenceSetId?: number;
  /** Placed and suppressed by each arrangement of its assembly rather than once for all. */
  individuallyPositioned?: boolean;
  /** For a subassembly: the arrangement of its part it shows, and the one chosen when it is not the part's default. */
  usedArrangement?: number;
  arrangement?: number;
  suppressed: boolean;
  visible: boolean;
  /** The component pattern it is an instance of. */
  pattern?: number;
  /** Left out of parts lists. */
  referenceOnly?: boolean;
  /** Its own attributes of the user, by title. */
  attributes?: UserAttributes;
  /** Those of its part, when the part is loaded. */
  partAttributes?: UserAttributes;
  /** Drawn whole in the section views of a drawing that do not say otherwise. */
  nonSectioned?: boolean;
  /** On a member chosen by criteria: the criteria kept, by column. */
  criteria?: FamilyCriteria;
  /** Values of its own for expressions of its part, each formula read in the assembly that holds it. */
  deform?: DeformValue[];
  /** With `deform`: empty when the component shows its part with those values, otherwise why it shows the part as it is. */
  deformError?: string;
  /** How this assembly draws the component and everything under it, over the colours of its part: `[r, g, b]` from 0 to 1. */
  color?: Vec3;
  /** Above 0 up to 100. */
  translucency?: number;
  /** The line font and width (millimetres) of its edges, over those of its part. */
  font?: LineFont;
  width?: number;
  /** Drawn over every look of its part, the colour above it. */
  visualMaterial?: VisualMaterialRecord;
  /** Below the first level: the display override the displayed assembly keeps for this occurrence, over those of its subassemblies. */
  occurrenceDisplay?: OccurrenceDisplay;
  faceDisplay?: OccurrenceFaceDisplay;
  bodies: number;
  /** The components of its part. */
  children: AssemblyComponent[];
  /** The three below: components of the assembly itself, and those of a subassembly that is the work part (its freedoms in the displayed assembly). */
  position?: ComponentPosition;
  /** One of its constraints is conflicting or lost. */
  error?: boolean;
  dof?: ComponentFreedom;
}

/** Bodies of a document written into an STL file where `matrix` puts them; `bodies`, indices in its order, null for all. */
export interface StlPlacement {
  doc: number;
  matrix: number[];
  bodies: number[] | null;
}

/** A part to draw once more: its mesh, placed by `matrix`. */
export interface AssemblyOccurrence {
  path: ComponentPath;
  part: string;
  doc: number;
  /** Bodies of its part, by name, the displayed assembly hides in this occurrence alone. */
  hiddenBodies?: string[];
  /** In the coordinates of the assembly: sixteen numbers, column by column. */
  matrix: number[];
  visible: boolean;
  /** The narrowest of the path: a set of the part counts as `entire`, narrowed by `bodies` and `features`. */
  referenceSet: ReferenceSetName;
  /** Indices, in the order of the part's `bodyRanges`, of the bodies to draw. */
  bodies?: number[];
  /** Datum, point, curve and sketch features to draw; null for all of them. */
  features?: number[] | null;
  /** The ids of the assembly for this occurrence run from base + 1 to base + count. */
  faceBase: number;
  edgeBase: number;
  vertexBase: number;
  faceCount: number;
  edgeCount: number;
  vertexCount: number;
}

/** A part to tessellate once, whatever the number of its occurrences; again when `revision` changes. */
export interface AssemblyPart {
  part: string;
  doc: number;
  name: string;
  revision: number;
  bodies: number;
  occurrences: number;
  /** Whether a file holds the part as it is. */
  saved?: boolean;
  /** A member of a family changed in the session: Save never writes it. */
  memberEdited?: boolean;
  /** Expressions of other parts it reads and geometry it links from other parts, an unlinked link included. */
  links?: number;
  /** Why an expression of another part or a linked geometry holds a value read before; an unlinked link is never out of date. */
  outOfDate?: string[];
  /** Lightweight: drawn, counted and picked from its saved facets, its exact bodies built when something needs them. */
  loadState?: "lightweight" | "exact";
  /** A copy of the part of that document, made for deformed components: read only, never saved. */
  deformedFrom?: number;
}

/** A value a deformed component gives an expression of its part: a number, or a formula of the assembly. */
export interface DeformValue {
  name: string;
  formula: string;
}

export type AssemblyConstraintType = "fix" | "touchAlign" | "concentric" | "distance" | "parallel" | "perpendicular" | "angle" | "fit" | "alignLock" | "bond" | "center";
export type TouchAlignOrientation = "preferTouch" | "touch" | "align" | "inferCenterAxis";
export type AssemblyConstraintStatus = "solved" | "redundant" | "conflicting" | "lost" | "inactive" | "suppressed";

/** What a request gives to make a constraint. Fields the engine does not know are stored and returned untouched. */
export interface AssemblyConstraintInput {
  type: AssemblyConstraintType;
  a: AssemblyRef;
  /** Not for a `fix`. */
  b?: AssemblyRef;
  /** `touchAlign`. */
  orientation?: TouchAlignOrientation;
  /** `distance`, and `angle` in degrees: a number or a formula of the assembly. */
  value?: Value;
  /** Whether the two directions point the same way; read from where the components are when left out. */
  aligned?: boolean;
  /** `distance`: the other side. */
  flip?: boolean;
  name?: string;
  [extra: string]: unknown;
}

/** A constraint as the assembly stores it, with what the last solve said of it. */
export interface AssemblyConstraint {
  id: number;
  type: AssemblyConstraintType;
  a: OccurrenceRef;
  b?: OccurrenceRef;
  orientation?: TouchAlignOrientation;
  value?: Value;
  aligned?: boolean;
  flip?: boolean;
  name?: string;
  suppressed: boolean;
  status: AssemblyConstraintStatus;
  /** Why, in plain words, when the status is not `solved`. */
  message: string;
  [extra: string]: unknown;
}

export interface AssemblyState {
  /** The tree of components. */
  components: AssemblyComponent[];
  constraints: AssemblyConstraint[];
  /** Everything to draw, the assembly itself first. */
  occurrences: AssemblyOccurrence[];
  parts: AssemblyPart[];
  counts: { components: number; occurrences: number; parts: number; unloaded: number; suppressed: number };
  /** No constraint is conflicting or lost. */
  solved: boolean;
  /** The freedoms left to the assembly as a whole. */
  dof: number;
  timedOut: boolean;
}

// Added on 2026-10-14, beside the types above, which are unchanged: what the engine now also says and takes.

/** `notConverged`: no position found and nothing shown to be impossible. See "Status" in the protocol. */
export type AssemblyConstraintStatusNow = AssemblyConstraintStatus | "notConverged";
/** `notAnalysed`: the freedoms were not worked out; the component then has no `dof`. */
export type ComponentPositionNow = ComponentPosition | "notAnalysed";
export type AssemblyConstraintTypeNow = AssemblyConstraintType | "center";
export type CenterSubtype = "1to2" | "2to1" | "2to2";
export type AssemblyOutcome = "solved" | "conflicting" | "notConverged" | "lost";

/** What `assembly.state` and `assembly.solve` carry beside the fields of `AssemblyState`. */
export interface AssemblyDiagnosis {
  /** Why the assembly is not solved, the gravest reason first. */
  outcome: AssemblyOutcome;
  /** Whether freedoms and redundancy were worked out. When false, `dof` of the state is null. */
  analysed: boolean;
  notAnalysed?: "time" | "size";
  /** False when nothing is fixed, so that the whole assembly can still move. */
  grounded: boolean;
  /** Plain sentences to show: nothing fixed, analysis left out. */
  notices: string[];
  /** How many times the assembly was solved again since it was opened. */
  solves: number;
}

/** The state as the engine gives it now: `dof` may be null, statuses and positions have one more value each. */
export type AssemblyStateNow = Omit<AssemblyState, "dof"> & AssemblyDiagnosis & { dof: number | null };

/** A Center (`a`, `a2`, `b`, `b2` by its subtype) or an Orient Angle (`axis`, then `a` and `b`; `value` signed). */
export interface AssemblyConstraintInputNow extends Omit<AssemblyConstraintInput, "type"> {
  type: AssemblyConstraintTypeNow;
  /** `center`: which side has two objects. `angle`: `orient` for Orient Angle, about `axis`. */
  subtype?: CenterSubtype | "3d" | "orient";
  a2?: AssemblyRef;
  b2?: AssemblyRef;
  axis?: AssemblyRef;
  /** `distance` to a round face: taken inside it (a pin in its hole). Read from the positions when left out. */
  inside?: boolean;
  /** `distance` between two axes: kept parallel. Read from the positions when left out. */
  parallel?: boolean;
}

export interface ConstraintOutcomeNow {
  id: number;
  status: AssemblyConstraintStatusNow;
  message: string;
  /** The document of the work part, when it is a subassembly and the constraint went to it. */
  assembly?: number;
}

/**
 * What went wrong opening a file: a feature that could not be rebuilt, or a drawing view whose frozen
 * geometry could not be read (it shows the part as it is, out of date; `view` is null when none could be).
 */
export type LoadProblem =
  | { doc: number; part: string; feature: number; type: string; message: string }
  | { doc: number; part: string; type: "keptView"; view: number | null; message: string };

/** What `session.restore` gives. */
export interface RestoredSession {
  documents: number[];
  problems: LoadProblem[];
}

export interface OpenedFile {
  doc: number;
  documents: number[];
  /** The open documents that the parts of the file took the place of (`replace`). */
  replaced: number[];
  problems: LoadProblem[];
}

/** What `doc.importStep` did: a feature added to the part, or an assembly opened with its parts. */
export type ImportedStep =
  | { assembly: false; id: number; /** One feature for each solid, the first `id`. */ features?: number[]; structureNotRead?: string; warnings?: string[]; pmi?: ImportedPmi }
  | (OpenedFile & { assembly: true; counts: { parts: number; assemblies: number; empty: number }; pmi?: ImportedPmi });

/** What `sketch.readDxf` gives: sketch entities in millimetres with ids from 1, and what the file held besides. */
export interface DxfSketch {
  entities: SketchEntity[];
  layers: { name: string; curves: number }[];
  units: string;
  unitLength: number;
  loops: number;
  openEnds: number;
  skipped: Record<string, number>;
  approximated: number;
}

/** The semantic PMI of a STEP file: those kept in the part, and those whose meaning it does not keep. */
export interface ImportedPmi {
  read: number;
  skipped: number;
}

/** What `evaluate.point`, `evaluate.axis` and `evaluate.plane` take: a reference, or the parameters a feature would be made with. */
export type EvaluateSource<Reference> = { reference: Reference } | { feature: Record<string, unknown> };

/** What `doc.state` adds since parts have an identity; `assembly` when the part holds components or constraints. */
export interface PartDocumentState extends DocumentState {
  part: { id: string; name: string };
  revision: number;
  /** A file holds the part as it is: no change since it was opened from one or saved to one. */
  saved?: boolean;
  /** A member of a family changed in the session: Save never writes it. */
  memberEdited?: boolean;
  assembly?: AssemblyState;
  /** Its sheets and views, when the part holds a drawing. */
  drawing?: DrawingState;
}

/** The part of a component: an open document, the content of a file, or a new empty part. */
export type ComponentSource = number | { doc: number } | { content: string; name?: string } | { new: true; name?: string; units?: "in" };

/** A point or a direction of a motion: numbers, or a reference that has one. */
export type MotionPoint = Vec3 | AssemblyRef;

export type ComponentMotion =
  | { type: "distance"; vector: MotionPoint; distance: number }
  | { type: "angle"; axis: { point?: MotionPoint; direction: MotionPoint } | AssemblyRef; angle: number }
  | { type: "pointToPoint"; from: MotionPoint; to: MotionPoint }
  | { type: "delta"; delta: Vec3; relativeTo?: "absolute" | "wcs" }
  | { type: "threePoints"; vector: MotionPoint; pivot: MotionPoint; start: MotionPoint; end: MotionPoint }
  | { type: "alignAxis"; from: MotionPoint; to: MotionPoint; pivot?: MotionPoint }
  | { type: "csysToCsys"; from: PlacementInput | AssemblyRef; to: PlacementInput | AssemblyRef };

export type CollisionAction = "none" | "highlight" | "stop";

export interface MoveOptions {
  copies?: number;
  collision?: CollisionAction;
}

/** What `component.move` gives: where the components moved or the copies made are, and what the move ran into. */
export interface MoveOutcome {
  components: PlacedComponent[];
  copies?: number[];
  collisions?: number[];
  /** Stop Before Collision: the share of the motion made, 0 to 1. */
  stopped?: number;
}

export interface PlacedComponent {
  id: number;
  transform: Placement;
  matrix: number[];
}

export interface ConstraintOutcome {
  id: number;
  status: AssemblyConstraintStatus;
  message: string;
  /** The document of the work part, when it is a subassembly and the constraint went to it. */
  assembly?: number;
}

export interface DragResult {
  /** Where every component of the assembly would be. */
  components: PlacedComponent[];
  solved: boolean;
  timedOut: boolean;
}

/** What an id of the assembly designates. */
export interface AssemblyPick {
  occurrence: ComponentPath;
  ref: AnyMeasureRef;
  /** The document of the part, and the id of the entity there. */
  doc: number;
  id: number;
}

export interface InterferencePair {
  a: ComponentPath;
  b: ComponentPath;
  type: "hard" | "contained" | "touching" | "soft" | "clear";
  /** Of what the two have in common. */
  volume: number;
  distance: number;
  pointA?: Vec3;
  pointB?: Vec3;
  /** Which bodies of the interference mesh are those of this pair. */
  bodies?: number[];
}

export interface ClearanceResult {
  /** The pairs that are not clear. */
  pairs: InterferencePair[];
  checked: number;
  /** Pairs settled by their boxes alone. */
  apart: number;
  candidates: number;
  /** False when the time allowed ran out: `unchecked` lists the pairs left. */
  complete: boolean;
  unchecked: [ComponentPath, ComponentPath][];
  /** Components whose part is not loaded: nothing of them was looked at. */
  unloaded?: ComponentPath[];
  clearance: number;
  keptBodies: number;
  /** Pairs an exception left out, or allowed to touch and found touching. */
  excepted?: number;
}

/** A pair Assembly Clearance leaves out (`ignore`), or reports only when it does more than touch. */
export interface ClearanceException {
  a: ComponentPath;
  b: ComponentPath;
  allow: "ignore" | "touching";
}

/** What `session.links` says of a reference a part holds to another part. */
export type InterpartLinkState = "upToDate" | "outOfDate" | "broken" | "notLoaded" | "unlinked";

interface InterpartLinkBase {
  /** The part holding the reference. */
  doc: number;
  part: string;
  source: string;
  sourceLoaded: boolean;
  state: InterpartLinkState;
  message: string;
}

export type InterpartLink =
  | (InterpartLinkBase & { kind: "geometry"; feature: number; object: string; fixed: boolean; suppressed: boolean })
  | (InterpartLinkBase & { kind: "expression"; expression: string; holders: string[]; token: string; /** In millimetres to the power `length`. */ value: number; length: number });

/** Mass, centre and inertia of every body under a component, or of a whole assembly. */
export interface AssemblyBodyMeasure extends Omit<BodyMeasure, "kind" | "material" | "bodies"> {
  kind: "assembly";
  bodies: number;
}

// Added on 2026-10-14, second batch, beside the types above: work in context, links, patterns, mirrors, explosions.

/** The part a displayed assembly sends its features to; `occurrence` is empty for the assembly itself. */
export interface WorkPart {
  occurrence: ComponentPath;
  doc: number;
  part: string;
  /** Where the work part is in the assembly: results of calls sent to it are in its coordinates. */
  matrix: number[];
  /** The path of a work part that is no longer shown: the next call meant for it is refused, then it is forgotten. */
  lost?: ComponentPath;
}

/** A component of the tree as the engine gives it now: an instance of a pattern says which. */
export type AssemblyComponentNow = AssemblyComponent & { pattern?: number };

export type ComponentPatternLayout = "linear" | "circular" | "reference";

/** One direction of a linear pattern of components: numbers in the assembly, or a line, an axis or a planar face. */
export interface ComponentPatternDirection {
  direction: Vec3 | AssemblyRef;
  count: Value;
  pitch?: Value;
  spacing?: "countAndPitch" | "countAndSpan";
  span?: Value;
  reverse?: boolean;
}

export interface ComponentPatternInput {
  /** An id of the assembly the pattern is made in, or the path of the seed in the displayed assembly when the work part is a subassembly. */
  seed: number | ComponentPath;
  layout: ComponentPatternLayout;
  direction1?: ComponentPatternDirection;
  direction2?: ComponentPatternDirection;
  /** `circular`. */
  axis?: { point?: Vec3; direction: Vec3 } | AssemblyRef;
  angular?: { count: Value; pitch?: Value; spacing?: "countAndPitch" | "countAndSpan"; span?: Value };
  /** `reference`: a pattern feature of the part of an occurrence, whose instances the components follow. */
  reference?: { occurrence: ComponentPath; feature: number };
  /** A pattern made before, or a mirror, carried whole: the seed is one of its components, and every one of them is repeated. */
  of?: number;
  name?: string;
}

/** A source of a mirror of components: a component alone, or a pattern whole, with how each part it shows is mirrored, by part identity. */
export interface MirrorSource {
  component?: number;
  pattern?: number;
  hands: Record<string, { type: MirrorType; part?: string; partName?: string }>;
}

/**
 * Patterns and mirrors of components, in the order they are followed. A mirror (`layout` mirror) has
 * `sources` and `plane` and no seed; its instances are the copies.
 */
export interface ComponentPattern extends Omit<ComponentPatternInput, "layout"> {
  layout: ComponentPatternLayout | "mirror";
  sources?: MirrorSource[];
  id: number;
  instances: { label: string; index?: [number, number]; component: number }[];
  /** Ids of instances a smaller count took away, by label: given back when their place returns. */
  retired?: Record<string, number>;
  /** The ids of the instances. */
  components: number[];
  /** Why the pattern cannot be followed now; empty when it is. */
  error: string;
}

export interface ExplosionSummary {
  id: number;
  name: string;
  /** How many components it draws elsewhere, and how many tracelines it has. */
  offsets: number;
  tracelines: number;
}

/** Where an explosion draws each occurrence, in the order of `occurrences` of the state. */
export interface Explosion {
  id: number;
  name: string;
  offsets: { occurrence: ComponentPath; transform: Placement }[];
  occurrences: { path: ComponentPath; matrix: number[] }[];
  /** From where the component is to where it is drawn. */
  tracelines: { id: number; occurrence: ComponentPath; points: [Vec3, Vec3] }[];
}

/** The state of an assembly with what work in context adds to it. */
export interface AssemblyStateInContext extends Omit<AssemblyStateNow, "components"> {
  components: AssemblyComponentNow[];
  workPart: WorkPart;
  patterns: ComponentPattern[];
  explosions: ExplosionSummary[];
}

export interface NewComponentOptions {
  /** Of the new part; `componentName` of the component, the part's by default. */
  name?: string;
  componentName?: string;
  transform?: PlacementInput;
  /** Where it is placed without a transform: the WCS of the assembly (the default) or its origin. */
  origin?: "wcs" | "absolute";
  referenceSet?: ReferenceSetName;
  /** Bodies of the assembly moved into the new part, without their history. */
  bodies?: string[];
  deleteOriginal?: boolean;
}

export interface NewComponentResult {
  id: number;
  doc: number;
  part: string;
  /** The copies of the bodies in the new part. */
  features: number[];
  /** The `deleteBody` feature of the assembly; 0 without one. */
  deleted: number;
  /** The document of the work part, when it is a subassembly and the component went to it. */
  assembly?: number;
}

export type MirrorType = "reuse" | "associative" | "nonAssociative" | "exclude";

export interface MirroredComponent {
  source: number;
  component: number;
  type: MirrorType;
  doc: number;
  part: string;
}

/** What a component would be mirrored as by default: `type` for a part that can be mirrored, `refused` otherwise. */
export interface MirrorSetupRow {
  component: number;
  symmetric?: boolean;
  type?: "reuse" | "associative";
  /** The name of the part, which a new part takes after the prefix, and that name with the prefix sent. */
  partName?: string;
  name?: string;
  refused?: string;
}

export type WaveLinkKind = "body" | "mirrorBody" | "face" | "curve" | "sketch" | "datum" | "point";

/** What a request gives to make a geometry link; `assembly` and `from` when the part is not the work part. */
export interface WaveLinkInput {
  kind: WaveLinkKind;
  source: AssemblyRef;
  /** `mirrorBody`: a planar face or datum plane of an occurrence, or a frame in the assembly. */
  plane?: AssemblyRef | { type: "frame"; frame: Frame };
  fixed?: boolean;
  associative?: boolean;
  positionIndependent?: boolean;
  assembly?: number;
  from?: ComponentPath;
}

/** `info.link` of a `waveLink` feature. */
export interface WaveLinkInfo {
  state: "upToDate" | "notLoaded" | "broken" | "unlinked";
  kind: WaveLinkKind;
  fixed: boolean;
  message: string;
  source: { assembly?: string; from?: ComponentPath; to?: ComponentPath; part?: string; ref?: unknown; timestamp?: number };
}

// Added on 2026-10-15: arrangements and reference sets. See "Arrangements" and "Reference sets" in the protocol.

export interface Arrangement {
  id: number;
  name: string;
  active: boolean;
  default: boolean;
}

/** A set defined in a part: bodies by name, datum, point, curve and sketch features, and components for a subassembly. */
export interface ReferenceSet {
  id: number;
  name: string;
  bodies: string[];
  features: number[];
  components: number[];
  /** New components of the part join it. */
  autoComponents: boolean;
}

/** What Model leaves out of the part, so that bodies and components made later join it. */
export interface ModelSet {
  bodiesOut: string[];
  componentsOut: number[];
}

/** What `assembly.state` carries about them. */
export interface ArrangementsAndSets {
  arrangements: Arrangement[];
  activeArrangement: number;
  defaultArrangement: number;
  referenceSets: ReferenceSet[];
  currentReferenceSet: number | null;
  modelSet: ModelSet;
}

export interface ReferenceSetMembers {
  bodies?: string[];
  features?: number[];
  components?: number[];
}

export interface ReferenceSetChanges extends ReferenceSetMembers {
  name?: string;
  autoComponents?: boolean;
  add?: ReferenceSetMembers;
  remove?: ReferenceSetMembers;
}

// --- drawings -----------------------------------------------------------------------------

export type StandardSheetSize = "A0" | "A1" | "A2" | "A3" | "A4";
export type ProjectionAngle = "first" | "third";
export type ViewSide = "right" | "left" | "above" | "below";
/** A standard view name, or the direction the eye looks along and the up of the sheet. */
export type ViewOrientation = string | { direction: Vec3; up: Vec3 };

export interface DrawingSheet {
  id: number;
  name: string;
  size: StandardSheetSize | { width: number; height: number };
  orientation?: "landscape" | "portrait";
  scale: number;
  projection: ProjectionAngle;
  /** In millimetres, whatever the size was given as. */
  width: number;
  height: number;
  /** The frame settings that differ from their defaults. */
  borders?: Partial<SheetBorders>;
  /** The unit its dimensions are written in; absent, millimetres. */
  units?: "in";
  /** Where its dimensions write the other unit by default; absent, nowhere. */
  dual?: DualPlacement;
}

/** Where a dual dimension writes its secondary unit, in brackets. */
export type DualPlacement = "after" | "below" | "above";

/** Borders and Zones for one sheet: ISO 5457 by default, trimming marks off. */
export interface SheetBorders {
  zones: boolean;
  /** Millimetres, 10 to 500. */
  zoneSize: number;
  centringMarks: boolean;
  trimmingMarks: boolean;
  sizeInBorder: boolean;
  titleBlock: boolean;
}

/** One element of the frame of a sheet, in sheet millimetres, y up. */
export type FrameItem =
  | { kind: "line" | "polyline" | "arrow" | "fill"; layer: string; width: number; points: Vec2[]; closed: boolean; dash?: "dashed" | "chain"; color?: string; rings?: number[] }
  | { kind: "arc" | "ellipse"; layer: string; width: number; center: Vec2; radius: number; minor: number; rotation: number; startAngle: number; endAngle: number; dash?: "dashed" | "chain"; color?: string }
  /** `height` is that of the capitals; `fontSize` the em that gives it in osifont. */
  | { kind: "text"; layer: string; text: string; at: Vec2; height: number; fontSize: number; angle: number; anchor: "start" | "middle" | "end" };

/** What `sheet.frame` gives: the border, zones, marks and title block exactly as the exports write them. */
export interface SheetFrameList {
  width: number;
  height: number;
  /** The em of osifont over the height of its capitals. */
  emPerCap: number;
  items: FrameItem[];
}

export type TitleBlockOrigin = "model" | "sheet" | "system" | "preference" | "typed";

export interface TitleBlockField {
  key: string;
  /** In the language of the drawing. */
  label: string;
  value: string;
  origin: TitleBlockOrigin;
  /** Where the value comes from when nothing is typed. */
  default: TitleBlockOrigin;
  editable: boolean;
}

export interface TitleBlockInfo {
  language: string;
  fields: TitleBlockField[];
}

export interface DrawingViewOptions {
  /** Hidden lines drawn thin and dashed (ISO 128 type 02); invisible when false. */
  hidden: boolean;
  /** Smooth (tangent) edges drawn. */
  smooth: boolean;
  /** Absent: the default of the type of view, on for a section view, off otherwise. */
  label?: boolean;
  scaleLabel?: boolean;
  /** Automatic Update: absent (on) the view follows the model; false, it keeps what it shows until Update Views. */
  autoUpdate?: boolean;
  /** Rendering Style: absent, wireframe; shaded, the faces filled in the colours of their bodies under the lines. */
  rendering?: DrawingRendering;
  /** Visible Wire Color of a shaded view, `#rrggbb`; absent, black. `null` in a request takes it away. */
  wireColor?: string | null;
  /** Shading Tolerance; absent, standard. */
  shadingTolerance?: ShadingTolerance;
  /** Inherit PMI of a base or projected view: those of the model view it is seen as, or all those square to it; absent, none. */
  pmi?: InheritPmi;
}

export type InheritPmi = "none" | "modelView" | "parallel";

/** A PMI of the part a view inherits, drawn on its sheet. */
export interface InheritedPmi {
  name: string;
  type: string;
  occurrence: number[];
  items: FrameItem[];
}

export type DrawingRendering = "wireframe" | "shaded";
export type ShadingTolerance = "coarse" | "standard" | "fine";

/** A polygon of a shaded view on its sheet, in millimetres; a view's polygons come from the farthest to the nearest. */
export interface ShadingPolygon {
  color: string;
  points: Vec2[];
  /** Further loops, filled with `points` by the even-odd rule. */
  rings?: Vec2[][];
}

/** The views whose Automatic Update is off and whose model changed since their last update, details included, and the sheets holding them. */
export interface DrawingOutOfDate {
  views: number[];
  sheets: number[];
}

/** View Break, Regular: a span of the view taken away, in millimetres of the view at full scale; `horizontal` shortens it across. */
export interface ViewBreak {
  direction: "horizontal" | "vertical";
  from: number;
  to: number;
  style: "zigzag" | "freehand";
  /** On the sheet. */
  gap: number;
}

/** Where the plane of a break-out lies: towards the eye from the origin, or a point of an edge. */
export type BreakOutDepth = number | { source: DrawingCurveSource; point: "center" | "start" | "end" };

/** Break-Out Section: a closed boundary on its view, at full scale, and the depth the material in front of it is taken away to. */
export interface BreakOut {
  boundary: Vec2[];
  spline: boolean;
  depth: BreakOutDepth;
  reversed: boolean;
  /** The curves of the view's sketch whose loop is the boundary, which the engine writes from them. */
  sketch?: number[];
  /** Where the depth was last found, towards the eye. */
  at?: number;
}

/** A break as a view's frame applies it: its own and those it takes from its parent; `axis` 0 is x. */
export interface FrameBreak {
  axis: 0 | 1;
  from: number;
  to: number;
  gap: number;
}

/** Where a view lies: the world axes along x and y of the view, its scale and where the origin of the drawing falls on the sheet. */
export interface DrawingViewFrame {
  right: Vec3;
  up: Vec3;
  scale: number;
  origin: Vec2;
  source: number[];
  breaks?: FrameBreak[];
}

/** A section line in millimetres of its parent view at full scale: one point for Simple, more for Stepped. */
/** Absent method: simple (one point) or stepped. Half: [cut] or [cut, bend], and the side of the bend cut. Revolved: [rotation point, a point of the second leg]. Point to Point: the points the cut goes through, in order, unfolded along the hinge line. */
export interface SectionLine {
  points: Vec2[];
  method?: "half" | "revolved" | "pointToPoint";
  half?: "low" | "high";
}

export interface SectionHatch {
  /** On the sheet, in millimetres. */
  spacing: number;
  /** Degrees from the x axis of the sheet. */
  angle: number;
}

export interface DrawingView {
  id: number;
  name: string;
  type: "base" | "projected" | "section" | "detail";
  sheet: number;
  options: DrawingViewOptions;
  orientation?: ViewOrientation;
  /** A base view of a flat pattern, FLAT-PATTERN#n of the part it shows: its curves, bend labels and Bend Table, nothing of a body. */
  flatPattern?: string;
  /** The id of the flat pattern feature the view follows, set by the engine, never sent. */
  flatPatternFeature?: number;
  bendTable?: boolean;
  source?: number[];
  origin?: Vec2;
  scale?: number;
  parent?: number;
  side?: ViewSide;
  /** An auxiliary view, or a section along an inclined hinge line: the unit vector from the parent's origin towards its own, instead of a side. */
  direction?: Vec2;
  distance?: number;
  /** Section view. */
  line?: SectionLine;
  reversed?: boolean;
  hatch?: SectionHatch;
  /** Section and detail views: the letter of their label. */
  label?: string;
  /** Section and detail views: Reference to Show, what their label and the marks on their parent give of where the other is when they are on different sheets. Absent: sheetAndZone. */
  reference?: ViewReference;
  /** Detail view: the centre and radius of its boundary on its parent, at full scale; its `origin` is where the centre falls on the sheet. */
  center?: Vec2;
  radius?: number;
  /** Detail view: absent for a circle; a rectangle has `size`, its width and height on the parent at full scale, instead of `radius`. */
  boundary?: "rectangular";
  size?: Vec2;
  breaks?: ViewBreak[];
  /** Absent: true. */
  propagateBreaks?: boolean;
  breakOuts?: BreakOut[];
  /** A view of an assembly: what it shows of it. Absent: no explosion, the arrangement its component uses, nothing hidden. */
  assembly?: DrawingViewAssembly;
  frame: DrawingViewFrame;
}

/** As stored: `nonSectioned` and `sectioned` are what the view adds to and takes from the components marked Non-Sectioned. */
export interface DrawingViewAssembly {
  explosion?: number;
  arrangement?: number;
  hidden?: number[][];
  nonSectioned?: number[][];
  sectioned?: number[][];
}

/** As sent: `nonSectioned` is every component the section view draws whole; null takes an explosion or arrangement away. */
export interface DrawingViewAssemblyChanges {
  explosion?: number | null;
  arrangement?: number | null;
  hidden?: number[][];
  nonSectioned?: number[][];
}

/** What the assembly settings of a view choose from, as `drawingView.components` lists it. */
export interface DrawingViewComponents {
  components: { path: number[]; name: string; depth: number; nonSectionedByDefault: boolean; nonSectioned: boolean; hidden: boolean }[];
  explosions: { id: number; name: string }[];
  arrangements: { id: number; name: string; default: boolean }[];
  explosion: number | null;
  arrangement: number | null;
}

export interface DrawingState {
  sheets: DrawingSheet[];
  views: DrawingView[];
  /** As stored; `drawingDimension.list` lays them out. */
  dimensions?: { id: number; view: number; type?: DimensionType; set?: DimensionSet; references?: DimensionReference[] }[];
  /** As stored; `drawingAnnotation.list` lays them out. */
  /** The title blocks Define Title Block kept, each the table of a tabular note. */
  titleBlocks?: { name: string; table: TableContent }[];
  annotations?: (AnnotationFields & { id: number; kind: AnnotationKind; view?: number; sheet?: number; item?: string; leaders?: StoredLeader[]; references?: DimensionReference[]; boundary?: HatchBoundary; attach?: { dimension: number } })[];
}

/** A leader as the drawing stores it: to an object of a view, or ending on a point of the sheet, which cannot be reassociated. */
export type StoredLeader = { reference: DimensionReference; at?: Vec2 } | { point: Vec2 };

/** What `drawingAnnotation.reassociate` takes: one of the three, each entry null keeping what the annotation has. */
export type AnnotationReassociation = { leaders: (AnnotationLeader | null)[] } | { references: (DimensionReference | null)[] } | { boundary: HatchBoundary };

/** What `drawing.removeRetained` took away. */
export interface RetainedRemoval {
  dimensions: number[];
  annotations: number[];
}

export type DrawingCurveSource = { type: "edge"; name: string; body: string } | { silhouette: { face: unknown } } | { occurrence: number[]; ref: unknown } | { sketch: number };

interface DrawingCurveBase {
  start: Vec2;
  end: Vec2;
  length: number;
  /** Null for a curve nothing of the model names. */
  source: DrawingCurveSource | null;
}

export type DrawingCurve =
  | (DrawingCurveBase & { type: "line"; /** For a line of a hole a Hole and Thread Callout takes seen across its axis, the number of that hole in the view. */ hole?: number })
  | (DrawingCurveBase & { type: "circle"; center: Vec2; radius: number; startAngle: number; endAngle: number; /** A visible whole circle a Hole and Thread Callout takes. */ hole?: true })
  | (DrawingCurveBase & { type: "ellipse"; center: Vec2; majorRadius: number; minorRadius: number; rotation: number; startAngle: number; endAngle: number })
  | (DrawingCurveBase & { type: "polyline"; points: Vec2[] });

export type CurveCategory = "visibleSharp" | "hiddenSharp" | "visibleSmooth" | "hiddenSmooth" | "visibleSilhouette" | "hiddenSilhouette";

export interface DrawingProjection {
  curves: Record<CurveCategory, DrawingCurve[]>;
  bounds: { min: Vec2; max: Vec2 };
  right: Vec3;
  up: Vec3;
  tolerance: number;
}

/** A projection laid on its sheet: points are already `origin + scale * point of the view`. */
export interface DrawingViewCurves extends DrawingProjection {
  view: number;
  sheet: number;
  origin: Vec2;
  scale: number;
  fromCache: boolean;
  /** The hatch and label of a section or detail view, and the section lines and detail boundaries of the views made from it, as `sheet.frame` gives items. */
  items?: FrameItem[];
  /** Section view: the faces of the cut, their area at full scale. */
  regions?: { solid: number; area: number }[];
  /** A shaded view: its faces, drawn under its lines; absent when `shadingUnchanged`. */
  shading?: ShadingPolygon[];
  /** Changes whenever the engine computes the shading again; given back as `shadingKnown`, the same polygons are not sent again. */
  shadingStamp?: number;
  shadingUnchanged?: boolean;
  /** The tolerance the shading fell back to, coarser than the one set, when that one made too many polygons. */
  shadingTolerance?: ShadingTolerance;
  /** Why the shading could not be computed; the view keeps its lines. */
  shadingFailed?: string;
  /** A shaded view whose visible lines are not black. */
  wireColor?: string;
  /** The PMI the view inherits, as its option `pmi` filters them. */
  pmi?: InheritedPmi[];
  /** A flat pattern view: the bends of its pattern. */
  bends?: FlatPatternInfo["bends"];
}

export interface SheetFields {
  name?: string;
  size?: StandardSheetSize | { width: number; height: number };
  orientation?: "landscape" | "portrait";
  scale?: number | string;
  projection?: ProjectionAngle;
  borders?: Partial<SheetBorders>;
  units?: "mm" | "in";
  /** null or "none": no dual dimensions by default. */
  dual?: DualPlacement | "none" | null;
}

export type DrawingViewAdd =
  | { type?: "base"; sheet: number; origin: Vec2; orientation?: ViewOrientation; flatPattern?: string; source?: number[]; scale?: number | string; options?: Partial<DrawingViewOptions>; name?: string }
  | { type: "projected"; parent: number; origin?: Vec2; side?: ViewSide; distance?: number; hinge?: Vec2; label?: string; options?: Partial<DrawingViewOptions>; name?: string }
  | { type: "section"; parent: number; line: SectionLine; origin?: Vec2; side?: ViewSide; distance?: number; hinge?: Vec2; reversed?: boolean; label?: string; hatch?: Partial<SectionHatch>; options?: Partial<DrawingViewOptions>; name?: string }
  | { type: "detail"; parent: number; center: Vec2; radius: number; origin: Vec2; scale?: number | string; label?: string; name?: string }
  | { type: "detail"; parent: number; boundary: "rectangular"; center: Vec2; size: Vec2; origin: Vec2; scale?: number | string; label?: string; name?: string };

export type DimensionType = "horizontal" | "vertical" | "aligned" | "perpendicular" | "cylindrical" | "diameter" | "radius" | "angular" | "chamfer" | "thickness" | "arcLength";

/** Chain and Baseline methods of Linear, and Ordinate: one stored dimension laid out as several members. */
export type DimensionSet = "chain" | "baseline" | "ordinate";

/** One object a dimension measures: a curve of a view by its source, or a point of it. `near` tells apart the outlines of one silhouette. */
export interface DimensionReference {
  source: DrawingCurveSource;
  point?: "start" | "end" | "center";
  near?: Vec2;
}

export interface DimensionRequest {
  view: number;
  references: DimensionReference[];
  /** Where the text goes, in sheet millimetres. */
  position: Vec2;
  type?: DimensionType | "inferred";
  text?: string;
  precision?: number;
  /** With a set, 2 to 64 references, each a point; `type` horizontal or vertical. */
  set?: DimensionSet;
  /** Between the dimension lines of a baseline set, mm. */
  spacing?: number;
  /** A thickness dimension: where its first curve was picked, in sheet millimetres; it is measured from the point of that curve nearest it. */
  at?: Vec2;
}

export interface DimensionChanges {
  /** With `member`, where that member's text was dragged to: the whole set moves by as much. */
  position?: Vec2;
  /** Which member of a set `text` or `position` is for. */
  member?: number;
  /** A chain and a baseline set turn into one another. */
  set?: "chain" | "baseline";
  spacing?: number | null;
  type?: DimensionType;
  /** null writes the value again. */
  text?: string | null;
  precision?: number | null;
  /** null: No Tolerance. */
  tolerance?: DimensionTolerance | null;
  /** Appended texts; null takes one away. */
  before?: string | null;
  after?: string | null;
  /** The secondary unit: "none" refuses the sheet's default, null follows it again. */
  dual?: DualPlacement | "none" | null;
}

export type ToleranceType = "equalBilateral" | "bilateral" | "unilateralPlus" | "unilateralMinus" | "limitsTwoLines" | "fit" | "basic" | "reference";

/** Tolerance types; deviations in millimetres, signed; `fit` an ISO 286 class such as H7 or g6. */
export interface DimensionTolerance {
  type: ToleranceType;
  upper?: number;
  lower?: number;
  fit?: string;
  fitDisplay?: "class" | "classDeviations" | "deviations";
  precision?: number;
}

export interface Segment2 {
  start: Vec2;
  end: Vec2;
}

/** A dimension laid out on its sheet, in sheet millimetres. */
export interface LaidDimension {
  /** Absent from `drawingDimension.infer`. */
  id?: number;
  view: number;
  sheet: number;
  type: DimensionType;
  references: unknown[];
  state: "upToDate" | "retained";
  value: number;
  text: string;
  measuredText: string;
  position: Vec2;
  textPosition: Vec2;
  textAngle: number;
  textHeight: number;
  dimensionLine?: Segment2;
  dimensionArc?: { center: Vec2; radius: number; startAngle: number; endAngle: number };
  /** An arc length dimension: the arc symbol above its text. */
  symbolArc?: { center: Vec2; radius: number; startAngle: number; endAngle: number };
  extensionLines: Segment2[];
  arrows: { tip: Vec2; direction: Vec2 }[];
  /** Stacked deviations or limits, and the text appended after them, turned by `textAngle`. */
  textParts?: { text: string; position: Vec2; height: number; anchor: "start" }[];
  /** The box of a basic dimension. */
  textFrame?: Vec2[];
  tolerance?: DimensionTolerance;
  toleranceProblem?: string;
  /** A member of a set: the set, and which member, each drawn as a dimension of its own under the id of the set. */
  set?: DimensionSet;
  member?: number;
  /** From `drawingDimension.infer` of a set: all its members, the first of which is this one. */
  members?: LaidDimension[];
}

export type AnnotationKind =
  | "note"
  | "featureControlFrame"
  | "datumFeature"
  | "datumTarget"
  | "surfaceFinish"
  | "weld"
  | "centerMark"
  | "centerline"
  | "centerline3d"
  | "boltCircle"
  | "circularCenterline"
  | "symmetricalCenterline"
  | "holeCallout"
  | "holeTable"
  | "balloon"
  | "partsList"
  | "revisionTable"
  | "tabularNote"
  | "crosshatch"
  | "areaFill";

/** The boundary of a crosshatch or an area fill as a request gives it: a point of the sheet inside a region of the view, or the sources of the curves around it. */
export type HatchBoundary = { point: Vec2 } | { curves: DimensionReference["source"][] };

/** Scope of a parts list. */
export type PartsListScope = "allLevels" | "topLevelOnly" | "leavesOnly";

/** A row of a revision table as the drawing keeps it. */
export interface Revision {
  rev: string;
  description: string;
  date: string;
  approved: string;
}

export type GeometricCharacteristic =
  | "straightness"
  | "flatness"
  | "circularity"
  | "cylindricity"
  | "lineProfile"
  | "surfaceProfile"
  | "parallelism"
  | "perpendicularity"
  | "angularity"
  | "position"
  | "concentricity"
  | "symmetry"
  | "circularRunout"
  | "totalRunout";

export type WeldSymbolType = "fillet" | "squareButt" | "singleV" | "singleBevel" | "singleU" | "spot" | "plug" | "seam";
export type SurfaceLay = "parallel" | "perpendicular" | "crossed" | "multidirectional" | "circular" | "radial" | "particulate";

/** A row of a feature control frame below its first; in a composite frame it has no characteristic. */
export interface FrameRow {
  characteristic?: GeometricCharacteristic;
  zone?: "" | "diameter" | "sphericalDiameter";
  tolerance: string;
  unequal?: string;
  cz?: boolean;
  material?: "" | "M" | "L";
  freeState?: boolean;
  projected?: string;
  datums?: { letter: string; modifier?: "M" | "L" }[];
}

/** The fields of each kind of annotation, as `drawingAnnotation.add` takes them and the list echoes them. */
export interface AnnotationFields {
  /** A note: its text as typed, with references `<W@title>` and `<X@name>`. */
  text?: string;
  /** A note: each line underlined. */
  underline?: boolean;
  /** A note: each line placed in its box. */
  align?: "left" | "center" | "right";
  /** A note: its character height; a rectangular datum target: its height in millimetres of the model, as typed. */
  height?: number | string;
  characteristic?: GeometricCharacteristic;
  zone?: "" | "diameter" | "sphericalDiameter";
  tolerance?: string;
  material?: "" | "M" | "L";
  datums?: { letter: string; modifier?: "M" | "L" }[];
  /** A frame: the UZ offset, common zone, free state, projected zone (its length, or "" for one given by a dimension). */
  unequal?: string;
  cz?: boolean;
  freeState?: boolean;
  projected?: string;
  /** A frame: ASME composite (one symbol over its rows) rather than ISO stacked frames; the rows below the first. */
  composite?: boolean;
  segments?: FrameRow[];
  between?: { from: string; to: string };
  around?: "allAround" | "allOver";
  /** A datum target: its letter is `letter`; its size is `width` (and `height` for a rectangle), millimetres of the model as typed. */
  number?: number;
  target?: "point" | "line" | "area";
  area?: "circle" | "rectangle";
  width?: string;
  hatched?: boolean;
  letter?: string;
  filled?: boolean;
  symbol?: string;
  ra?: string;
  allAround?: boolean;
  lay?: SurfaceLay;
  process?: string;
  /** A weld: on the arrow side, the other side, or both, then with the other side's own symbol, size and length. */
  side?: "arrow" | "other" | "both";
  size?: string;
  length?: string;
  otherSymbol?: WeldSymbolType;
  otherSize?: string;
  otherLength?: string;
  field?: boolean;
  extension?: number;
  /** A bolt circle or circular centreline: the whole circle (default), else counterclockwise from the first centre to the last. */
  full?: boolean;
  /** A parts list: its scope and the descriptions typed, by part identity. */
  scope?: PartsListScope;
  descriptions?: Record<string, string>;
  /** A parts list: its columns in their order, absent for the five of ISO 7573, and the column its rows are sorted by. */
  columns?: PartsListColumn[];
  sort?: { column: number; descending?: boolean };
  /** A balloon: the shape round its item, a circle by default. */
  shape?: BalloonShape;
  /** A balloon: the side its stack grows to, the right by default, and the gap between two balloons of it, none by default. */
  stackDirection?: BalloonStackDirection;
  stackSpacing?: number;
  /** A tabular note: its columns, rows and the cells that hold something. */
  table?: TableContent;
  /** A revision table: its rows, oldest first. */
  revisions?: Revision[];
  /** A crosshatch (general, steel, bronze, lead) or an area fill (solid, dots): its pattern, distance and angle on the sheet, colour `#rrggbb`, line width; `islands` false hatches over notes. */
  pattern?: string;
  distance?: number;
  angle?: number;
  color?: string;
  lineWidth?: number;
  islands?: boolean;
}

/** A leader of a request: to an object of the view, ending where `at` (sheet mm) falls on it, or to a point of the sheet. */
export type AnnotationLeader = { reference: DimensionReference; at: Vec2 } | { point: Vec2 };

export interface AnnotationRequest extends AnnotationFields {
  kind: AnnotationKind;
  sheet?: number;
  view?: number;
  origin?: Vec2;
  leaders?: AnnotationLeader[];
  arrow?: "arrow" | "dot" | "none";
  stub?: boolean;
  attach?: { dimension: number };
  references?: DimensionReference[];
  /** A revision table made with its first revision. */
  addRevision?: { description?: string; approved?: string };
  boundary?: HatchBoundary;
}

/** What `drawingAnnotation.update` takes: null takes an optional field away; `view` null frees it from its view. */
export type AnnotationChanges = { [key in keyof AnnotationFields]?: AnnotationFields[key] | null } & {
  origin?: Vec2 | null;
  /** A revision table: a row added, its letter and date given by the engine. */
  addRevision?: { description?: string; approved?: string };
  leaders?: AnnotationLeader[];
  arrow?: "arrow" | "dot" | "none";
  stub?: boolean;
  view?: number | null;
  boundary?: HatchBoundary;
  /** A hole table: its origin picked again in its view. */
  references?: DimensionReference[];
  /** A balloon: the components stacked on it, each kept as a path or given by an edge it ends on. */
  stack?: (ComponentPath | { reference: DimensionReference })[];
};

/** An annotation laid out, in sheet millimetres, with the items that draw it. */
// `columns` laid out are the titles of a table's columns, not the columns a parts list keeps (`columnFields`).
export interface LaidAnnotation extends Omit<AnnotationFields, "columns"> {
  id?: number;
  /** A note: its text with its references read; `unresolved`, those that read nothing, shown as `[?...]`. */
  resolved?: string;
  unresolved?: string[];
  kind: AnnotationKind;
  sheet: number;
  view?: number;
  state: "upToDate" | "retained";
  origin?: Vec2;
  /** Absent on tables (parts list, hole and revision tables). */
  leaders?: { end: Vec2; tangent?: Vec2; base?: Vec2 }[];
  arrow?: "dot" | "none";
  stub?: false;
  attachedTo?: number;
  center?: Vec2;
  radius?: number;
  start?: Vec2;
  end?: Vec2;
  /** [x0, y0, x1, y1]. */
  box: [number, number, number, number];
  items: FrameItem[];
  /** A crosshatch or an area fill: how its boundary was given, the point inside it on the sheet, its area in sheet mm2, its loops (outline and holes) and the text islands left unhatched. */
  boundary?: { type: "point" | "curves" };
  seed?: Vec2;
  filledArea?: number;
  loops?: number;
  textIslands?: number;
  /** A hole callout: its lines written plainly, the ISO 129-1 symbols as U+21A7, U+2334, U+2335. */
  lines?: string[];
  /** A hole callout: the hole as recognised, in millimetres of the model. */
  hole?: LaidHole;
  /** A hole table: its column titles and its rows, X and Y from its origin in millimetres of the model. */
  columns?: string[];
  rows?: { label: string; x: number; y: number; description: string }[];
  /** A parts list: its rows, item 1 first unless sorted. */
  parts?: LaidPart[];
  /** A parts list: its columns as kept, `columns` being their titles. */
  columnFields?: PartsListColumn[];
  /** A balloon: the items of the components stacked beside its own; a divided circle: the quantity in its lower half. */
  stack?: string[];
  lower?: string;
  /** A tabular note: each cell drawn with its box on the sheet, and the text of each kept cell with its references read. */
  cells?: { row: number; column: number; rows: number; columns: number; box: [number, number, number, number] }[];
  texts?: string[];
  /** A table left where it was put by default (false) or dragged (true). */
  placed?: boolean;
  /** A hole table: the point it measures from, on the sheet. */
  holeOrigin?: Vec2;
  /** A hole table: how many of the last items stand in the view (its origin, its labels and their leaders); they stay when the table is dragged. */
  viewItems?: number;
  /** A hole table: [x0, y0, x1, y1] round its origin, then round each label with its leader. */
  viewBoxes?: [number, number, number, number][];
}

/** A column of a parts list: one of ISO 7573 by its key, or the user's, its texts typed by part identity. */
export type PartsListColumn = { key: "item" | "quantity" | "name" | "material" | "description"; title?: string } | { key?: undefined; title: string; values?: Record<string, string> };

export type BalloonShape = "circle" | "square" | "hexagon" | "triangle" | "dividedCircle";
export type BalloonStackDirection = "right" | "left" | "up" | "down";

/** A cell of a table: kept by its upper left corner when merged over `rows` x `columns`. */
export interface TableCell {
  row: number;
  column: number;
  text?: string;
  align?: "left" | "right";
  height?: number;
  rows?: number;
  columns?: number;
}

/** A table as a tabular note keeps it, sizes in sheet millimetres. */
export interface TableContent {
  columns: number[];
  rows: number[];
  cells: TableCell[];
}

export interface LaidPart {
  /** The texts of its row, in the order of the columns. */
  cells?: string[];
  item: number;
  quantity: number;
  name: string;
  material: string;
  description: string;
  /** The identity of the part, by which its description is kept. */
  part: string;
}

export interface LaidHole {
  diameter: number;
  through: boolean;
  depth?: number;
  cbore?: { diameter: number; depth: number };
  csink?: { diameter: number; angle: number };
  thread?: { designation: string; through: boolean; depth?: number };
  count?: number;
  axis?: "along" | "across";
}

export interface AnnotationList {
  annotations: (LaidAnnotation & { id: number })[];
}

/** An entity of the sketch of a sheet or a view: that of a part sketch, with `reference` to an edge of the view. */
export interface DrawingSketchEntity {
  id: number;
  type: "point" | "line" | "circle" | "arc";
  x?: number;
  y?: number;
  p1?: number;
  p2?: number;
  center?: number;
  radius?: number;
  construction?: boolean;
  reference?: DimensionReference;
}

export interface DrawingSketchConstraint {
  id: number;
  type: string;
  refs: number[];
  value?: number;
  /** Where the dimension text sits, in the coordinates of the sketch. */
  label?: Vec2;
}

/** What a sketch of a drawing keeps for the sketcher alone: its coordinate system, its reference dimensions, the next id it gives. */
export interface DrawingSketchKept {
  csys?: { origin: number; xEnd: number; yEnd: number; x: number; y: number };
  references?: DrawingSketchConstraint[];
  nextId?: number;
  /** Display Constraint Symbols on the sheet once finished. */
  constraintSymbols?: boolean;
}

/** A dimension of a finished drawing sketch, laid out as a drawing dimension: `label` is where its text is, in the coordinates of the sketch. */
export type LaidSketchDimension = Pick<
  LaidDimension,
  "type" | "value" | "text" | "measuredText" | "position" | "textPosition" | "textAngle" | "textHeight" | "dimensionLine" | "dimensionArc" | "extensionLines" | "arrows" | "textParts" | "textFrame"
> & { constraint: number; reference: boolean; label: Vec2 };

export interface LaidSketchSymbol {
  constraint: number;
  kind: string;
  items: FrameItem[];
}

/** The sketch of a sheet (`view` absent) or of a view, solved again and laid on its sheet: sheet = origin + scale * point. */
export interface LaidDrawingSketch extends DrawingSketchKept {
  sheet: number;
  view?: number;
  entities: DrawingSketchEntity[];
  constraints: DrawingSketchConstraint[];
  solved: boolean;
  dof: number;
  lost: number[];
  origin: Vec2;
  scale: number;
  items: FrameItem[];
  dimensions: LaidSketchDimension[];
  symbols: LaidSketchSymbol[];
}

export interface DrawingSketchList {
  sketches: LaidDrawingSketch[];
}

export interface DimensionStyle {
  arrowLength: number;
  /** Degrees, the whole angle at the tip. */
  arrowAngle: number;
  extensionGap: number;
  extensionOverhang: number;
  textHeight: number;
  textGap: number;
}

export interface DimensionList {
  dimensions: (LaidDimension & { id: number })[];
  style: DimensionStyle;
}

export type ViewReference = "sheetAndZone" | "sheet" | "zone" | "none";

/** Move/Copy View with Copy: by default on the sheet of the view, at its place. */
export interface DrawingViewCopy {
  sheet?: number;
  origin?: Vec2;
  name?: string;
}

export interface DrawingViewChanges {
  name?: string;
  assembly?: DrawingViewAssemblyChanges;
  /** A flat pattern view: its Bend Table shown beside it. */
  bendTable?: boolean;
  reference?: ViewReference;
  /** Moves the view to that sheet, where it keeps its place; the projected and section views made from it stay. */
  sheet?: number;
  origin?: Vec2;
  orientation?: ViewOrientation;
  scale?: number | string | null;
  options?: Partial<DrawingViewOptions>;
  side?: ViewSide;
  distance?: number;
  /** A direction in the parent along the hinge line: the view goes across it, on the side it stands. */
  hinge?: Vec2;
  source?: number[];
  line?: SectionLine;
  reversed?: boolean;
  label?: string;
  hatch?: Partial<SectionHatch>;
  center?: Vec2;
  radius?: number;
  boundary?: "circular" | "rectangular";
  size?: Vec2;
  breaks?: (Omit<ViewBreak, "style" | "gap"> & Partial<Pick<ViewBreak, "style" | "gap">>)[];
  propagateBreaks?: boolean;
  breakOuts?: (Omit<BreakOut, "spline" | "reversed" | "at"> & Partial<Pick<BreakOut, "spline" | "reversed" | "at">>)[];
}

/** What a note can reference from a sheet: `drawingAnnotation.references`. */
export interface NoteReferences {
  attributes: { reference: string; title: string; label: string; value: string }[];
  expressions: { reference: string; name: string; value: number; formula: string }[];
}

/** `select.query`: the faces, edges or bodies of a part that meet every condition given. */
export type UserAttributes = Record<string, string | number | boolean>;

export interface SelectChain {
  doc: number;
  edges: number[];
  rule?: "tangent" | "connected";
  /** Degrees. */
  angle?: number;
}

export interface SelectQuery {
  doc: number;
  kind: "face" | "edge" | "body";
  surface?: ("plane" | "cylinder" | "cone" | "sphere" | "torus" | "other")[];
  curve?: ("line" | "circle" | "other")[];
  radius?: { min?: number; max?: number };
  color?: Vec3 | { rgb: Vec3; tolerance?: number };
  layers?: number[];
  material?: string;
  /** Planar faces whose outward normal points along the direction, within `tolerance` degrees, 1 by default. */
  normal?: Vec3 | { direction: Vec3; tolerance?: number };
  /** Straight edges along the direction, either way, within `tolerance` degrees, 1 by default; "thickness" is along the shortest side of each body's box. Seams are left out. */
  direction?: Vec3 | "thickness" | { direction: Vec3 | "thickness"; tolerance?: number };
  /** The edges that bound one of these faces, by id. */
  faces?: number[];
  /** The entities whose box lies inside this one, in mm. */
  inside?: { min: Vec3; max: Vec3 };
  /** Of the entities that meet every other condition, those whose box's middle lies furthest along the direction, within `tolerance` mm (0.0001 by default): `[0, 0, 1]` the highest, `[0, 0, -1]` the lowest. */
  extreme?: Vec3 | { direction: Vec3; tolerance?: number };
  /** Only the faces, edges or bodies of these bodies, by name. */
  body?: BodyName | BodyName[];
  /** Sixteen numbers, column by column: where the part lies in the frame `normal`, `inside` and `extreme` are given in; the part's own frame by default. */
  placement?: number[];
}

/** A law of Law Extension over the fraction of the base curve: Start and End for linear and cubic, a function of the parameter (t by default) from 0 to 1, the distance of a law curve from a straight base line, or points from 0 to 100 percent with the transition to the next. */
export type ExtensionLawType = "constant" | "linear" | "cubic" | "equation" | "lawCurve" | "multiTransition";
export type ExtensionLaw<Start extends string, End extends string, Base extends string> = { [K in `${Base}Law`]?: ExtensionLawType } & { [K in Start | End]?: Value } & { [K in `${Base}Parameter` | `${Base}Function`]?: string } & {
  [K in `${Base}Curve`]?: CurveRef | CurveRef[];
} & { [K in `${Base}BaseLine`]?: CurveRef } & { [K in `${Base}Reverse`]?: boolean } & {
  [K in `${Base}Points`]?: { percent: Value; value: Value; transition?: "constant" | "linear" | "blend" | "minMax" }[];
};
