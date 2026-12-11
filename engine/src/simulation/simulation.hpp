// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// The simulation module: meshing a solid into parabolic tetrahedra through the mesher program, and
// linear statics, natural modes and steady conduction on those meshes. It knows no geometry library and no document: the session hands it
// the solid as a B-rep text, the nodes a constraint holds and the triangles a load acts on.
// Units are those the solver works in: mm, N, MPa, tonnes per mm3, mm/s2; for heat W, K, W/(mm K).

#include <array>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace simulation {

using Vec3 = std::array<double, 3>;

// Corners 0 to 3, positively oriented, then the nodes on the edges 01, 02, 03, 12, 13, 23.
using Tet = std::array<std::uint32_t, 10>;
// A triangle of the boundary, turned outwards: corners a, b, c then the nodes on ab, bc, ca.
using Tri = std::array<std::uint32_t, 6>;

struct TetMesh {
  std::vector<Vec3> nodes;
  std::vector<Tet> tets;
  std::vector<Tri> boundary;
  // For each triangle of `boundary`, the rank of the face of the solid it lies on; -1 when none was found.
  std::vector<std::int32_t> boundaryFace;
};

struct MeshQuality {
  // Longest edge over the inradius, scaled so that the regular tetrahedron is 1.
  double aspectMax = 0.0;
  double aspectMean = 0.0;
  // Elements whose aspect ratio is above `poorAspect`.
  std::size_t poor = 0;
  // Smallest ratio of the curved Jacobian to the straight one, at the corners and the integration points.
  double jacobianMin = 1.0;
  // Curved elements whose mid-nodes were moved back onto the chords, their Jacobian ratio being below `jacobianFloor`.
  std::size_t straightened = 0;
  double volume = 0.0;
  // Every mid-node the mesher gave lies on its chord: curved faces are followed by the corners alone.
  bool straightMidNodes = false;
  // Mid-nodes further from their chord's middle than half the chord, put back on it.
  std::size_t strayMidNodes = 0;
};

inline constexpr double poorAspect = 10.0;
inline constexpr double jacobianFloor = 0.05;

// Four points, exact for the stiffness of a straight parabolic tetrahedron; each weighs 1/24. The
// mesh checks its Jacobian at them and at `massRule`'s, so that a solve never finds a folded element.
inline const std::array<std::array<double, 4>, 4> stiffnessRule = [] {
  constexpr double a = 0.5854101966249685;
  constexpr double b = 0.1381966011250105;
  return std::array<std::array<double, 4>, 4>{{{a, b, b, b}, {b, a, b, b}, {b, b, a, b}, {b, b, b, a}}};
}();

// Fourteen points of degree 5 (Walkington), weights summing to 1: exact for the consistent mass of a
// straight parabolic tetrahedron, whose integrand is of degree 4.
struct TetPoint {
  std::array<double, 4> l;
  double w;
};
inline const std::array<TetPoint, 14> massRule = [] {
  constexpr double a = 0.0927352503108912;
  constexpr double wa = 0.0734930431163619;
  constexpr double b = 0.3108859192633006;
  constexpr double wb = 0.1126879257180159;
  constexpr double c = 0.0455037041256496;
  constexpr double wc = 0.0425460207770815;
  constexpr double a3 = 1 - 3 * a;
  constexpr double b3 = 1 - 3 * b;
  constexpr double c2 = 0.5 - c;
  return std::array<TetPoint, 14>{{{.l = {a3, a, a, a}, .w = wa},  {.l = {a, a3, a, a}, .w = wa},  {.l = {a, a, a3, a}, .w = wa},
                                   {.l = {a, a, a, a3}, .w = wa},  {.l = {b3, b, b, b}, .w = wb},  {.l = {b, b3, b, b}, .w = wb},
                                   {.l = {b, b, b3, b}, .w = wb},  {.l = {b, b, b, b3}, .w = wb},  {.l = {c, c, c2, c2}, .w = wc},
                                   {.l = {c, c2, c, c2}, .w = wc}, {.l = {c, c2, c2, c}, .w = wc}, {.l = {c2, c, c, c2}, .w = wc},
                                   {.l = {c2, c, c2, c}, .w = wc}, {.l = {c2, c2, c, c}, .w = wc}}};
}();

