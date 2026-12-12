// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <filesystem>
#include <functional>
#include <memory>
#include <map>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "kernel/mesh.hpp"

// No Open CASCADE type may appear in this directory: these headers are the seam
// that lets the geometry library be upgraded or replaced without touching callers.
namespace kernel {

class Curve;

// The volume of a sheet is null.
struct ShapeStats {
  double volume = 0.0;
  double area = 0.0;
  int faces = 0;
  int edges = 0;
  int vertices = 0;
  bool valid = false;
};

// A plane in space with its in-plane axes; normal = x cross y.
struct Frame {
  std::array<double, 3> origin{0.0, 0.0, 0.0};
  std::array<double, 3> x{1.0, 0.0, 0.0};
  std::array<double, 3> y{0.0, 1.0, 0.0};
  std::array<double, 3> normal{0.0, 0.0, 1.0};
};

// A line in space with a sense.
struct Axis {
  std::array<double, 3> point{0.0, 0.0, 0.0};
  std::array<double, 3> direction{0.0, 0.0, 1.0};
};

// The frame of a plane given by a point and its normal. It depends on nothing
// else: its origin is the world origin projected onto the plane, y is world +Z
// projected onto it unless the plane is horizontal, where x is world +X.
Frame planeFrame(const std::array<double, 3>& point, const std::array<double, 3>& normal);

// One curve of a planar profile, in the coordinates of its frame. `entity`
// identifies the curve for naming: the face swept from it carries that number.
// A B-spline in the plane of a profile, clamped unless periodic.
struct PlaneSpline {
  int degree = 3;
  bool periodic = false;
  std::vector<std::array<double, 2>> poles;
  std::vector<double> knots;
  std::vector<int> multiplicities;
};

struct ProfileCurve {
  enum class Kind { Line, Circle, Arc, Spline, Ellipse };
  std::uint32_t entity = 0;
  Kind kind = Kind::Line;
  // Line: from a to b. Arc: from a to b counter-clockwise around centre.
  std::array<double, 2> a{};
  std::array<double, 2> b{};
  std::array<double, 2> centre{};
  // Circle only.
  double radius = 0.0;
  // Spline only; a and b are its ends when it is open, and a closed one has no end.
  std::optional<PlaneSpline> spline;
  // Ellipse: about centre, `radius` along `rotation` degrees from the x axis
  // and `minorRadius` square to it; when partial, from a to b counter-clockwise.
  double minorRadius = 0.0;
  double rotation = 0.0;
  bool partial = false;
};

// One of the areas the curves of a profile enclose, taken with the curves
// split where they meet. It is designated by the curves on its boundary; the
// point, inside it, only tells apart regions bounded by the same curves.
struct Region {
  std::vector<std::uint32_t> curves;
  std::optional<std::array<double, 2>> point;
  // The curves of its outer boundary, the others bounding its holes. Given
  // with a point, a region that the curves no longer bound as one becomes the
  // piece of what lies inside the outer curves and outside the others that is
  // nearest to the point.
  std::vector<std::uint32_t> outer;
};

// Moves the boundary of a section in its plane before it is swept; positive is
// away from the material. SingleSided sweeps the section grown by `end`;
// TwoSided sweeps the wall between the boundary moved by `start` and by `end`.
struct ProfileOffset {
  enum class Kind { None, SingleSided, TwoSided };
  Kind kind = Kind::None;
  double start = 0.0;
  double end = 0.0;
};

// Edges of a curve in space taken into a profile, which must lie in its plane.
// `entity` stands for the curve where a number identifies a loop; the face
// swept from an edge is named after `label` followed by the name of the edge.
struct ProfileWire {
  const Curve* curve = nullptr;
  // The ids of the edges taken; all of them when empty.
  std::vector<std::uint32_t> edges;
  std::uint32_t entity = 0;
  std::string label;
};

// Without regions, the section is made of the closed loops of the curves, which
// may neither cross nor touch, nested loops alternating between material and
// hole. With regions, the curves may cross, touch and share sides, and the
// section is the union of the regions listed.
struct Profile {
  Frame frame;
  std::vector<ProfileCurve> curves;
  std::vector<Region> regions;
  // Taken in place of the loops of the curves when those cross or overlap.
  std::vector<Region> fallbackRegions;
  ProfileOffset offset;
  // Regions and offsets are not available to a profile that has wires.
  std::vector<ProfileWire> wires;
};

struct RegionInfo {
  std::vector<std::uint32_t> curves;
  std::array<double, 2> point{};
  double area = 0.0;
  std::vector<std::uint32_t> outer;
};

// How many chains the curves of a profile make, taken without regions: those
// with two free ends and those that close. Both null when the curves branch.
// `openEnds` holds the two free ends of each open chain, in the profile frame.
struct ProfileChains {
  int open = 0;
  int closed = 0;
  std::vector<std::array<std::array<double, 2>, 2>> openEnds;
};
ProfileChains profileChains(const Profile& profile);

// Every region the curves of a profile enclose.
std::vector<RegionInfo> profileRegions(const Profile& profile);

// A point of the half-outline a tool of revolution is turned from: `radius`
// from the axis, `along` it. `role` names the face generated by the segment
// that leaves the point; the segment back to the axis, if any, generates one too.
struct OutlinePoint {
  double radius = 0.0;
  double along = 0.0;
  std::string role;
};

// The radius a blend has at a place of one of its edges: `at` runs from 0 at
// the start of the edge to 1 at its end.
struct RadiusPoint {
  std::uint32_t edge = 0;
  double at = 0.0;
  double radius = 0.0;
};

// A conic cross-section in place of the circular one. It joins the contact
// curves of a circular blend of the boundary radius, tangent to both faces;
// `rho` is the distance from the middle of its chord to its shoulder over
// that from the chord to the corner of the faces, strictly between 0 and 1.
// The center radius is that of the circular blend whose middle is the
// shoulder: boundary and center radii equal give the circle.
struct ConicSection {
  enum class Method { BoundaryAndRho, BoundaryAndCenter, CenterAndRho };
  Method method = Method::BoundaryAndRho;
  double rho = 0.5;
  double centerRadius = 0.0;
};

// With points, the radius varies smoothly along the blend through the radii
// given, and is `radius` at the ends of the blend that have no point.
// `radius` is the boundary radius of a conic set, unused by CenterAndRho.
struct BlendSet {
  std::vector<std::uint32_t> edges;
  double radius = 0.0;
  std::vector<RadiusPoint> points = {};
  std::optional<ConicSection> conic = std::nullopt;
};

// Symmetric: `distance` on both faces. Asymmetric: `distance` on the first face
// of each edge and `distance2` on the other. OffsetAndAngle: `distance` on the
// first face, the chamfer making `angle` degrees with it. The first face of an
// edge is the one whose name sorts first, the other one with `reverse`.
struct ChamferSection {
  enum class Kind { Symmetric, Asymmetric, OffsetAndAngle };
  Kind kind = Kind::Symmetric;
  double distance = 0.0;
  double distance2 = 0.0;
  double angle = 45.0;
  bool reverse = false;
};

struct ChamferSet {
  std::vector<std::uint32_t> edges;
  ChamferSection section;
};

struct FaceGeometry {
  enum class Kind { Plane, Cylinder, Cone, Sphere, Torus, Other };
  Kind kind = Kind::Other;
  // Plane: a point of it and its outward normal. Cylinder and cone: a point
  // of the axis and its direction. Sphere: its centre.
  std::array<double, 3> point{};
  std::array<double, 3> direction{0.0, 0.0, 1.0};
  // Cylinder and sphere; a cone, its radius at `point`.
  double radius = 0.0;
  // A cone: its half angle in radians, the radius growing along `direction`.
  double angle = 0.0;
  // Cylinder, cone and sphere: the material is outside the surface, as round a hole.
  bool inward = false;
  // Other: a surface of revolution, whose axis `point` and `direction` give.
  bool revolved = false;
  double area = 0.0;
};

// A round hole as its faces say it is: the faces coaxial with those given that
// open from one face of the body, read from where it opens, `entry`, going
// `direction` into the material.
struct HoleForm {
  enum class Kind { Simple, Counterbored, Countersunk };
  Kind kind = Kind::Simple;
  std::array<double, 3> entry{};
  std::array<double, 3> direction{0.0, 0.0, -1.0};
  double diameter = 0.0;
  // From the entry to the end of the cylinder; for a hole through, to where it leaves.
  double depth = 0.0;
  bool through = false;
  // The angle of the cone at the bottom, 0 for a flat bottom or a hole through.
  double tipAngle = 0.0;
  double counterboreDiameter = 0.0;
  double counterboreDepth = 0.0;
  double countersinkDiameter = 0.0;
  double countersinkAngle = 0.0;
  std::vector<std::uint32_t> faces;
};

struct EdgeGeometry {
  enum class Kind { Line, Circle, Other };
  Kind kind = Kind::Other;
  // Line: its start and direction. Circle: its centre and axis.
  std::array<double, 3> point{};
  std::array<double, 3> direction{0.0, 0.0, 1.0};
  double radius = 0.0;
  double length = 0.0;
  std::array<double, 3> start{};
  std::array<double, 3> end{};
};

// A point of an edge with its curvature and the unit direction from it to the centre of
// curvature, null where the edge is straight.
struct CurvatureSample {
  std::array<double, 3> point{};
  std::array<double, 3> normal{};
  double curvature = 0.0;
};

// The curvatures of a face at the nodes of a mesh of it, three coordinates per node and three nodes
// per triangle. Principal curvatures are signed positive where the face bends away from its outward
// normal, as round a boss, and negative where it bends towards it, as round a hole.
struct FaceCurvature {
  std::vector<double> positions;
  // The outward unit normal at each node.
  std::vector<double> normals;
  std::vector<std::uint32_t> triangles;
  std::vector<double> gaussian;
  std::vector<double> mean;
  std::vector<double> minimum;
  std::vector<double> maximum;
};

// A point of an edge between two faces and how the faces meet there: `gap` the distance between
// the points of each face on the edge, `angle` the angle in degrees between their outward normals.
// Each pair holds the curvatures of the first and of the second face, signed as `FaceCurvature`:
// `sectional` is the normal curvature across the edge, square to it in the face.
struct ContinuitySample {
  std::array<double, 3> point{};
  // The mean of the outward normals of the two faces, unit.
  std::array<double, 3> normal{};
  double gap = 0.0;
  double angle = 0.0;
  std::array<double, 2> sectional{};
  std::array<double, 2> gaussian{};
  std::array<double, 2> mean{};
  std::array<double, 2> absolute{};
};

// A mesh of a face, as `FaceCurvature` gives it, with the least distance from each node to a
// reference. Signed when the reference is made of faces or is a plane: positive on the side its
// outward normal points to.
struct FaceDeviation {
  std::vector<double> positions;
  std::vector<std::uint32_t> triangles;
  std::vector<double> distances;
  bool isSigned = false;
};

// Of the volume taken with unit density; of the area, for a sheet, whose volume is null.
struct MassProperties {
  double volume = 0.0;
  double area = 0.0;
  std::array<double, 3> centroid{};
  // About the centroid, in increasing order, and the unit axis of each.
  std::array<double, 3> principalMoments{};
  std::array<std::array<double, 3>, 3> principalAxes{};
  // The matrix of inertia about the centroid, along the axes of the world:
  // moments on its diagonal, the products of inertia, negated, off it.
  std::array<std::array<double, 3>, 3> inertia{};
};

// A rigid motion: a reflection in a plane when there is one, a turn about an axis, in degrees, then a translation.
struct Motion {
  std::array<double, 3> translation{};
  std::optional<Axis> axis;
  double angle = 0.0;
  std::optional<Frame> mirror;
};

// Where a part is put in what holds it: the place of its origin and the unit
// vectors of its axes, right-handed. A rigid motion and nothing else.
struct Placement {
  std::array<double, 3> origin{0.0, 0.0, 0.0};
  std::array<double, 3> x{1.0, 0.0, 0.0};
  std::array<double, 3> y{0.0, 1.0, 0.0};
  std::array<double, 3> z{0.0, 0.0, 1.0};
};

enum class EntityKind { Face, Edge, Vertex };

class Solid;

// A mesh of triangles, its points merged where their coordinates are equal. Each triangle runs
// counterclockwise seen from outside.
struct FacetMesh {
  std::vector<std::array<double, 3>> points;
  std::vector<std::array<std::uint32_t, 3>> triangles;
  // Triangles of the file dropped for having no area; a flat one is folded into the triangle across its longest side.
  std::size_t degenerate = 0;
};

// Measured on the triangles alone. A mesh is closed when each edge of a triangle is that of exactly
// one other, run the other way; only then has it a volume, by the divergence theorem.
struct FacetMeasures {
  std::size_t triangles = 0;
  bool closed = false;
  // Closed, but its triangles turned inwards: the volume is still given positive.
  bool insideOut = false;
  // Every triangle reached from any other through the edges they share.
  bool connected = false;
  double volume = 0.0;
  double area = 0.0;
  std::array<std::array<double, 3>, 2> box{};
};

// A facet body named by its faces alone: face id k is `<prefix>#k`, and each edge and vertex is named by
// the ids of the faces around it, `edgeFaces[edgeStart[id - 1]]` to `edgeFaces[edgeStart[id] - 1]`,
// in the order its name lists them (`Solid::edgeNames`, `Solid::vertexNames`).
struct FacetNaming {
  std::string prefix;
  std::vector<std::uint32_t> edgeStart;
  std::vector<std::uint32_t> edgeFaces;
  std::vector<std::uint32_t> vertexStart;
  std::vector<std::uint32_t> vertexFaces;
};

// The triangles of an STL file, binary or ASCII, told apart by the size a binary file of its count
// would have. `scale` turns the file's numbers into millimetres.
FacetMesh readStl(std::string_view bytes, double scale);
// The bodies of a mesh written from several: where bodies touch, an edge carries four triangles or
// more, paired by their turn around it into sheets. Each piece is a body, in the order of its first
// triangle, the open pieces together; a closed piece inside an odd count of others and turned the other
// way from the smallest is a cavity of it. `whole` measures `mesh`: closed and in one piece, with no
// closed piece, or with bodies whose triangles interleave in the file, it is given back alone.
std::vector<FacetMesh> facetBodies(FacetMesh mesh, const FacetMeasures& whole);
// A facet body keeps a face for each triangle of its file; above this count it is drawn from a
// decimated copy instead. Sewing and merging coplanar faces into a solid is done up to the second.
inline constexpr std::size_t facetDisplayLimit = 200000;
inline constexpr std::size_t convertibleFacets = 20000;
// The two limits in force, the constants above unless a test lowers them to reach the same paths
// with small meshes; set them only while no other thread imports.
struct FacetLimits {
  std::size_t display = facetDisplayLimit;
  std::size_t convertible = convertibleFacets;
};
FacetLimits& facetLimits();
FacetMeasures facetMeasures(const FacetMesh& mesh);
// The mesh with its points clustered on a grid, coarsened until at most `limit` triangles remain; the
// triangles that collapse or repeat another are dropped. A closed mesh may come out open.
FacetMesh decimated(const FacetMesh& mesh, std::size_t limit);
// The properties `Solid::massProperties` gives, integrated on the triangles: of the volume they bound when
// `closed` (counterclockwise seen from outside), of their area otherwise.
MassProperties facetMassProperties(const FacetMesh& mesh, bool closed);
// The edges of a facet body drawn are those where the surface folds by more than this, in radians (30 degrees),
// unless the import chose another.
inline constexpr double facetFeatureAngle = 0.52359877559829887;

// What an STL export is told besides the tolerance and the unit. `angular`, in radians, is the largest angle
// between the normals of a triangle's corners. `adjacency`, in millimetres, welds the points of edges left
// unmatched that lie within it, on top of the weld a millionth of the model's size always does. Without
// `normals` each facet's normal is written as zero, which readers work out from the order of the corners.
struct StlWriteOptions {
  double angular = 0.5;
  double adjacency = 0.0;
  bool normals = true;
};
struct SolidPiece;
struct Interference;
struct Projection;
struct ViewAxes;
struct ProjectionOptions;
struct SectionProjection;
struct StepImport;
struct StepPmi;
struct StepProductWrite;

// What a measurement is taken on: an entity of a solid; an edge or a vertex
// of a curve, or the whole curve with the kind Edge and the id 0; a plane or a
// line without bounds; or, when none of these is set, a point in space.
struct Pick {
  const Solid* solid = nullptr;
  EntityKind kind = EntityKind::Vertex;
  std::uint32_t id = 0;
  std::array<double, 3> point{};
  const Curve* curve = nullptr;
  std::optional<Frame> plane;
  std::optional<Axis> axis;
};

struct Distance {
  double value = 0.0;
  std::array<double, 3> a{};
  std::array<double, 3> b{};
};

// A solid and the persistent names of its faces and edges.
//
// Ids are 1-based positions in the solid's own topology: they identify an entity
// of this solid only, and an operation returns a solid whose ids bear no
// relation to the previous ones. Names are what survives: a face keeps its name
// through the operations that modify it, a face created by an operation is named
// after that operation and what it was generated from, and an edge is named by
// the faces around it. The prefix passed to each operation is the part of a name
// that says which step of the history produced the entity. A name containing '#'
// tells apart entities that nothing but their position distinguishes; any other
// name designates the same entity or nothing.
// The colour a solid is exported with, and those of its faces other than it, by face rank from 1 in
// `Solid::faceNames`. The opacity is 1 for opaque, 0 for clear. `name`, when not empty, names the
// solid's item in a part of several solids.
struct StepBodyLook {
  std::optional<std::array<double, 4>> body;
  std::map<std::size_t, std::array<double, 4>> faces;
  std::string name;
};

class Solid {
 public:
  static Solid box(double dx, double dy, double dz, std::uint32_t featureTag = 0);
  // Faces are named prefix + ":xmin" to ":zmax"; origin is the corner of lowest coordinates.
  static Solid box(const std::array<double, 3>& origin, double dx, double dy, double dz, const std::string& prefix);
  // Sweeps the section of a profile along its normal, from start to end, either
  // of which may be the lower. The cap at the start limit is named "start" and
  // the one at the end limit "end".
  static Solid extrude(const Profile& profile, double start, double end, std::uint32_t featureTag);
  // The same along any direction that leaves the plane of the profile, start
  // and end being measured along it. With a draft angle, in degrees, the
  // section is exact at the start limit and its sides lean by that angle
  // towards the end limit: inwards, the material narrowing, when positive.
  static Solid extrude(const Profile& profile, double start, double end, const std::string& prefix,
                       const std::array<double, 3>& direction, double draftAngle = 0.0);
  // Turns the section of a profile about an axis, counter-clockwise seen
  // against it, from start to end in degrees, the section being at 0. The
  // section may touch the axis and may not cross it. A full turn has no caps.
  static Solid revolve(const Profile& profile, const Axis& axis, double start, double end, const std::string& prefix);
  // A cylinder rising from base along axis. Its faces are named namePrefix +
  // ":wall", ":start" (at the base) and ":end".
  static Solid cylinder(const std::array<double, 3>& base, const std::array<double, 3>& axis, double radius,
                        double height, const std::string& namePrefix);
  // The same with a radius at each end, either of which may be zero.
  static Solid cone(const std::array<double, 3>& base, const std::array<double, 3>& axis, double baseRadius,
                    double topRadius, double height, const std::string& namePrefix);
  // Its one face is named namePrefix + ":surface".
  static Solid sphere(const std::array<double, 3>& centre, double radius, const std::string& namePrefix);
  // The solid of revolution about an axis whose half-outline runs through the
  // points given, from the axis and back to it. Each face is named namePrefix
  // + ":" + the role of the segment it is turned from.
  static Solid revolvedOutline(const Axis& axis, std::span<const OutlinePoint> outline, const std::string& namePrefix);
  // Sweeps the section of a profile along a guide, which is one chain of
  // edges, open or closed; the section keeps the place it has relative to the
  // start of the guide. Where the guide turns a corner the sweep is mitred. Each
  // side is named prefix + ":side:" + the curve of the section + ":along:" + the
  // edge of the guide, and the caps of an open guide prefix + ":start" and ":end".
  static Solid sweep(const Profile& profile, const Curve& guide, const std::string& prefix);
  // A round bar along a path, which must be one chain without a corner, hollow
  // when the inner diameter is not null. Its faces are named prefix +
  // ":outer:" or ":inner:" + the edge of the path, and ":start" and ":end".
  static Solid tube(const Curve& path, double outerDiameter, double innerDiameter, const std::string& prefix);
  struct RibOptions {
    enum class Walls { Perpendicular, Parallel };
    Walls walls = Walls::Perpendicular;
    double thickness = 0.0;
    // Not symmetric: the whole thickness outside a closed chain, or on the right
    // of an open chain as it is travelled, seen with the normal of the plane toward the viewer (on the
    // positive side of the plane for parallel walls), or the other side with `flipSide`.
    bool symmetric = true;
    bool flipSide = false;
    // The rib grows toward the side of the plane (perpendicular walls), or of the
    // curve in its plane (parallel walls), where the centre of the target lies.
    bool reverse = false;
    // Perpendicular walls only. The rib starts at its cap, a plane parallel to
    // the section plane (that plane when not given), moved by `capOffset` along
    // the direction the rib grows, and grows from it toward the target. With a
    // draft angle in degrees, the thickness holds at the cap and the sides lean
    // outward away from it.
    std::optional<Frame> cap;
    double capOffset = 0.0;
    double draftAngle = 0.0;
  };
  // The material of a rib, not united with the target: each chain of the
  // section (cut where more than two curves end), its open ends extended along
  // their tangents unless they lie on another chain, made a wall that fills
  // what the faces of the target close in around it. Faces are named prefix +
  // ":cap", ":side1:" or ":side2:" + an edge of the section (perpendicular
  // walls), or ":side1", ":side2" and ":cap:" + an edge (parallel walls); with
  // several chains the prefix takes ":" + the rank of the chain. The direction
  // the rib grows is taken from the cap.
  static Solid rib(const Curve& section, const Frame& plane, const Solid& target, const RibOptions& options, const std::string& prefix);
  // The four constructions below, and `sewn`, give sheet bodies: faces that
  // enclose no volume, held by this class like solids.
  //
  // Sweeps the curves of a profile as they are, open or closed, without filling
  // them: the sides alone, named as those of `extrude` and `revolve`.
  static Solid extrudeSheet(const Profile& profile, double start, double end, const std::string& prefix,
                            const std::array<double, 3>& direction);
  static Solid revolveSheet(const Profile& profile, const Axis& axis, double start, double end, const std::string& prefix);
  // The planar faces the closed loops of a profile bound, each named prefix +
  // ":face", with ":loop:" + its lowest curve for all but the first.
  static Solid boundedPlane(const Profile& profile, const std::string& prefix);
  struct SectionOptions {
    bool solid = false;
    bool ruled = false;
    // Automatic leaves the matching of the sections to the kernel. Parameter
    // takes each section whole, as one curve, and matches equal fractions of
    // its parameter: one side face. ByPoints matches the segments of the
    // sections one to one: the sections need as many segments. In both, each
    // closed section starts at its corner, or its point for one periodic
    // curve, nearest about its centre to the start of the one before.
    // ArcLength matches equal fractions of length. Distance matches the points
    // of open sections at equal heights along `alignVector`, Angle at equal
    // angles about the axis through `alignOrigin` along `alignVector`, Spine
    // where the planes square to `spine` cross them: the body spans what all
    // the sections share of that range. Developable (ruled, no corners) joins
    // points whose tangents lie in one plane with the ruling.
    enum class Alignment { Automatic, Parameter, ByPoints, ArcLength, Distance, Angle, Spine, Developable };
    Alignment alignment = Alignment::Automatic;
    // ByPoints: as many points on each curve section, matched in order; none
    // matches the segments one to one.
    std::vector<std::vector<std::array<double, 3>>> alignPoints;
    // The same points, each as its length along its section from the start
    // of the section, in place of `alignPoints`.
    std::vector<std::vector<double>> alignLengths;
    std::array<double, 3> alignVector{0.0, 0.0, 1.0};
    std::array<double, 3> alignOrigin{0.0, 0.0, 0.0};
    const Curve* spine = nullptr;
    // The surface leaves the first and the last section square to their
    // planes; they must be planar.
    bool normalToEnds = false;
    // A point before the first curve section or after the last one.
    std::optional<std::array<double, 3>> startPoint;
    std::optional<std::array<double, 3>> endPoint;
    // G1 and G2 hold the surface tangent to, or of the curvature of, the faces
    // the end section lies on. Flow sets the direction the surface leaves
    // them: the chord to the next section laid in their tangent plane, the
    // isoparametric line of the face that crosses the section, square to it,
    // or along the side edges of the faces at the ends of an open section,
    // blended between them.
    enum class EndContinuity { G0, G1, G2 };
    enum class Flow { NotSpecified, Isoparametric, Perpendicular, AdjacentEdges };
    struct End {
      EndContinuity continuity = EndContinuity::G0;
      Flow flow = Flow::NotSpecified;
      const Solid* faceOwner = nullptr;
      std::vector<std::uint32_t> faces;
    };
    End first;
    End last;
    // One patch along the sections, of degree one less than their number, or
    // cubic patches between them; `matchString` puts a knot at each section,
    // one patch between each two.
    bool singlePatch = false;
    bool matchString = false;
    // Cleared, the surface is one smooth approximation round each section,
    // within half the G0 tolerance of it, its corners smoothed: one face round
    // closed sections that all start where they run smooth, two otherwise.
    bool preserveShape = true;
    // SplinePoints: each section one spline, all with as many points at their
    // knots, the surface through those points alone. Simple: each piece of
    // the sections followed by the fewest spans that keep within tolerance.
    enum class Construction { Normal, SplinePoints, Simple };
    Construction construction = Construction::Normal;
    // Simple only, the rank of a curve section or -1: the spans are those the
    // template needs, the other sections fitted at them however far they
    // stray, but the end sections of a solid, which split a span they stray in.
    int sectionTemplate = -1;
    // The surface runs on from the last section back into the first.
    bool closedV = false;
    // Above 0, the surface is approximated again at that degree each way, or
    // with `rebuildAutoFit` at the lowest degree up to it, in at most
    // `rebuildSegments` spans, that keeps within the G0 tolerance.
    int rebuildDegree = 0;
    bool rebuildAutoFit = false;
    int rebuildSegments = 10;
    // Each piece of the surface split into one face between each two sections.
    bool splitOutput = false;
    // One per curve section or none: a closed section starts at its edge
    // whose middle lies nearest the middle of that curve, and those after it
    // without one follow from there.
    std::vector<const Curve*> origins;
    // One per curve section or none: a closed section starts at its vertex
    // nearest `point` and runs from there the way `direction` points, an open
    // one starts at its end nearest `point`. Nothing is then worked out from
    // the section before, so the sections may be paired with a twist.
    struct Start {
      std::array<double, 3> point{0.0, 0.0, 0.0};
      std::array<double, 3> direction{0.0, 0.0, 0.0};
    };
    std::vector<std::optional<Start>> starts;
    // How far the surface may stray from the sections (mm), and from the
    // tangent planes of the faces of G1 and G2 (degrees).
    double toleranceG0 = 0.01;
    double toleranceG1 = 0.5;
  };
  // A surface through sections in the order given, each one chain, all open or
  // all closed; straight between sections when ruled, smooth through them
  // otherwise. An open section that runs against the one before is taken the
  // other way. Closed sections can give a solid, capped by prefix + ":start"
  // and ":end". A side is named prefix + ":side:" + the label of the first
  // section + the edge of it the side starts from, or prefix + ":side" when the
  // section is taken whole. Continuity, the alignments past Parameter and By
  // Points without points, a single patch, Closed in V and Rebuild build the
  // surface here from samples of the sections, matched pieces between their
  // corners, each piece one face named after the edge of the first curve
  // section it starts on; Split Output and origins build it there too.
  static Solid throughCurves(std::span<const Curve* const> sections, std::span<const std::string> labels, const SectionOptions& options,
                             const std::string& prefix);
  struct SweptOptions {
    bool solid = false;
    // How the sections turn along one guide. Fixed moves them parallel to
    // themselves; Forced keeps their angle to `vector`, the section leaning off
    // the normal plane of the guide; Vector keeps them square to the guide, the
    // axis nearest `vector` held toward it. FaceNormals, Curve and Point hold an
    // axis of the section square to the guide toward the normal of `faces`, the
    // matching point of `curve` or `point`. AngularLaw turns them about the
    // guide from a frame that does not twist, by `angleStart` at its start to
    // `angleEnd` at its end (degrees), linear in length.
    enum class Orientation { Fixed, Vector, Forced, FaceNormals, Curve, Point, AngularLaw };
    Orientation orientation = Orientation::Fixed;
    std::array<double, 3> vector{0.0, 0.0, 1.0};
    const Solid* faceOwner = nullptr;
    std::vector<std::uint32_t> faces;
    const Curve* curve = nullptr;
    std::array<double, 3> point{0.0, 0.0, 0.0};
    double angleStart = 0.0;
    double angleEnd = 0.0;
    // How the section is sized along the guide, about its point on the first
    // guide, relative to the section as drawn. Constant by `scale`; Blend from
    // `scaleStart` to `scaleEnd`, linear or cubic with flat ends, in length;
    // ScaleCurve and ScalePoint by the distance to the matching point of
    // `scaleCurve` or to `scalePoint` over that distance at the section; Area
    // and Perimeter so that the section has the area or perimeter running
    // linearly from `lawStart` to `lawEnd`. With two guides, Uniform scales the
    // section by the distance between the guides, Lateral stretches it along
    // the line between them only; with three, the section follows all three.
    enum class Scaling { Constant, Blend, ScaleCurve, ScalePoint, Area, Perimeter, Uniform, Lateral };
    Scaling scaling = Scaling::Constant;
    double scale = 1.0;
    bool cubic = false;
    double scaleStart = 1.0;
    double scaleEnd = 1.0;
    const Curve* scaleCurve = nullptr;
    std::array<double, 3> scalePoint{0.0, 0.0, 0.0};
    double lawStart = 0.0;
    double lawEnd = 0.0;
    // A second and a third guide, each matched to the first at the same
    // fraction of its length, or where the plane square to `spine` crosses it.
    const Curve* guide2 = nullptr;
    const Curve* guide3 = nullptr;
    const Curve* spine = nullptr;
    // From the one section to the end of the guide only (to its start when the
    // section sits at the end), rather than along the whole guide.
    bool endsOfGuides = false;
  };
  // Sections, each one chain, all open or all closed, swept along one guide
  // where they lie, blended from one to the next in their order along the guide
  // (by the point of the guide nearest each centre), each turned to run as the
  // one before. Named as `throughCurves`, after the section nearest the start.
  // Any option past Fixed, Forced, Vector square to the guide and Constant
  // scaling takes one section and smooth guides: the section is placed along
  // the guides at even steps and the body made through the copies.
  static Solid swept(std::span<const Curve* const> sections, std::span<const std::string> labels, const Curve& guide,
                     const SweptOptions& options, const std::string& prefix);
  // How a fill or a bridge meets the face of an edge it starts from: through
  // the edge only, also tangent to the face, also with its curvature.
  enum class Continuity { G0, G1, G2 };
  // A side of a fill or a bridge: a curve, and the body it was taken from when
  // its edges are edges of a body. Past G0, each edge takes the continuity
  // from the one face of `support` it bounds; a curve of no body is G0.
  struct FillSide {
    const Curve* curve = nullptr;
    const Solid* support = nullptr;
    Continuity continuity = Continuity::G0;
  };
  // Faces of `owner` a fill is made tangent to, past G0, along the edges of
  // its boundary that lie on them, before the face of an edge's own sheet: a
  // curve lying on one is no longer G0, and the face picked tells which of the
  // two faces of an edge of a solid the fill continues.
  struct ConstraintFaces {
    const Solid* owner = nullptr;
    std::vector<std::uint32_t> faces;
  };
  // A sheet of one face, named prefix + ":face", over the closed loop the
  // sides make, passing through `points`.
  static Solid fillSurface(std::span<const FillSide> boundary, std::span<const std::array<double, 3>> points, const std::string& prefix,
                           const ConstraintFaces& constraints);
  static Solid fillSurface(std::span<const FillSide> boundary, std::span<const std::array<double, 3>> points, const std::string& prefix);
  // The fill of `fillSurface` through `center`, or through no point with the
  // point of it nearest its centre of area without, cut into one face per edge
  // of its boundary by curves on its surface from that point to each corner:
  // the faces, named prefix + ":face:1" on, in order round the loop, are
  // pieces of one surface and continuous to any order across those curves.
  // The shape of an n-sided surface at its centre, by sliders of 0 to 100,
  // 50 leaving the fill as it is without them. The frame is that of the fill
  // without them at its centre: z along its normal, x toward the start of the
  // first reference square to it. Position moves the centre by up to half
  // the radius of a disc of the fill's area along x, y and z; Tilting turns
  // the normal at the centre by up to 45 degrees toward x and y, the centre
  // kept. `flat` scales the curvature at the centre: 0 by 3, 100 by 0.
  struct CenterControl {
    enum class Mode { Position, Tilting };
    Mode mode = Mode::Position;
    double x = 50.0;
    double y = 50.0;
    double z = 50.0;
    double flat = 50.0;
  };
  static Solid nSidedTriangular(std::span<const FillSide> boundary, const std::optional<std::array<double, 3>>& center, const std::string& prefix,
                                const ConstraintFaces& constraints, const CenterControl& control);
  // `fillSurface` through `center`, its centre moved along its normal by
  // Center Flat as by `CenterControl::z`.
  static Solid nSidedTrimmed(std::span<const FillSide> boundary, const std::optional<std::array<double, 3>>& center, const std::string& prefix,
                             const ConstraintFaces& constraints, double centerFlat);
  struct BridgeOptions {
    // The second edge is run from the end nearest the start of the first;
    // `reverse` runs it the other way.
    bool reverse = false;
    // How far the surface keeps the tangent of a G1 side, as a fraction of
    // the span between the edges: `magnitude1` all along the first edge, or
    // with `linear` from `magnitude1` at the start of the bridge to
    // `magnitude1End` at its end; likewise for the second edge.
    double magnitude1 = 1.0;
    double magnitude2 = 1.0;
    bool linear = false;
    double magnitude1End = 1.0;
    double magnitude2End = 1.0;
    // The direction a G1 or G2 side leaves its face in: toward the matched
    // point of the other edge in the face's tangent plane, along the line of
    // parameters of the face that crosses the edge, or square to the edge.
    enum class Flow { NotSpecified, Isoparametric, Perpendicular };
    Flow flow = Flow::Perpendicular;
    // The part of each edge bridged, as fractions of its length from the end
    // the bridge starts at, both moved on by `offset` and kept on the edge.
    double start1 = 0.0;
    double end1 = 1.0;
    double offset1 = 0.0;
    double start2 = 0.0;
    double end2 = 1.0;
    double offset2 = 0.0;
  };
  // A sheet of one face, named prefix + ":face", joining two sides of one open
  // edge each, G0, G1 or G2, its edges within 0.00001 of them.
  static Solid bridge(const FillSide& first, const FillSide& second, const BridgeOptions& options, const std::string& prefix);
  struct LawExtensionOptions {
    // Angle 0 runs along the vector made square to the curve; without, away
    // from the face of each edge in its tangent plane, 90 degrees along its normal.
    bool alongVector = false;
    std::array<double, 3> vector{0.0, 0.0, 1.0};
    // Each law takes the fraction of the length of the chain from its start;
    // the angle is in degrees.
    std::function<double(double)> length = [](double) { return 10.0; };
    std::function<double(double)> angle = [](double) { return 0.0; };
    // As far on the other side of the curve.
    bool symmetric = false;
    // When given, the other side of the curve runs as far as this law.
    std::function<double(double)> otherLength;
    // Faces the angle is measured from in place of the face of each edge: a
    // curve lying on one of them takes it, a curve that is no edge of it
    // leaving it toward the tangent crossed with its normal.
    ConstraintFaces faces;
  };
  // A law of the distance of `curve` from a straight `baseLine`, by the
  // fraction of the base line from its start, or its end with `reverse`: the
  // distance is signed, positive on the side the curve strays most to. Throws
  // when the curve does not run the whole base line once.
  static std::function<double(double)> lawOfCurve(std::span<const FillSide> curve, const FillSide& baseLine, bool reverse);
  static Solid lawExtension(std::span<const FillSide> base, const LawExtensionOptions& options, const std::string& prefix);
  // A sheet of one face, named prefix + ":face", through a mesh of chains:
  // two or more primaries in order, crossed by two or more open crosses in
  // order, each primary meeting each cross within `tolerance`. The first and
  // the last primary and cross bound it, with the continuity of their side;
  // the others pass through it. Closed primaries whose last cross is the
  // first again close round, G0 only, into a solid when the ends are points
  // or flat, its ends named prefix + ":start" and ":end".
  struct MeshOptions {
    // Where the surface runs when a primary and a cross miss each other within
    // the tolerance: half-way, through the primaries, or through the crosses.
    enum class Emphasis { Both, Primary, Cross };
    Emphasis emphasis = Emphasis::Both;
    // A point before the first primary or after the last, which every cross
    // passes through; the surface closes to it. Only at G0.
    std::optional<std::array<double, 3>> startPoint;
    std::optional<std::array<double, 3>> endPoint;
    // Runs each cross between two primaries at the same fraction of the
    // length of this curve, so that the lines across the crosses keep to the
    // planes square to it. The first and last primaries lie in such planes.
    const Curve* spine = nullptr;
    // A mesh that closes round stays a sheet.
    bool sheet = false;
  };
  static Solid throughCurveMesh(std::span<const FillSide> primaries, std::span<const FillSide> crosses, double tolerance, const std::string& prefix,
                                const MeshOptions& options);
  static Solid throughCurveMesh(std::span<const FillSide> primaries, std::span<const FillSide> crosses, double tolerance, const std::string& prefix);
  // This sheet with its holes filled and sewn in, a solid when it closes: the
  // holes through the edges given, or all of them without. The outer edge of
  // the sheet is a hole only when filling it closes a solid of some volume.
  // Each fill is named prefix + ":hole:" + the first in order of the names of
  // its edges, without their rank, then "#2", "#3" for the smaller holes
  // whose edges bear the same name.
  Solid openingsPatched(std::span<const std::uint32_t> edgeIds, Continuity continuity, const std::string& prefix) const;
  static Solid readStep(const std::filesystem::path& file);
  // A facet body: one planar face for each triangle, sharing edges and vertices, a solid when the mesh
  // is closed and a shell otherwise. Its faces are named prefix + "#" + rank of the triangle. It is drawn
  // from at most `displayLimit` triangles, `facetLimits().display` when 0.
  static Solid facets(const FacetMesh& mesh, const std::string& prefix, std::size_t displayLimit = 0, double featureAngle = facetFeatureAngle);
  // A closed mesh made a valid solid, the coplanar triangles merged into one face; refused otherwise.
  static Solid solidOfFacets(const FacetMesh& mesh, const std::string& prefix);
  // The triangles of the faces of a facet body, where it is now: faces of more than three vertices are fanned.
  FacetMesh facetMesh() const;
  // Null unless a facet body whose edge and vertex names need nothing but the faces around them: no two
  // edges and no two vertices between the same faces.
  std::shared_ptr<const FacetNaming> facetNaming() const;
  // `facetMeasures` of `facetMesh`, kept from when the body was made.
  FacetMeasures triangleMeasures() const;
  // Indexed by edge id from 1, as the ranges of `Mesh`: true where the two planar faces of the edge turn by
  // more than `featureAngle` (radians), or where the edge has not two faces.
  std::vector<bool> foldEdges(double featureAngle) const;

  Solid(Solid&&) noexcept;
  Solid& operator=(Solid&&) noexcept;
  ~Solid();

  bool sheet() const;
  // The solid between a sheet moved along the normals of its faces by a first
  // and by a second offset. Its faces are named prefix + ":first:" and
  // ":second:" + the face of the sheet they run along, and prefix + ":side".
  Solid thickened(double first, double second, const std::string& prefix) const;
  // The same, each face between its own pair of offsets, indexed by face id from 1. All thicken to one side.
  // The offset of a face carries over to the faces it runs into without a corner, so the pairs of two such
  // faces are to be the same: the caller thickens those apart.
  Solid thickened(std::span<const std::array<double, 2>> offsets, const std::string& prefix) const;
  // The flat face `faceId` of this solid wrapped round a cylinder by arc length: its point at `a` along `flat.x`
  // and `s` along `flat.y` from `flat.origin` goes to the angle s / `neutral` about the axis through
  // `flat.origin` + `radius` x `flat.normal` along `flat.x`, turning from -`flat.normal` toward `flat.y`. The
  // solid lies between the radii `inner` and `outer` over that region, its sides along the radii, its faces
  // named prefix + ":inner", ":outer" and ":side". What a cutout made across a flat bend becomes once rebent.
  Solid wrappedFace(std::uint32_t faceId, const Frame& flat, double radius, double neutral, double inner, double outer, const std::string& prefix) const;
  struct SewOptions {
    double tolerance = 1e-6;
    // Faces that lie on one surface across a sewn edge become one face, named
    // after the first of them, the target's before the tools'.
    bool optimizeFaces = false;
    // Filled, when given, with the ids in the result of the edges the sewing
    // joins where two faces meet at a corner.
    std::vector<std::uint32_t>* notTangent = nullptr;
    // Put before the names of the faces of the target, of the tools: a body
    // kept besides the result keeps its own names.
    std::string targetPrefix;
    std::string toolPrefix;
  };
  // This sheet and others joined along the edges they share within a
  // tolerance; a solid when they enclose a volume. Every face keeps its name.
  Solid sewn(std::span<const Solid* const> tools, const SewOptions& options) const;