struct MeshRequest {
  // The solid as a B-rep file of the geometry library, written by the caller.
  std::string brepPath;
  double size = 0.0;
  // A size for a retry where `size` fails on a thin body (its volume over its area); 0 none.
  double thinSize = 0.0;
  // Elements per radius of curvature.
  double curvature = 2.0;
  // Elements per edge length at least, and the growth of the size from one layer to the next, less one.
  double elementsPerEdge = 1.0;
  double grading = 0.3;
  // No size asked below it, a size control included.
  double minSize = 0.0;
  // Points where the element size is at most the fourth number.
  std::vector<std::array<double, 4>> restrictions;
  // Time for every try together.
  unsigned timeoutSeconds = 300;
  // Faces healing must keep, ranks from 1 (loaded, held, in contact, sized).
  std::vector<int> keepFaces;
  // Edges and strip faces under it are dropped from the healed copy; 0 is 1 % of the size.
  double healTolerance = 0.0;
  // Set by the tries of `meshSolid`: the mesher meshes the healed copy at `healedPath` (making it if
  // missing) when `heal` is not 0, and puts mid-nodes on the chords.
  double heal = 0.0;
  std::string healedPath;
  bool straightMidNodes = false;
};

struct MeshOutcome {
  std::optional<TetMesh> mesh;
  MeshQuality quality;
  // Why there is no mesh, in words for the user.
  std::string error;
  // The failure came from the installation or the computer (no mesher, no disk, no time), not from the
  // solid: meshing again may succeed.
  bool transient = false;
  double seconds = 0.0;
  // What was done to mesh after the solid as given failed, in words; empty when the first try meshed.
  std::string recovery;
  bool crashed = false;
  bool timedOut = false;
  // Healing changed nothing: the try meshed nothing and is not a failure.
  bool unhealed = false;
};

// Meshes in a child process, so that a crash or a hang of the mesher only fails this solid. `poll` is
// called from the calling thread while the child runs; when it throws, the child is killed first.
// A failure of the solid's own is tried again on a healed copy, then finer while the free memory
// would solve it, then with straight mid-nodes, all within the one time limit; `recovery` or the
// error says what was tried.
MeshOutcome meshSolid(const MeshRequest& request, const std::function<void()>& poll);

// Whether the memory left allows one more mesher process beside the `running` ones.
bool roomForMesher(std::size_t running);
bool roomForMesher(double freeBytes, std::size_t running);

// Bytes a process may still take under the memory limits of the cgroups `membership` (the text of
// /proc/self/cgroup, v1 or v2) names below `root`; no limit gives the largest number.
double cgroupRoom(const std::string& membership, const std::filesystem::path& root);

// Bytes free for this process: the system's available memory, within every cgroup limit above it.
double freeMemory();
// Bytes this process holds in memory now; 0 where it is not known.
double residentBytes();
// What the iterative solver takes beyond an assembled stiffness of `entries` values over `dofs` unknowns.
double iterativeBytes(double entries, double dofs);
// The least a solve of such a stiffness takes, its matrices included, by the cheaper of the factor's lower
// bound and the iterative solver; `contact` adds the copy a contact loop makes.
double leastSolveBytes(double entries, double dofs, bool withMass, bool contact);

// The program the meshes are made by: $MONGE3D_MESHER, else monge3d-mesher beside the running program.
// Paths here and in `MeshRequest` are UTF-8, which is what the geometry library takes on Windows.
std::string mesherProgram();

// The command line that CreateProcessW passes, quoted so that the child's C runtime splits it back
// into `args` (a backslash is literal unless a run of them ends at a quote).
std::wstring windowsCommandLine(const std::vector<std::wstring>& args);

struct MesherCrash {
  std::string error;
  bool transient = false;
};
// What a Windows mesher that ended with `exitCode` failed of before its output is read: an exception
// code (0xC0000000 and above) is a crash, out of memory being the computer's and not the solid's. Any
// other code leaves the output to tell.
std::optional<MesherCrash> windowsMesherCrash(std::uint32_t exitCode);

// Takes the nodes and elements the mesher wrote, as 1-based node numbers in its own order (corners, then
// the mid-nodes on the edges 01, 02, 03, 12, 13, 23, as `Tet`), into `mesh`: orients them, straightens the
// curved elements that fold and finds the boundary. Throws std::runtime_error on elements it cannot read.
MeshQuality finishMesh(TetMesh& mesh, const std::vector<std::array<std::uint32_t, 10>>& raw);