  // What a sheet is trimmed by. A plane cuts it wherever it crosses; a face,
  // only where the face itself reaches. A curve is projected onto the sheet:
  // along the normals of its faces, or along a direction, through both sides of
  // the curve or only ahead of it.
  struct SheetBoundary {
    enum class Kind { Plane, Face, Curve };
    enum class Projection { NormalToFace, AlongVector };
    Kind kind = Kind::Plane;
    Frame plane{};
    const Solid* owner = nullptr;
    std::uint32_t face = 0;
    const Curve* curve = nullptr;
    Projection projection = Projection::NormalToFace;
    std::array<double, 3> direction{0.0, 0.0, 1.0};
    bool bothSides = true;
  };
  // The sheet cut along its boundaries into regions; the region nearest to
  // `point` is the one kept, or the one thrown away. What remains is one sheet
  // per separate piece, the piece nearest to `point` first. A face cut in
  // pieces keeps its name, the pieces told apart as everywhere else.
  std::vector<Solid> trimmedSheet(std::span<const SheetBoundary> boundaries, const std::array<double, 3>& point, bool keep) const;
  // How a sheet is continued past an edge: on its own surface, or along its
  // tangent plane at the edge.
  enum class SheetExtension { NaturalCurvature, Tangent };
  // How the boundaries next to an extended edge go on along the extension.
  // On a planar face: Automatic follows their own lines, which must be
  // straight; Tangent follows their tangent at the corner, a curve kept and a
  // straight edge added; Orthogonal goes square to the extended edge. On any
  // other face the sides follow the lines of parameters of the surface, and
  // Orthogonal is refused where those are not square to the edge.
  enum class EdgeExtension { Automatic, Tangent, Orthogonal };
  // The sheet grown by `distance` past each edge given, which must lie on its
  // boundary, measured across the edge on the surface. An edge must be a side
  // of a face bounded by lines of its parameters, or a straight edge of a
  // planar face. Every face keeps its name.
  Solid sheetExtended(std::span<const std::uint32_t> edgeIds, double distance, SheetExtension shape, EdgeExtension edgeShape = EdgeExtension::Automatic) const;
  // One side of a trim and extend. Its edges, on the boundary of a sheet, are
  // extended first, as far as needed to cross the other side; its faces, or
  // the faces of its edges, are what trims the other side. A side may be a
  // plane instead, which trims only. A side given by edges keeps the part away
  // from them; one given by faces, the part the normals of the other side's
  // faces look away from (a plane: its normal). `reverse` keeps the rest.
  struct TrimSide {
    const Solid* body = nullptr;
    std::vector<std::uint32_t> edges;
    std::vector<std::uint32_t> faces;
    std::optional<Frame> plane;
    bool reverse = false;
  };
  // The target sheet extended at its edges until it crosses the tool, the
  // tool extended at its edges as a limit only, and the target trimmed there,
  // the side kept turned by the tool's `reverse`. What remains is one sheet
  // per piece, as `trimmedSheet` gives them.
  static std::vector<Solid> trimmedToTool(const TrimSide& target, const TrimSide& tool, SheetExtension shape, EdgeExtension edgeShape = EdgeExtension::Automatic);
  // Both sheets extended at their edges until they cross, each trimmed where
  // the other crosses it inside (a sheet the other only touches along its open
  // edges stays whole) and the two sewn into one sheet, which comes first;
  // further pieces of either follow. Every face keeps its name.
  static std::vector<Solid> cornered(const TrimSide& target, const TrimSide& tool, SheetExtension shape);
  // A side of a face blend: faces of one body, whose normals, turned by
  // `reverse`, point toward the centre of the ball.
  struct BlendFaces {
    const Solid* body = nullptr;
    std::vector<std::uint32_t> faces;
    bool reverse = false;
  };
  // A ball of `radius` rolled between the two sides. Trimmed, the result is
  // the body of the first side with the blend attached: a solid loses or gains
  // the corner between the sides, sheets are cut where the ball touches them
  // and sewn with the blend into one body. Untrimmed, the blend alone as a
  // sheet. Its faces are named `<prefix>:face`.
  // The cross-section of a face blend. Conic: as `ConicSection`, between the
  // contacts of the ball of the boundary radius. Curvature: a curve of degree 4
  // between those contacts, tangent to both faces and of their curvature across
  // the blend; its second poles stand `depth` of the way from each contact to
  // the corner of the tangents, `depth` strictly between 0 and 1.
  struct BlendShape {
    enum class Kind { Circular, Conic, Curvature };
    Kind kind = Kind::Circular;
    ConicSection conic = {};
    double depth = 0.5;
    // When positive, the section is asymmetric: its centre is `radius` from the
    // first side and this from the second, the contacts its feet on them. Conic
    // by boundary and rho, or curvature, only.
    double secondOffset = 0.0;
    // When given, rho by the fraction of the length of the blend from its start,
    // in place of `conic.rho`: the blend must run in one piece, and starts at
    // its end of least X, then Y, then Z. Conic by boundary and rho only.
    std::function<double(double)> rhoLaw;
  };
  // `radius` is the boundary radius, or the first offset of an asymmetric
  // section, unused by a conic of center radius and rho.
  static Solid faceBlended(const BlendFaces& first, const BlendFaces& second, double radius, bool trim, const std::string& prefix, const BlendShape& shape);
  static Solid faceBlended(const BlendFaces& first, const BlendFaces& second, double radius, bool trim, const std::string& prefix);
  // This body with the region the open edges of the sheet `tool` enclose on it
  // replaced by `tool`, sewn within `tolerance`: the smaller of the two
  // regions, or the other with `reverse`. A solid stays a solid.
  Solid patched(const Solid& tool, bool reverse, double tolerance) const;
  // The faces given, of a sheet or of a solid, moved along their normals by a
  // distance: one sheet for each set of them that touch. Each face is named
  // prefix + ":" + the face it was moved from.
  std::vector<Solid> offsetSurface(std::span<const std::uint32_t> faceIds, double distance, const std::string& prefix) const;
  // Sets of faces, each moved by its own distance; a face in two sets is refused.
  struct OffsetSet {
    std::vector<std::uint32_t> faces;
    double distance = 0.0;
  };
  // A face left out of a partial offset, and why.
  struct OffsetSkip {
    std::uint32_t face = 0;
    std::string reason;
  };
  // With `skipped`, the result is partial: the faces that cannot be offset are
  // left out and listed there instead of refusing the whole; refused only when
  // none can be.
  std::vector<Solid> offsetSurface(std::span<const OffsetSet> sets, const std::string& prefix, std::vector<OffsetSkip>* skipped = nullptr) const;
  // One face moved along its normal by a distance that varies over it: the
  // distances at four points, each given by fractions from 0 to 1 of the ranges
  // of the two parameters of the face, and between them the law
  // d = c0 + c1 s + c2 t + c3 s t through the four, s and t being the fractions
  // (Linear) or 3x^2 - 2x^3 of them (Cubic). One sheet of one face named
  // prefix + ":" + the face moved.
  struct VariableOffset {
    std::uint32_t face = 0;
    std::array<double, 4> distances{};
    std::array<std::array<double, 2>, 4> points{{{0.0, 0.0}, {1.0, 0.0}, {1.0, 1.0}, {0.0, 1.0}}};
    bool cubic = false;
  };
  Solid variableOffset(const VariableOffset& offset, const std::string& prefix) const;
  // One face cut into regions by curves projected along its normals, each
  // region moved along the normal by its own distance or bridging the regions
  // around it. A region is designated by the point nearest to it; the others
  // move by `offset`. A bridge goes from each region it touches to the next by
  // their distances weighted by the inverse of the distance to each, squared
  // for a tangent bridge. Without `original`, a new sheet whose faces are named
  // prefix + ":" + the face; with it, this body with the face replaced, the
  // pieces keeping its name, its edges where the regions along them stay at 0.
  struct OffsetFaceRegion {
    std::array<double, 3> point{};
    bool bridge = false;
    double offset = 0.0;
  };
  struct VariableOffsetFace {
    std::uint32_t face = 0;
    std::vector<const Curve*> boundaries;
    std::vector<OffsetFaceRegion> regions;
    double offset = 0.0;
    bool tangent = false;
    bool original = false;
  };
  Solid variableOffsetFace(const VariableOffsetFace& offset, const std::string& prefix) const;
  // The body taken apart along edges shared by two faces: one sheet for each
  // piece that no longer holds together, the piece of the first face first.
  // Every face keeps its name.
  std::vector<Solid> unsewn(std::span<const std::uint32_t> edgeIds) const;
  // The same, along the edges the faces given share with the others: the faces
  // that are not given come first.
  std::vector<Solid> facesUnsewn(std::span<const std::uint32_t> faceIds) const;
  // A face given back the whole of its surface where the surface is bounded,
  // and the box of its parameters where it is not: a plane takes the rectangle
  // around the face, a cylinder its full turn between the ends of the face. A
  // sheet of one face, named `name`.
  Solid untrimmedFace(std::uint32_t faceId, const std::string& name) const;