// The point at the middle of a curved boundary triangle.
Vec3 triangleCentre(const TetMesh& mesh, const Tri& tri);

// A plane through a mesh, cut on the straight corners of its tetrahedra: each point lies on an edge
// from corner `from` to corner `to`, at `t` along it, so that any nodal quantity is interpolated as
// the point is. Triangles turn about `normal`.
struct SectionPoint {
  std::uint32_t from = 0;
  std::uint32_t to = 0;
  double t = 0.0;
  Vec3 at{};
};
struct Section {
  std::vector<SectionPoint> points;
  std::vector<std::array<std::uint32_t, 3>> triangles;
};
Section section(const TetMesh& mesh, const Vec3& origin, const Vec3& normal);

struct Material {
  double youngsModulus = 0.0;  // MPa
  double poissonRatio = 0.0;
  double density = 0.0;  // t/mm3
  double conductivity = 0.0;  // W/(mm K)
  double expansion = 0.0;  // 1/K
};

struct Body {
  std::string name;
  const TetMesh* mesh = nullptr;
  Material material;
  // K by node of `mesh`: statics then takes the thermal strain expansion (T - referenceTemperature) as a load.
  const std::vector<double>* temperature = nullptr;
  double referenceTemperature = 0.0;
};

// Boundary triangles, as (body, rank in its `boundary`).
using Triangles = std::vector<std::pair<std::uint32_t, std::uint32_t>>;

struct Constraint {
  enum class Kind {
    // Each global component held at its value, or free.
    Components,
    // The displacement along `direction` held at `value`.
    Direction,
    // The displacement along the outward normal of the faces held at `value`.
    Normal,
    // Radial and axial displacements held at 0 about the axis, turning free.
    Cylindrical,
  };
  Kind kind = Kind::Components;
  std::string name;
  // An enforced displacement: where it shares nodes with a constraint that is not, it holds the
  // components it gives and the other holds what is left. Two of them at odds on a node are refused.
  bool enforced = false;
  Triangles triangles;
  std::array<std::optional<double>, 3> components{};
  Vec3 direction{};
  double value = 0.0;
  Vec3 axisPoint{};
  Vec3 axisDirection{};
};

struct Load {
  enum class Kind {
    // `vector`, a total force, spread evenly over the area.
    Force,
    // `value`, a total force, spread evenly over the area, pushing along the inward normal.
    NormalForce,
    // `value` pushing along the inward normal.
    Pressure,
    // `value`, a moment about the axis, as a tangential traction growing with the distance to it.
    Torque,
    // `vector`, an acceleration, on every body.
    Gravity,
    // `vector`, a total force across the axis, pushing along the inward normal of the half of the faces it
    // presses on as P cos(theta), theta from its direction; P makes the resultant `vector`.
    Bearing,
  };
  Kind kind = Kind::Force;
  Triangles triangles;
  Vec3 vector{};
  double value = 0.0;
  Vec3 axisPoint{};
  Vec3 axisDirection{};
};

// Faces of two bodies bonded where they touch: each point of either within `searchDistance` of the other
// moves, and conducts heat, with the point of the other closest to it.
struct Glue {
  std::string name;
  Triangles source;
  Triangles target;
  double searchDistance = 0.0;
  // Found touching on the geometry rather than given: may be searched again wider than `searchDistance`
  // by the faceting of its faces.
  bool detected = false;
};

// Faces of two bodies that press on each other and may open or slide, with small sliding: the source is
// projected on the target within `searchDistance` before any motion (mortar); the pair keeps no tension,
// and slides once the tangential traction reaches `friction` times the pressure.
struct Contact {
  std::string name;
  Triangles source;
  Triangles target;
  double searchDistance = 0.0;
  double friction = 0.0;
};