  // Shares the shape: an algorithm that changes its input in place, tolerances or triangulation, changes both.
  Solid copy() const;
  // No shape at all: what stands for a body known by its name only, as a lightweight part's are.
  static Solid none();
  // Shares no topology with this solid, so that nothing done to one changes the other.
  Solid detached() const;
  // One solid for each separate lump, each face keeping its name; a solid in
  // one piece gives a copy of itself.
  std::vector<Solid> lumps() const;

  ShapeStats stats() const;
  // The largest tolerance of its vertices, edges and faces.
  double maxTolerance() const;
  double volume() const;
  // The centre of its volume, or of its area for a sheet, without the moments `massProperties` works out.
  std::array<double, 3> centreOfMass() const;
  MassProperties massProperties() const;
  Mesh tessellate(double linearDeflection) const;
  // A facet body over `facetDisplayLimit` triangles: its mesh is the decimated copy made with it,
  // whatever the tolerance, while every measure and export reads the triangles it was made of.
  bool simplifiedDisplay() const;
  // A facet body: drawn from the mesh made with it, its edges drawn already only where it folds.
  bool drawnFromFacets() const;
  // As `tessellate`, on a deep copy: the mesh kept on the solid, which a mesher refines but never
  // coarsens, is neither reused nor changed.
  Mesh tessellateCopy(double linearDeflection) const;
  Solid filletEdges(std::span<const std::uint32_t> edgeIds, double radius, std::uint32_t featureTag = 0) const;
  Solid chamferEdges(std::span<const std::uint32_t> edgeIds, double distance, std::uint32_t featureTag = 0) const;
  // A blend runs along the whole chain of edges that continue an edge given
  // without a corner. Each new face is named namePrefix + ":" + the name of the
  // edge or of the vertex it replaces.
  Solid filletEdges(std::span<const BlendSet> sets, const std::string& namePrefix) const;
  Solid chamferEdges(std::span<const std::uint32_t> edgeIds, const ChamferSection& section,
                     const std::string& namePrefix) const;
  // All sets are built in one operation. Of several sets, a refusal names the
  // first one that fails on its own, counted from 1, or says they fail together.
  // `filletEdges` with `BlendSet`s refuses the same way.
  Solid chamferEdges(std::span<const ChamferSet> sets, const std::string& namePrefix) const;
  // The edges given and those that continue them without a corner.
  std::vector<std::uint32_t> tangentChain(std::span<const std::uint32_t> edgeIds) const;
  // The entities of a kind next to an entity: the edges and the vertices of a
  // face, the faces an edge separates, the edges that meet at a vertex; and,
  // of the same kind, the faces that share an edge with a face. In the order
  // of their ids.
  std::vector<std::uint32_t> neighbours(EntityKind kind, std::uint32_t id, EntityKind wanted) const;
  // The edges of a face that bound nothing: its seams, along which the face's own wires run
  // both ways, and its degenerated edges. A free edge of a sheet is not one of them.
  std::vector<std::uint32_t> seamsOf(std::uint32_t faceId) const;
  // A face with the faces it runs into without a corner, and those they run into in turn.
  std::vector<std::uint32_t> tangentFaces(std::uint32_t faceId) const;
  // Refused when the tool does not touch the solid or adds nothing to it.
  // Faces of the tool lying in the surface of a face they touch merge with it.
  Solid united(const Solid& tool) const;
  // Refused when the tool removes nothing. With `mergePieces`, pieces of one face left touching,
  // and faces of the tool in the surface of a face of the body they meet, merge; the names of a
  // result where nothing merges are those without it. Edits that look a face up by name after an
  // inner boolean leave it off.
  Solid subtracted(const Solid& tool, bool mergePieces = false) const;
  // Refused when the two have nothing in common or when the solid lies entirely in the tool.
  // `mergePieces` as for `subtracted`.
  Solid intersected(const Solid& tool, bool mergePieces = false) const;
  // A helical groove of the 60 degree basic profile of ISO 68-1, cut in a cylindrical face: from the
  // major diameter down to the minor one round a shaft, from the minor diameter up to the major one in a
  // hole, flat at the root. `from` and `to` are where the middle of the groove is at its first and last
  // turn, measured along `axis.direction` from `axis.point`, which lies on the axis of the face.
  struct HelicalThread {
    Axis axis;
    double from = 0.0;
    double to = 0.0;
    double pitch = 0.0;
    double majorDiameter = 0.0;
    double minorDiameter = 0.0;
    // That of the face it is cut in: the groove reaches past it, so as not to leave a skin of material.
    double faceRadius = 0.0;
    bool internal = false;
    bool leftHand = false;
    // The cut is given up past it.
    double seconds = 30.0;
  };
  // Refused in words when the profile does not fit the pitch, the sweep or the cut fails, or the time runs out.
  // The faces of the groove are named prefix + ":flank:" + the side of its section, and its ends prefix + ":start" and ":end".
  Solid threadCut(const HelicalThread& thread, const std::string& prefix) const;
  // Unites or subtracts several tools in one operation, tools that touch or overlap one another
  // included. A whole face keeps the name one by one gives; the pieces of a face cut by several
  // tools are named by their neighbours in the result, which one by one may name otherwise.
  // Empty when a tool leaves no face that is neither the body's nor an earlier tool's, a union holds a solid apart from the body, or the
  // result is invalid: the caller then applies them one by one, which says which tool is refused.
  // A union always merges as `united` does; a subtraction as `subtracted` with `mergePieces`.
  std::optional<Solid> combinedAtOnce(std::span<const Solid* const> tools, bool unite, bool mergePieces = false) const;
  double commonVolume(const Solid& other) const;
  double distanceTo(const Solid& other) const;

  // The four operations below cut a tool, this solid, at a limit. They keep
  // the pieces that touch its face named anchorFace and name capName the
  // faces the limit leaves on them.
  //
  // Cut by one face of another solid, which must cross the tool entirely; or by several, which
  // together must.
  Solid trimmedAtFace(const Solid& owner, std::uint32_t faceId, const std::string& anchorFace,
                      const std::string& capName) const;
  Solid trimmedAtFaces(const Solid& owner, std::span<const std::uint32_t> faceIds, const std::string& anchorFace,
                       const std::string& capName) const;
  Solid trimmedAtPlane(const Frame& plane, const std::string& anchorFace, const std::string& capName) const;
  // What is left of the tool outside an obstacle.
  Solid stoppedAt(const Solid& obstacle, const std::string& anchorFace, const std::string& capName) const;
  // The part of the tool inside a body; of several pieces, those nearest to the anchor face.
  Solid firstLumpInside(const Solid& body, const std::string& anchorFace, const std::string& capName) const;

  // Hollows the solid, leaving walls of the thickness given, inside its faces or
  // outside them. The faces listed are removed and leave openings; with none
  // the result is closed around a void. A wall face is named namePrefix +
  // ":offset:" + the face it runs along, the face around an opening
  // namePrefix + ":rim:" + the face removed.
  // A face listed in `alternate` gets its own wall thickness instead.
  Solid shelled(std::span<const std::uint32_t> removedFaceIds, double thickness, bool outward,
                const std::string& namePrefix,
                std::span<const std::pair<std::uint32_t, double>> alternate = {}) const;
  // Tilts faces by an angle in degrees about their intersection with a plane,
  // which stays where it is. Positive, the solid narrows along the direction
  // from that plane.
  Solid drafted(std::span<const std::uint32_t> faceIds, const Frame& stationaryPlane,
                const std::array<double, 3>& direction, double angle) const;
  // Each face tilted by its own angle, in one operation.
  Solid drafted(std::span<const std::pair<std::uint32_t, double>> faceAngles, const Frame& stationaryPlane,
                const std::array<double, 3>& direction) const;
  // Each edge stays where it is and the face it bounds along the direction
  // from it tilts about it by the angle of the edge, in one operation. The
  // sign is that of `drafted`.
  Solid draftedFromEdges(std::span<const std::pair<std::uint32_t, double>> edgeAngles,
                         const std::array<double, 3>& direction) const;
  // Moves faces along their normals, outwards when the distance is positive.
  Solid facesOffset(std::span<const std::uint32_t> faceIds, double distance) const;
  // The five operations below edit faces whatever made them; every face that
  // remains keeps its name.
  //
  // Removes faces and closes the wound by extending the faces around it. With a cap, the wound is
  // closed by that plane instead: the faces around are trimmed or prolonged up to it.
  Solid facesDeleted(std::span<const std::uint32_t> faceIds, const std::optional<Frame>& cap = std::nullopt) const;
  // Each face moved along its normal by its own distance.
  Solid facesOffsetEach(std::span<const std::pair<std::uint32_t, double>> offsets) const;
  // Moves faces along their normals like `facesOffset`, and rebuilds with
  // their radius the blends that run into them.
  Solid regionOffset(std::span<const std::uint32_t> faceIds, double distance) const;
  // Moves faces rigidly. Planar faces that are only translated move along
  // their normals and their neighbours follow; one planar face that turns is
  // tilted into its new plane. Any other set, or every set when cutAndPaste,
  // must be a whole pocket, hole or boss: the body is healed without it and
  // it is cut or added again where it goes. A set that is not is grown to
  // the rest of its feature first (`facesAdded`).
  Solid facesMoved(std::span<const std::uint32_t> faceIds, const Motion& motion, bool cutAndPaste) const;
  // Copies a whole pocket, hole or boss, given by all its faces, to each
  // place a motion takes it to, and cuts or adds it there. The faces of each
  // copy are named prefixes[k] + the name of the face they copy.
  Solid facesCopied(std::span<const std::uint32_t> faceIds, std::span<const Motion> motions,
                    std::span<const std::string> prefixes) const;
  // Lays a planar face in a plane; its neighbours are extended or cut to follow.
  Solid faceReplaced(std::uint32_t faceId, const Frame& plane) const;
  // Rebuilds blends of constant radius, with the blends that continue them
  // tangentially, with another radius. Each keeps its name.
  Solid blendsResized(std::span<const std::uint32_t> faceIds, double radius) const;
  // The round hole a face or a few faces belong to: simple, counterbored or
  // countersunk, through, flat or with a tip.
  HoleForm holeOf(std::span<const std::uint32_t> faceIds) const;
  // Every round hole of the body whose bore is closed all round: a concave
  // blend or the round end of a slot is not one.
  std::vector<HoleForm> holes() const;
  // That hole drilled again with another form on the same axis and entry: its
  // faces are deleted, the body healed, and the new hole cut. A face of the new
  // hole takes the name of the face that had its role; a new role is named
  // namePrefix + ":" + the role.
  Solid holeResized(std::span<const std::uint32_t> faceIds, const HoleForm& wanted, const std::string& namePrefix) const;
  // Copies. Each face is named namePrefix + its name here.
  Solid transformed(const Motion& motion, const std::string& namePrefix) const;
  Solid translated(const std::array<double, 3>& vector, const std::string& namePrefix) const;
  Solid rotated(const Axis& axis, double angle, const std::string& namePrefix) const;
  Solid mirrored(const Frame& plane, const std::string& namePrefix) const;
  Solid scaled(const std::array<double, 3>& centre, double factor) const;
  // Every face, edge and vertex carried from a base curve onto a control curve.
  // A point is placed by the arc length of its foot on the base and its offset
  // from it in the rotation-minimizing frame of the base; it lands at the
  // matching arc length of the control, at the same offset in the control's
  // frame turned about it by the twist. Both curves run on straight beyond
  // their ends. The two frames agree at the start of the control after the
  // least rotation from one tangent to the other, so a curve laid on itself
  // changes nothing. Topology and face names are kept; every face becomes a
  // B-spline fitted on its own parameters.
  struct CurveShaping {
    const Curve* base = nullptr;
    const Curve* control = nullptr;
    // Off, the length of the base is stretched onto the rest of the control.
    bool keepBaseLength = true;
    // Where the start of the base lands, as a fraction of the control's length.
    double start = 0.0;
    // In degrees, by the fraction of the base's length.
    std::function<double(double)> twist;
    // Unset keeps the kind of the body; true asks a closed result to be a solid,
    // false makes a solid a sheet.
    std::optional<bool> solid;
    // The largest distance allowed between a fitted face or edge and its exact image.
    double tolerance = 0.01;
  };
  // `deviation` receives the largest distance found between a fit and its image.
  Solid shapedByCurve(const CurveShaping& shaping, double* deviation = nullptr) const;
  // The same solid seen where a placement puts it. Its geometry is shared, not
  // copied, and its ids and names are those of this one.
  Solid placed(const Placement& placement) const;
  // The solid written as text with the names of its faces: what a part keeps
  // of geometry it does not build itself. Read back, each face is named
  // namePrefix + the name it had, and has the id it had.
  std::string toText() const;
  // The faces given, as a sheet of their own; each keeps its name.
  Solid facesAsSheet(std::span<const std::uint32_t> faceIds) const;
  // `checkedOnly` refuses a text written before texts carried their size and checksum, which is read
  // unchecked otherwise.
  static Solid fromText(const std::string& text, const std::string& namePrefix, bool checkedOnly = false);
  // The lowest and highest corners of the box around the solid.
  std::array<std::array<double, 3>, 2> box() const;
  // Faces and edges of a copy whose faces lying on one surface, and edges on one curve, are merged,
  // pieces of one circle or line parted only where a seam ends counting as one edge, and two faces of one
  // surface that meet along an edge counting as one face; `seams` counts its edges bounding one face on both
  // sides, those between two faces of one surface, and its degenerate edges.
  struct Unified {
    int faces = 0;
    int edges = 0;
    int seams = 0;
  };
  Unified unified() const;
  // What lies behind a plane, the side its normal points to being removed. The
  // faces of the cut are named cutName.
  Solid trimmed(const Frame& plane, const std::string& cutName) const;
  // The pieces this solid is cut into by the faces `faceIds` of `tool`, or by
  // all its faces when none are given, each with whether it lies on the side
  // their normals point to: outwards for the faces of a solid, as the faces
  // are oriented for a sheet. A single face of a solid that leaves this one
  // whole is tried again over the whole of its surface, as `untrimmedFace`
  // bounds it. Refused when the faces leave the solid in one piece or end
  // inside it. The faces of the cut are named cutName; each piece shares no
  // topology with the others.
  std::vector<SolidPiece> splitBy(const Solid& tool, std::span<const std::uint32_t> faceIds, const std::string& cutName) const;
  // A sheet cut by a plane: each connected piece on either side, ahead when
  // on the side its normal points to. Refused when the plane leaves it whole.
  std::vector<SolidPiece> sheetSplitBy(const Frame& plane) const;
  // The pieces of `splitBy` that lie behind the faces, or ahead of them with
  // `keepAhead`, as one body. Refused when nothing would remain.
  Solid trimmedBy(const Solid& tool, std::span<const std::uint32_t> faceIds, bool keepAhead, const std::string& cutName) const;