struct SolveOptions {
  std::size_t threads = 1;
  // Most linear solves a study with contact takes before it is refused as not converging.
  std::size_t contactIterations = 50;
  // Systems up to this many unknowns are factored directly; larger ones go to the iterative solver first.
  std::size_t directLimit = 300000;
  // Statics are factored whenever the factor fits in memory; above this many unknowns the iterative
  // solver is tried first even so, the factor taking over where it stalls.
  std::size_t staticDirectLimit = static_cast<std::size_t>(-1);
  // Bytes a direct factorisation may take, estimated beforehand; 0 for what the machine has free when
  // the solve begins (its free memory, within the process's memory limit). A system above it is solved
  // iteratively or refused.
  std::size_t memoryBudget = 0;
  // Bytes the process may hold in all, as a machine of that memory; 0 for the free memory. Each check
  // takes what the process holds then off it.
  std::size_t memoryLimit = 0;
  // Modal models up to this many unknowns are solved whole by a dense eigensolver.
  std::size_t denseLimit = 600;
  // Stage, done, total (0 when not counted). Called from the calling thread.
  std::function<void(const char*, std::size_t, std::size_t)> progress;
  // Each iteration of the iterative solver: its count, the most it may take, and the residual over the load.
  std::function<void(std::size_t, std::size_t, double)> iteration;
  // Called from the calling thread between pieces of work; throws to stop.
  std::function<void()> poll;
};

enum class ContactState : std::uint8_t { None, Open, Sliding, Sticking };

struct ContactStep {
  // The deepest penetration of a closed point, mm, and the largest change of a contact traction over
  // the largest traction, after the solve.
  double penetration = 0.0;
  double forceChange = 0.0;
  std::size_t closed = 0;
  std::size_t changed = 0;
};

struct ContactResults {
  // Empty without contact. By body, by node: MPa, and the state of the faces of a contact around the node.
  std::vector<std::vector<double>> pressure;
  std::vector<std::vector<ContactState>> state;
  // By contact, the force the target exerts on the source, N: along the normals, and across them.
  std::vector<Vec3> normalForce;
  std::vector<Vec3> tangentialForce;
  // One step for each linear solve.
  std::vector<ContactStep> steps;
};

struct Results {
  // By body, by node.
  std::vector<std::vector<Vec3>> displacement;
  // Stress averaged at the nodes, xx yy zz xy yz zx, MPa: of the elastic strain, the thermal one taken away.
  std::vector<std::vector<std::array<double, 6>>> stress;
  // The force each constraint exerts on the part, N. A component of a node held by several constraints
  // is shared between them by how much each holds it.
  std::vector<Vec3> reactions;
  // The sum of the loads, N.
  Vec3 applied{};
  std::size_t unknowns = 0;
  std::string method;
  std::size_t iterations = 0;
  double residual = 0.0;
  // Glue nodes tied exactly, and those left on penalty terms.
  std::size_t tiedNodes = 0;
  std::size_t penaltyNodes = 0;
  // Glues held only once widened by the faceting of their faces.
  std::vector<std::string> widenedGlues;
  ContactResults contact;
};

// Throws std::runtime_error, in words, on a model that cannot be solved: a body free to move, a load
// on nothing, a material without stiffness, a contact that does not converge.
Results solve(const std::vector<Body>& bodies, const std::vector<Constraint>& constraints, const std::vector<Load>& loads, const SolveOptions& options,
              const std::vector<Glue>& glues = {}, const std::vector<Contact>& contacts = {});

struct ModalRequest {
  // How many modes, rigid ones included, lowest first.
  std::size_t count = 6;
  // Hz: modes outside are not reported. Modes below `low` are found on the way, and count against `limit`.
  std::optional<double> low;
  std::optional<double> high;
  // Most modes worked out in all, those below `low` included.
  std::size_t limit = 500;
};

struct Mode {
  double frequency = 0.0;  // Hz
  // A motion the constraints leave free: frequency near 0, worked out like the others.
  bool rigid = false;
  // By body, by node; mass-normalised (the shape's kinetic mass phi^T M phi is 1 t), mm / sqrt(t).
  std::vector<std::vector<Vec3>> shape;
  // The largest displacement of `shape`: dividing by it gives the shape at 1 for display.
  double largest = 0.0;
  // Effective mass along X, Y and Z, t: (phi^T M r)^2 for a rigid translation r of the free components.
  Vec3 effectiveMass{};
  // ||K x - w^2 M x|| / (w^2 ||M x||), x the shape; a rigid mode takes the w^2 of the first elastic one.
  double residual = 0.0;
};