  // `units` "mm" or "in": the length unit the file is written in.
  void writeStep(const std::filesystem::path& file, const std::string& units = "mm", const std::string& product = {}) const;
  // `product` names the product of the file; empty, the library names it.
  std::string toStep(const std::string& units = "mm", const std::string& product = {}) const;

  // The names of the blend faces that the move of faces which made this solid
  // removed because the edge they rounded vanished; empty after any other edit.
  std::vector<std::string> blendsDropped() const;
  // The other faces that move of faces swallowed: passed whole, or merged with a face moved flush
  // with them. Empty after any other edit.
  std::vector<std::string> facesAbsorbed() const;
  // The names of the faces that the move of faces which made this solid took
  // with those given, as the rest of the pocket, hole or boss they belong to,
  // or the faces they run smoothly into; empty after any other edit.
  std::vector<std::string> facesAdded() const;
  // Indexed by id - 1.
  std::vector<std::string> faceNames() const;
  std::vector<std::string> edgeNames() const;
  // As many as `edgeNames` and `vertexNames` give, without naming them.
  std::size_t edgeCount() const;
  std::size_t vertexCount() const;
  std::vector<std::string> vertexNames() const;
  std::optional<std::uint32_t> edgeByName(std::string_view name) const;
  std::optional<std::uint32_t> faceByName(std::string_view name) const;
  std::optional<std::uint32_t> vertexByName(std::string_view name) const;
  // The plane of a face, oriented outwards, with the axes of `planeFrame`.
  // Empty if the face is not planar.
  std::optional<Frame> planarFaceFrame(std::uint32_t faceId) const;
  // Without `area`, which is integrated over the face, the call is cheap.
  FaceGeometry faceGeometry(std::uint32_t faceId, bool withArea = true) const;
  // The degrees and the distinct knots of a face whose surface is a B-spline;
  // degrees 0 and no knots for any other surface.
  struct FaceSpans {
    int uDegree = 0;
    int vDegree = 0;
    std::vector<double> uKnots;
    std::vector<double> vKnots;
  };
  FaceSpans faceSpans(std::uint32_t faceId) const;
  EdgeGeometry edgeGeometry(std::uint32_t edgeId) const;
  // At `samples` lengths evenly spaced from the start of the edge to its end.
  std::vector<CurvatureSample> edgeCurvature(std::uint32_t edgeId, std::size_t samples) const;
  // On a mesh of the face within `deflection`.
  FaceCurvature faceCurvature(std::uint32_t faceId, double deflection) const;
  // At `samples` lengths evenly spaced along an edge between two faces, or the two sides of a seam.
  std::vector<ContinuitySample> edgeContinuity(std::uint32_t edgeId, std::size_t samples) const;
  // The edges each shared by two of the faces given.
  std::vector<std::uint32_t> edgesBetween(std::span<const std::uint32_t> faceIds) const;
  // The face cut by the planes `point . normal = offset + k * spacing`, `k` any
  // integer: `samples` points along each piece of each section, as `edgeCurvature`
  // gives them. More than 500 planes across the face are refused.
  std::vector<std::vector<CurvatureSample>> sectionCurvature(std::uint32_t faceId, const std::array<double, 3>& normal, double offset, double spacing,
                                                             std::size_t samples) const;
  std::array<double, 3> vertexPoint(std::uint32_t vertexId) const;
  // The point at a length along an edge from its start, and the unit tangent
  // there, in the sense that runs from the start of the edge to its end.
  struct CurvePoint {
    std::array<double, 3> point{};
    std::array<double, 3> tangent{};
  };
  CurvePoint edgePointAt(std::uint32_t edgeId, double arcLength) const;
  // The face nearest to a point, the point of it nearest, and its outward normal there.
  struct NearestFace {
    std::uint32_t face = 0;
    std::array<double, 3> point{};
    std::array<double, 3> normal{};
  };
  NearestFace nearestFace(const std::array<double, 3>& point) const;
  // Every face, and every edge, within `within` of a point, with its distance and
  // its point nearest; a face gives its outward normal there, zero where it has
  // none, and an edge its end vertices, `closed` when it has one.
  struct FaceNear {
    std::uint32_t face = 0;
    double distance = 0.0;
    std::array<double, 3> point{};
    std::array<double, 3> normal{};
  };
  std::vector<FaceNear> facesNear(const std::array<double, 3>& point, double within) const;
  struct EdgeNear {
    std::uint32_t edge = 0;
    double distance = 0.0;
    std::array<double, 3> point{};
    std::array<double, 3> start{};
    std::array<double, 3> end{};
    bool closed = false;
  };
  std::vector<EdgeNear> edgesNear(const std::array<double, 3>& point, double within) const;
  // The same on one face.
  NearestFace nearestOnFace(std::uint32_t faceId, const std::array<double, 3>& point) const;
  // The point of a face at fractions, from 0 to 1, of the ranges of its two
  // parameters, with its outward normal there. On a face that does not fill
  // those ranges the point may lie outside its edges.
  NearestFace facePointAt(std::uint32_t faceId, double u, double v) const;
  // The lowest and highest corners of the box around an entity.
  std::array<std::array<double, 3>, 2> bounds(EntityKind kind, std::uint32_t id) const;
  // The lowest and highest positions the solid reaches along a direction,
  // measured from origin.
  std::array<double, 2> extentAlong(const std::array<double, 3>& origin, const std::array<double, 3>& direction) const;
  // The lowest and highest positions the vertices of a face reach along a direction, measured from origin.
  std::array<double, 2> faceExtentAlong(std::uint32_t faceId, const std::array<double, 3>& origin,
                                        const std::array<double, 3>& direction) const;
  // The lowest and highest positions the edges of a face reach along a direction, measured from origin,
  // each edge sampled: unlike `faceExtentAlong`, right for a face bounded by a curve that bulges between
  // its vertices, as a cylinder a cross hole cuts.
  std::array<double, 2> faceReachAlong(std::uint32_t faceId, const std::array<double, 3>& origin, const std::array<double, 3>& direction) const;
  // Whether a point lies inside the solid, not on its boundary nor outside.
  bool encloses(const std::array<double, 3>& point) const;
  // Where the half-line from `origin` along the unit `direction` meets the faces of the solid, as
  // distances above `from`, ascending.
  std::vector<double> rayHits(const std::array<double, 3>& origin, const std::array<double, 3>& direction, double from) const;
  // For callers that must tell edges or faces apart by measure.
  double edgeLength(std::uint32_t edgeId) const;
  std::array<double, 3> faceCentroid(std::uint32_t faceId) const;

 private:
  struct Impl;
  struct Plug;
  explicit Solid(std::unique_ptr<Impl> impl);
  // The ids, in `grown` (the side's body, extended or not), of the faces a side trims with.
  static std::vector<std::uint32_t> trimmingFaces(const TrimSide& side, const Solid& grown);
  static std::vector<Solid> trimmedAndExtended(const TrimSide& target, const TrimSide& tool, SheetExtension shape, EdgeExtension edgeShape, bool corner);
  // The pocket, hole or boss some faces are, taken out of this body; `whole`
  // is what is said when they are not one.
  Plug plugOf(std::span<const std::uint32_t> faceIds, const std::string& whole) const;
  // This body with a plug cut or added where a motion takes it. A plug whose
  // faces would no longer meet the body where they met it is prolonged to it
  // when asked, and refused otherwise.
  Solid pluggedAt(const Plug& plug, const Motion& motion, const std::string& prefix, bool prolong) const;
  std::optional<Solid> throughHoleAt(const Plug& plug, const Motion& motion) const;
  std::optional<Solid> combinedAtOnceGuarded(std::span<const Solid* const> tools, bool unite, bool mergePieces) const;
  // The validity and the counts of `stats`, kept for it; the volume and the area are left to it.
  void checked() const;
  // `result`, an edit face by face of this body, refused when this body was valid and it is not.
  Solid soundEdit(Solid result) const;
  std::unique_ptr<Impl> impl_;