struct ModalResults {
  std::vector<Mode> modes;
  // The mass of the bodies, t.
  double mass = 0.0;
  // By body, the rigid motions its constraints leave free, bodies glued together on the first of them; the
  // lowest modes are those, with frequencies near 0.
  std::vector<std::vector<std::string>> freeMotions;
  std::size_t unknowns = 0;
  // (rad/s)^2: the system factored is K - shift M, below every eigenvalue.
  double shift = 0.0;
  // Applications of the shifted inverse.
  std::size_t iterations = 0;
  // "lanczos", or "dense" for a model solved whole.
  std::string method;
  // The largest `Mode::residual`.
  double residual = 0.0;
};

// Natural frequencies and mode shapes: K x = w^2 M x with the consistent mass of the elements, by
// shift-invert Lanczos on a Cholesky factor. A body left free is solved free, its rigid motions the first
// modes. Throws std::runtime_error, in words, on a material without stiffness or density, a model too
// large to factor, or an iteration that does not converge.
ModalResults modes(const std::vector<Body>& bodies, const std::vector<Constraint>& constraints, const ModalRequest& request, const SolveOptions& options,
                   const std::vector<Glue>& glues = {});

struct ThermalCondition {
  enum class Kind {
    // The faces held at `value`, K.
    Temperature,
    // `value`, W/mm2, entering through the faces; negative leaves.
    HeatFlux,
    // The faces exchange heat with an ambient at `ambient` (K) through a coefficient `value`, W/(mm2 K).
    Convection,
    // `value`, W/mm3, generated in each of `bodies`.
    Generation,
  };
  Kind kind = Kind::Temperature;
  std::string name;
  Triangles triangles;
  std::vector<std::uint32_t> bodies;
  double value = 0.0;
  double ambient = 0.0;
};

struct ThermalResults {
  // By body, by node, K.
  std::vector<std::vector<double>> temperature;
  // -k grad T averaged at the nodes, W/mm2.
  std::vector<std::vector<Vec3>> flux;
  // For each condition, the heat it brings into the part, W; a fixed temperature brings what its nodes take in
  // to stay at it. A node held by several temperatures shares its heat evenly between them.
  std::vector<double> heat;
  // |sum of `heat`| over the sum of their magnitudes: 0 for a part in balance, the solver's error otherwise.
  double imbalance = 0.0;
  std::size_t unknowns = 0;
  std::string method;
  std::size_t iterations = 0;
  double residual = 0.0;
};

// Steady conduction, -div(k grad T) = Q, a face without condition insulated, a node held by several
// temperatures at their average. Throws std::runtime_error, in words, on a body without conductivity, a body
// whose temperature nothing fixes (neither a temperature nor a convection), or a condition on nothing.
ThermalResults thermal(const std::vector<Body>& bodies, const std::vector<ThermalCondition>& conditions, const SolveOptions& options,
                       const std::vector<Glue>& glues = {});

// Whether this build carries the solver.
bool solverAvailable();

// A piece of mesh, joined by its elements and by glue, that its constraints leave free to move: the
// bodies it spans, its rank among the pieces of `bodies[0]` when that body is meshed in several (0 when
// whole), and the box around it.
struct FreePiece {
  std::vector<std::uint32_t> bodies;
  std::size_t piece = 0;
  std::size_t pieces = 1;
  std::vector<std::string> motions;
  Vec3 low{};
  Vec3 high{};
};

// What `solve` refuses: the pieces left free, the first ones first. Empty without the solver.
std::vector<FreePiece> freePieces(const std::vector<Body>& bodies, const std::vector<Constraint>& constraints, const std::vector<Glue>& glues = {},
                                  const std::vector<Contact>& contacts = {});

// "<body> is free to move (<motions>): ...", the first piece named, the others counted.
std::string freeText(const std::vector<Body>& bodies, const std::vector<FreePiece>& free);

// The six rigid motions a body is left free in, named, when its held nodes do not hold them all: what
// `solve` refuses. `held` lists (node position, unit direction) of each held component.
std::vector<std::string> freeMotions(const std::vector<std::pair<Vec3, Vec3>>& held, const Vec3& centre, double size);

// Von Mises and the principal stresses, largest first, of a stress xx yy zz xy yz zx.
double vonMises(const std::array<double, 6>& s);
Vec3 principal(const std::array<double, 6>& s);

}  // namespace simulation