  friend class Curve;
  friend Distance measureDistance(const Pick& a, const Pick& b);
  friend struct MeasureAccess;
  friend Interference interferenceOf(const Solid& a, const Solid& b, double seconds, bool keepBody);
  friend Distance distanceBetween(std::span<const Solid* const> a, std::span<const Solid* const> b);
  friend std::string exportStep(std::span<const Solid* const> solids, const std::string& units, std::span<const StepBodyLook> looks, bool ap242, std::span<const StepPmi> pmi,
                                const std::string& product);
  friend std::string exportStepAssembly(std::span<const StepProductWrite> products, const std::string& units, bool ap242);
  friend StepImport importStep(const std::string& content, const std::string& namePrefix, std::size_t firstRank);
  friend std::vector<Solid> importStepBodies(const std::string& content, const std::string& namePrefix);
  friend std::vector<std::vector<std::size_t>> meshGroups(std::span<const Solid* const> solids);
  friend std::vector<Mesh> tessellateAll(std::span<const Solid* const> solids, const MeshTolerance& tolerance, std::size_t threads);
  friend void measureAll(std::span<const Solid* const> solids, std::size_t threads, bool mass);
  friend std::vector<std::byte> exportStl(std::span<const Solid* const> solids, double linearDeflection, bool binary);
  friend std::vector<std::byte> exportStl(std::span<const Solid* const> solids, double linearDeflection, bool binary, double unitLength);
  friend std::vector<std::byte> exportStl(std::span<const Solid* const> solids, double linearDeflection, bool binary, double unitLength,
                                          const StlWriteOptions& options);
  friend std::string exportIges(std::span<const Solid* const> solids);
  friend Projection project(std::span<const Solid* const> solids, const ViewAxes& axes, const ProjectionOptions& options);
  friend SectionProjection projectSection(std::span<const Solid* const> solids, std::span<const std::array<double, 3>> removed,
                                          const std::array<double, 3>& depth, const ViewAxes& axes, const ProjectionOptions& options);
  // The cuts of section views and break-out sections.
  friend struct CutAccess;
  friend struct SplitAccess;
  friend struct SimulationAccess;
};

// One of the pieces `Solid::splitBy` gives.
struct SolidPiece {
  Solid solid;
  bool ahead = false;
};

Distance measureDistance(const Pick& a, const Pick& b);
// Between the normals of two planar faces or planes (from 0 to 180 degrees),
// or between two lines, or a line and the normal of a plane (from 0 to 90): a
// line is a straight edge of a solid or of a curve, or an axis.
double measureAngle(const Pick& a, const Pick& b);

// Every measure between two sides, each one object or a set of objects taken as one.
// `underlying`: a planar face is taken as its plane, a cylindrical or conical face as its
// axis, a straight edge as its line and a circular edge as its whole circle, so that the
// minimum distance is the perpendicular one. `along`, or the direction `alongPick` gives
// (a straight edge, a planar face, an axis or a plane, a cylindrical face, a circular edge
// by its axis), asks for the distance projected on that direction.
struct BetweenOptions {
  bool underlying = false;
  std::optional<std::array<double, 3>> along;
  const Pick* alongPick = nullptr;
};
struct Between {
  Distance minimum;
  // Absent where a side has no bounds, a plane or a line.
  std::optional<Distance> maximum;
  // The least gap between the extents of the two sides along the unit `direction`: 0 where
  // they overlap. Absent without a direction, or where a side has no bounds along it.
  std::optional<Distance> projected;
  std::array<double, 3> direction{};
  // Between the centres of two circular objects (circular edges, spheres) or the axes of
  // cylindrical and conical faces, one object a side.
  std::optional<Distance> centre;
  // As `measureAngle`, one object a side, but a line and a plane make the angle between the
  // line and the plane, 90 less that to its normal; `outer` is 360 degrees less it.
  std::optional<double> angle;
  // Why a maximum or projected distance asked for is absent: it could not be measured.
  std::vector<std::string> notes;
};
Between measureBetween(std::span<const Pick> a, std::span<const Pick> b, const BetweenOptions& options);

// The face `target` meshed within `deflection`, each node with its least distance to the
// `references`: faces, edges, curves, points, or one plane. Faces may not be mixed with the rest.
FaceDeviation measureDeviation(const Pick& target, std::span<const Pick> references, double deflection);

// What two solids have in common: its volume and, when asked for, the solid
// itself, whose faces are named "interference#" and their rank. `timedOut`
// when the comparison was given up after the time allowed, the volume then
// being unknown. Sheets have nothing in common with anything.
struct Interference {
  double volume = 0.0;
  std::optional<Solid> body;
  bool timedOut = false;
};
Interference interferenceOf(const Solid& a, const Solid& b, double seconds, bool keepBody);
// The shortest distance between two sets of solids, each taken as a whole.
Distance distanceBetween(std::span<const Solid* const> a, std::span<const Solid* const> b);

// A face or an edge of one of the solids a STEP file is written from or read into.
struct StepPmiTarget {
  // From 0, in the order of the solids.
  std::size_t solid = 0;
  bool edge = false;
  // From 1, as the solid numbers its faces (`Solid::faceNames`) or its edges (`Solid::edgeNames`).
  std::uint32_t id = 0;
};

// A PMI as STEP AP242 carries its meaning: a dimension, a datum feature or a geometric tolerance, on faces
// and edges, with the annotation plane and the lines it is drawn with. Lengths in millimetres.
struct StepPmi {
  enum class Kind { Dimension, Datum, Tolerance };
  Kind kind = Kind::Dimension;
  // What it is on: a dimension's first object, the faces of a datum feature or of a tolerance.
  std::vector<StepPmiTarget> first;
  // The second object of a distance.
  std::vector<StepPmiTarget> second;
  // A dimension: "distance" or "angle" between `first` and `second` (an angle in degrees), "length" of one edge, "diameter" or "radius".
  std::string dimension;
  double value = 0.0;
  // Its tolerance, lower then upper deviation from `value` signed (-0.1 for 0.1 below); `limits` when the
  // file gives it as the two limits of the size.
  std::optional<std::array<double, 2>> deviations;
  bool limits = false;
  // The decimals the value is shown with, or none.
  std::optional<int> decimals;
  // A datum feature: its letter.
  std::string letter;
  // A tolerance: one of the 14 characteristics of ISO 1101 as a feature control frame names them (flatness,
  // position...), its zone ("", "diameter", "sphericalDiameter"), its value, its material condition ("", "M",
  // "L"), and its datums from the primary one, each a letter and a material condition.
  std::string characteristic;
  std::string zone;
  double tolerance = 0.0;
  std::string material;
  std::vector<std::pair<std::string, std::string>> datums;
  // A tolerance's modifiers among "commonZone", "freeState", "allAround" and "allOver" (the last two read only).
  std::vector<std::string> modifiers;
  // The plane it is laid on and where its text is, when known.
  std::optional<Frame> plane;
  std::optional<std::array<double, 3>> text;
  // The polylines it is drawn with, in the model; texts are not among them.
  std::vector<std::vector<std::array<double, 3>>> lines;
};

// `units` "mm" or "in": the length unit the file is written in.
// With `looks`, one for each solid, the colours are written in the file as styles of the solids and faces.
// `ap242` writes the file in that schema, AP214 otherwise, with `pmi` as its semantic PMI; a PMI whose
// targets are not faces or edges of the solids is left out.
// `product` names every product of the file; empty, the library names them with a counter of its session.
// Several solids are one product whose representation holds them all, never an assembly.
std::string exportStep(std::span<const Solid* const> solids, const std::string& units = "mm", std::span<const StepBodyLook> looks = {}, bool ap242 = false,
                       std::span<const StepPmi> pmi = {}, const std::string& product = {});

// A product of an assembly written to STEP. A part holds its solids, one look for each, and its PMI; an
// assembly holds its components, each a product of the same list placed by a rigid matrix, 16 numbers
// column by column, with the colour of that occurrence.
struct StepProductWrite {
  std::string name;
  bool assembly = false;
  std::vector<const Solid*> solids;
  std::vector<StepBodyLook> looks;
  std::vector<StepPmi> pmi;
  struct Component {
    std::size_t product = 0;
    std::array<double, 16> matrix{};
    std::string name;
    std::optional<std::array<double, 4>> colour;
  };
  std::vector<Component> components;
};
// The assembly whose root is `products.front()`, as `readStepAssembly` reads it back: each product once,
// each component a NEXT_ASSEMBLY_USAGE_OCCURRENCE named after it. The PMI of a part is written with
// `ap242` alone, and left out when a datum letter of it is already a datum of another part.
std::string exportStepAssembly(std::span<const StepProductWrite> products, const std::string& units = "mm", bool ap242 = false);

// What a STEP file given as text holds, one solid for each separate piece.
// Closed shells and faces that sew into closed shells are made solids; what
// stays open encloses nothing and is left out, counted. Nothing identifies the
// faces of an imported solid but their order: they are named
// namePrefix + "#" + rank, ranked over all the pieces in turn from `firstRank` + 1.
// An invalid solid of the file repaired: its rank among the solids, its volume as read (meaningless where
// its faces turned inwards) and as repaired, mm3.
struct StepRepair {
  std::size_t solid = 0;
  double volumeBefore = 0.0;
  double volumeAfter = 0.0;
};
struct StepImport {
  std::vector<Solid> solids;
  std::size_t madeSolid = 0;
  std::size_t leftOpen = 0;
  // Invalid solids of the file repaired, kept once valid.
  std::size_t healed = 0;
  std::vector<StepRepair> repairs;
  // The file as read: while it is held, an import of the same text takes its shapes instead of reading it again.
  std::shared_ptr<const void> source;
};
// `content` is a STEP text, or the stored form a part of an assembly is imported as (`StepProduct::content`).
StepImport importStep(const std::string& content, const std::string& namePrefix, std::size_t firstRank = 0);
// The bodies of a STEP file as it writes them, sheets with solids: a shell or a face outside a solid is a sheet
// of its own, sewn to nothing, closed or not. Faces named as by `importStep`.
std::vector<Solid> importStepBodies(const std::string& content, const std::string& namePrefix);
// Whether `content` is that stored form rather than a STEP text.
bool isStoredShapes(std::string_view content);
// The pieces of an import of `content`, read or taken as `importStep` takes them. With two pieces or more,
// `contents` gives each one alone as the stored form an import of it takes, which `importStep` takes
// without reading while `held` is; the first carries what the reading made solid and left open.
struct SplitImport {
  std::vector<std::string> contents;
  // Per piece, in the order `importStep` ranks their faces.
  std::vector<std::size_t> faces;
  std::shared_ptr<const void> held;
};
SplitImport splitImport(const std::string& content);

// The volume and area of the pieces of an import (`StepImport::source`), with their face and edge
// counts, saved with the part so that opening it again does not work them out anew. `engine` names the
// geometry library and the version of these measures: measures of another one, of another number of
// pieces, or of a piece whose counts differ, are not taken. The validity is never saved: it is the one
// checked when the text is read, or at the first measure of pieces read from their stored form.
struct ImportedMeasures {
  std::string engine;
  std::vector<ShapeStats> pieces;
};
// Empty until every piece is measured.
std::optional<ImportedMeasures> importedMeasures(const std::shared_ptr<const void>& source);
// Gives the pieces not yet measured the measures saved; false when they are not those of this import.
bool seedMeasures(const std::shared_ptr<const void>& source, const ImportedMeasures& measures);

// The key a pool of texts gives `text`: its size and 64-bit FNV-1a hash, stable across builds and platforms.
std::string textKey(std::string_view text);
// Standard base64 of `bytes`, and back (none when `text` is not base64).
std::string base64Of(std::string_view bytes);
std::optional<std::string> bytesOfBase64(std::string_view text);
// The 64-bit FNV-1a hash of `text`, as 16 hexadecimal digits.
std::string hashOf(std::string_view text);

// The pieces of an import (`StepImport::source`) in the geometry library's own binary form, as text, so
// that a part opened again takes them instead of reading its STEP text, which stays the reference, the
// fallback and what is exported. Written once per source; none without a source, or when it could not be
// written, which is not tried again: the part is then saved with its STEP text alone.
struct StoredShapes {
  std::shared_ptr<const std::string> text;
  // `textKey(*text)`, worked out once.
  std::string key;
};
std::optional<StoredShapes> importedShapes(const std::shared_ptr<const void>& source);
// Holds the pieces `shapes` stores, and a copy of `shapes`, for an import of `content` as `importStep` would
// hold them read from it, until what is returned is let go. Null when `shapes` is of another format, not of
// this text, altered, or unreadable: `importStep` then reads the text. A text held is not read again. Their
// validity is left to the first measure (`measureAll`), never taken from `shapes`.
std::shared_ptr<const void> holdShapes(const std::string& content, const std::string& shapes);

// A colour a STEP file gives: red, green and blue from 0 to 1, and the opacity (1 opaque, 0 clear).
struct StepLook {
  std::array<double, 3> colour{};
  double alpha = 1.0;
};

// The product structure of a STEP file that holds an assembly. Each distinct product is read once.
struct StepProduct {
  std::string name;
  bool assembly = false;
  // A part: its content, which `importStep` takes, and the colour the file gives each of the solids that
  // import makes, when it gives one (the solid's own, else the product's). The content of a part of an
  // assembly is the stored form of its pieces, made from the file's one transfer; that of a `single` part
  // is its shape alone as STEP text. A part of an assembly of several solids has, instead, the stored
  // form of each solid alone in `pieces`, which `importStep` takes one by one.
  std::string content;
  std::vector<std::string> pieces;
  std::vector<std::optional<StepLook>> colours;
  // Per solid: its number of faces, in the order `importStep` numbers them, and the colour the file gives
  // a face other than the one of its solid, by face rank in the solid from 1.
  std::vector<std::size_t> faceCounts;
  std::vector<std::map<std::size_t, StepLook>> faceColours;
  // Per solid: the name the file gives its item, empty when it gives none.
  std::vector<std::string> solidNames;
  // An assembly: its components, each a product placed by a rigid matrix, 16 numbers column by column.
  struct Component {
    std::size_t product = 0;
    std::array<double, 16> matrix{};
    std::string name;
    // The colour this occurrence is given, over the colours of the part.
    std::optional<StepLook> colour;
  };
  std::vector<Component> components;
};
struct StepAssembly {
  // The root first.
  std::vector<StepProduct> products;
  // Products without a solid, left out with their components.
  std::size_t empty = 0;
  // A file of one part, no assembly, read for its colours or its PMI: `products` holds that part alone.
  bool single = false;
  // The PMI of a single part whose meaning a part keeps, on its solids in the order of its pieces, and
  // how many others the file holds: in an assembly, all of them.
  std::vector<StepPmi> pmi;
  std::size_t pmiSkipped = 0;
  // While it is held, `importStep` of the content of a part takes the shapes already read.
  std::shared_ptr<const void> held;
};
// Nothing when the file holds no assembly, and then `why` says why a file that names one is not read as
// one; a file of a single part that gives colours or holds PMI is read as well, as a `StepAssembly::single`. Throws when its
// structure cannot be read. `progress` is told the part of the transfer of shapes done, from 0 to 1; only on the
// calling thread, since the reader does not promise that it reports from it and what it reports from another
// thread is dropped.
std::optional<StepAssembly> readStepAssembly(const std::string& content, std::string& why,
                                             const std::function<void(double)>& progress = {});
// "in" when the lengths of a STEP text are in inches, else "mm". The readers give millimetres either way.
std::string stepLengthUnit(std::string_view content);
// An IGES file read as `readStepAssembly` reads a file of one part that gives colours (`StepAssembly::single`):
// all its shapes one part, whose content is their STEP text, with the colours and names the file gives. `units`
// is set to "in" when the file's lengths are in inches, else "mm"; the shapes are in millimetres either way.
// Throws when the file cannot be read or holds no solid.
StepAssembly readIges(const std::string& content, std::string& units, const std::function<void(double)>& progress = nullptr);
// "in" for the inch, "mm" otherwise, from the unit flag of an IGES global section and its unit name.
std::string igesLengthUnit(int flag, std::string_view name);

// The mesh of each solid, as `Solid::tessellate` gives it at that tolerance,
// made on up to `threads` threads; 0 takes the CPUs the process may use, or
// `MONGE3D_MESH_THREADS`. Solids that share a face or an edge are meshed one
// after the other, in their order, on one thread: the mesh is kept on what they
// share. After a failure no further group is started; the one reported is that
// of the first solid, in their order, that failed.
std::vector<Mesh> tessellateAll(std::span<const Solid* const> solids, const MeshTolerance& tolerance, std::size_t threads = 0);
// The groups `tessellateAll` meshes each on one thread: indices of solids
// joined by a shared face or edge, each group and the groups in order.
std::vector<std::vector<std::size_t>> meshGroups(std::span<const Solid* const> solids);
// Works out `Solid::stats` of the solids not yet measured, on up to `threads` threads as
// `tessellateAll`, so that the states asked next find them. The same numbers as `stats` one by one:
// each solid is measured whole on one thread, and solids that share a face or an edge on the same
// one. A solid that cannot be measured is left to `stats`, which refuses it when asked. Without
// `mass`, only the validity and the counts: the volume and the area are worked out, exactly, by the
// first `stats` that asks them.
void measureAll(std::span<const Solid* const> solids, std::size_t threads = 0, bool mass = true);
// `Solid::box` of each solid, on the meshing threads.
std::vector<std::array<std::array<double, 3>, 2>> boxesOf(std::span<const Solid* const> solids);

std::vector<std::byte> exportStl(std::span<const Solid* const> solids, double linearDeflection, bool binary);
// The coordinates written in units of `unitLength` millimetres; the tolerance stays in millimetres.
std::vector<std::byte> exportStl(std::span<const Solid* const> solids, double linearDeflection, bool binary, double unitLength);
// `angularDeflection`, in radians, the largest angle between the normals of a triangle's corners.
std::vector<std::byte> exportStl(std::span<const Solid* const> solids, double linearDeflection, bool binary, double unitLength,
                                 double angularDeflection);
std::vector<std::byte> exportStl(std::span<const Solid* const> solids, double linearDeflection, bool binary, double unitLength,
                                 const StlWriteOptions& options);
std::string exportIges(std::span<const Solid* const> solids);
// The zip package of a 3MF file, refused with an error past `limit` bytes (the 4 GiB of a package without zip64).
std::string zipStored(const std::vector<std::pair<std::string, std::string>>& entries, std::uint64_t limit = 0xFFFFFFFFULL);
// A 3MF attribute value: markup escaped, invalid UTF-8 replaced.
std::string xmlEscaped(const std::string& text);
// What a 3MF file says of one object: its name, and its colour, red, green, blue and opacity from 0 to 1.
struct PrintLook {
  std::string name;
  std::optional<std::array<double, 4>> colour;
};
// A 3MF package for printing: one object for each solid, meshed as `exportStl` meshes it, its coordinates in
// units of `unitLength` millimetres, which must be a millimetre, centimetre, metre, inch, foot or micron.
// `looks` runs along `solids`, or is empty. The parts of the package are stored, not compressed.
std::vector<std::byte> export3mf(std::span<const Solid* const> solids, std::span<const PrintLook> looks, double linearDeflection, double angularDeflection,
                                 double unitLength);

std::string geometryLibraryVersion();

// Installs the handlers that turn a fault inside the geometry library into a
// refusal of the operation it occurred in, rather than the end of the process.
// The session calls it when made; anything that takes the fault signals after
// (a test framework does, around each test) undoes it until it is called again.
void catchGeometryFaults();

// What such a fault is thrown as. Not a std::runtime_error, which the kernel
// catches to try another route: after a fault the library may be unsound, and
// the operation is refused as a whole.
class GeometryFault : public std::exception {
 public:
  explicit GeometryFault(std::string message) : message_(std::move(message)) {}
  const char* what() const noexcept override { return message_.c_str(); }

 private:
  std::string message_;
};

// How many such faults the process has refused since it started. The library
// may be unsound after the first: the session reports itself tainted.
std::uint64_t geometryFaults();

// How many steps of edits given up past their clock still run on threads of their own. While any
// does, the process must end without destroying its statics, which those threads may still read.
int stepsStillRunning();

// The longest, in seconds, an edit of faces (delete, move, offset, replace,
// resize a blend) may take, all its steps together, before it is given up and
// refused: the algorithms it calls have no bound of their own, and the engine
// has one thread. Returns the limit it replaces.
double setEditTimeLimit(double seconds);

// The most memory, in megabytes, an edit of faces may add to what the engine
// held when it started before it is given up and refused, as out of time.
// Known on Linux only. Returns the limit it replaces.
long setEditMemoryLimit(long megabytes);

// Reserved for tests: turns `Solid::combinedAtOnce` off, to compare with tools applied one by one.
// Returns the setting it replaces.
bool setCombinedAtOnce(bool enabled);

}  // namespace kernel
