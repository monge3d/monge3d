// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel/solid.hpp"

#include "kernel/interruption.hpp"
#include "kernel_internal.hpp"
#include "stage_timing.hpp"

#include <TColgp_Array1OfPnt2d.hxx>

#include <BRepBuilderAPI_Copy.hxx>
#include <BRepLib.hxx>
#include <ShapeFix_Wire.hxx>
#include <Message_ProgressIndicator.hxx>
#include <GeomAdaptor_Surface.hxx>
#include <Geom_BSplineSurface.hxx>
#include <BRepTools.hxx>
#include <OSD.hxx>
#include <ShapeExtend.hxx>
#include <ChFiDS_ErrorStatus.hxx>
#include <ShapeFix_Edge.hxx>
#include <ShapeBuild_ReShape.hxx>
#include <ShapeUpgrade_ClosedFaceDivide.hxx>
#include <ShapeUpgrade_ShapeDivideClosed.hxx>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <limits>
#include <map>
#include <numeric>
#include <optional>
#include <set>
#include <string>
#include <system_error>
#include <thread>
#include <type_traits>
#include <unordered_map>

#ifdef __linux__
#include <sched.h>
#endif
#include <unistd.h>

namespace kernel {

using namespace detail;

Solid::Solid(std::unique_ptr<Impl> impl) : impl_(std::move(impl)) {}
Solid::Solid(Solid&&) noexcept = default;
Solid& Solid::operator=(Solid&&) noexcept = default;
Solid::~Solid() = default;

Solid Solid::box(double dx, double dy, double dz, std::uint32_t featureTag) {
  return box({0.0, 0.0, 0.0}, dx, dy, dz, "box:" + std::to_string(featureTag));
}

Solid Solid::box(const std::array<double, 3>& origin, double dx, double dy, double dz, const std::string& prefix) {
  if (!(dx > 0.0 && dy > 0.0 && dz > 0.0)) {
    throw std::invalid_argument("box dimensions must be strictly positive");
  }
  return guarded("box", [&] {
    auto impl = std::make_unique<Impl>();
    impl->shape = BRepPrimAPI_MakeBox(toPnt(origin), dx, dy, dz).Shape();

    // Each face is named after the side of the box it is, read from where its
    // centre lies relative to the centre of the box.
    const std::array<double, 3> half{dx / 2.0, dy / 2.0, dz / 2.0};
    const std::array<const char*, 3> axes{"x", "y", "z"};
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(impl->shape, TopAbs_FACE, faces);
    for (int id = 1; id <= faces.Extent(); ++id) {
      auto centre = centroid(faces(id));
      for (std::size_t k = 0; k < 3; ++k) {
        centre[k] -= origin[k];
      }
      std::size_t axis = 0;
      for (std::size_t k = 1; k < 3; ++k) {
        if (std::abs(centre[k] - half[k]) / half[k] > std::abs(centre[axis] - half[axis]) / half[axis]) {
          axis = k;
        }
      }
      impl->faceNames.push_back(prefix + ":" + axes[axis] + (centre[axis] > half[axis] ? "max" : "min"));
    }
    return Solid(std::move(impl));
  });
}


bool rigid(const TopoDS_Shape& shape) {
  const gp_Trsf& place = shape.Location().Transformation();
  return std::abs(place.ScaleFactor() - 1.0) <= 1e-12 && !place.IsNegative();
}

// The measures do not change when the same shape is moved without scaling or mirroring.
bool reusableFor(const StatsMemo& memo, const TopoDS_Shape& shape) {
  return memo.shape.IsEqual(shape) ||
         (memo.shape.IsPartner(shape) && memo.shape.Orientation() == shape.Orientation() && rigid(memo.shape) && rigid(shape));
}

ShapeStats Solid::stats() const {
  std::optional<StatsMemo>& memo = impl_->stats->stats;
  const StatsMemo* known = memo && reusableFor(*memo, impl_->shape) ? &*memo : nullptr;
  const bool massKnown = known != nullptr && known->hasMass;
  if (known != nullptr && known->complete && massKnown) {
    return known->stats;
  }
  return guarded("stats", [&] {
    const timing::Stage stage("stats");
    ShapeStats stats;
    if (massKnown) {
      stats.volume = known->stats.volume;
      stats.area = known->stats.area;
    } else {
      const timing::Stage mass("stats.mass");
      stats.volume = measuredVolume(impl_->shape);
      GProp_GProps skin;
      surfaceProperties(impl_->shape, skin);
      stats.area = skin.Mass();
    }
    stats.faces = countSubshapes(impl_->shape, TopAbs_FACE);
    stats.edges = countSubshapes(impl_->shape, TopAbs_EDGE);
    stats.vertices = countSubshapes(impl_->shape, TopAbs_VERTEX);
    if (known != nullptr && known->hasValidity) {
      stats.valid = known->stats.valid;
    } else {
      const timing::Stage check("stats.check");
      stats.valid = BRepCheck_Analyzer(impl_->shape).IsValid();
    }
    if (rigid(impl_->shape)) {
      memo = StatsMemo{impl_->shape, stats};
    }
    return stats;
  });
}

void Solid::checked() const {
  std::optional<StatsMemo>& memo = impl_->stats->stats;
  const bool reusable = memo && reusableFor(*memo, impl_->shape);
  if (reusable && memo->hasMass) {
    stats();
    return;
  }
  if ((reusable && memo->hasValidity) || !rigid(impl_->shape)) {
    return;
  }
  guarded("stats", [&] {
    const timing::Stage check("stats.check");
    ShapeStats stats;
    stats.faces = countSubshapes(impl_->shape, TopAbs_FACE);
    stats.edges = countSubshapes(impl_->shape, TopAbs_EDGE);
    stats.vertices = countSubshapes(impl_->shape, TopAbs_VERTEX);
    stats.valid = BRepCheck_Analyzer(impl_->shape).IsValid();
    memo = StatsMemo{impl_->shape, stats, true, false, false};
  });
}

namespace {

TopTools_ListOfShape listOf(const TopoDS_Shape& shape) {
  TopTools_ListOfShape list;
  list.Append(shape);
  return list;
}

// Polled by a Boolean operation, from its own threads too: it stops when the request it serves is interrupted.
class Interruptible : public Message_ProgressIndicator {
 public:
  Standard_Boolean UserBreak() override { return interruption::requested(); }

 protected:
  void Show(const Message_ProgressScope&, const Standard_Boolean) override {}
};

void checkTolerance(const MeshTolerance& tolerance) {
  if (!(tolerance.linear > 0.0) || !std::isfinite(tolerance.linear)) {
    throw std::invalid_argument("linear deflection must be finite and strictly positive");
  }
  if (!(tolerance.relative >= 0.0) || !std::isfinite(tolerance.relative) || !(tolerance.angular > 0.0) ||
      !std::isfinite(tolerance.angular)) {
    throw std::invalid_argument("relative deflection must be finite and positive or zero, angular deflection finite and strictly positive");
  }
}

// The CPUs this process may use: the affinity mask, and a cgroup v2 quota
// (`cpu.max`, as a container's `cpus:` sets it) rounded up. Threads beyond that
// share the same CPUs, each with a mesher's working set in memory.
std::size_t usableCpus() {
  std::size_t count = std::max(1U, std::thread::hardware_concurrency());
#ifdef __linux__
  cpu_set_t set;
  CPU_ZERO(&set);
  if (sched_getaffinity(0, sizeof(set), &set) == 0) {
    count = std::min<std::size_t>(count, std::max(1, CPU_COUNT(&set)));
  }
  std::ifstream quota("/sys/fs/cgroup/cpu.max");
  std::string max;
  double period = 0.0;
  if (quota >> max >> period && max != "max" && period > 0.0) {
    const double cpus = std::ceil(std::strtod(max.c_str(), nullptr) / period);
    if (cpus >= 1.0) {
      count = std::min(count, static_cast<std::size_t>(cpus));
    }
  }
#endif
  return count;
}

// `MONGE3D_MESH_THREADS`, when a positive number, replaces the bound.
std::size_t meshThreads() {
  static const std::size_t threads = [] {
    if (const char* value = std::getenv("MONGE3D_MESH_THREADS")) {
      const long chosen = std::strtol(value, nullptr, 10);
      if (chosen > 0) {
        return static_cast<std::size_t>(chosen);
      }
    }
    return usableCpus();
  }();
  return threads;
}

struct Normal {
  float x = 0.0F;
  float y = 0.0F;
  float z = 0.0F;
};

// The unit normal of `surface` at (u, v), turned with the face; null where the
// surface has none (apex of a cone, pole of a sphere).
Normal nodeNormal(const GeomAdaptor_Surface& surface, double u, double v, bool reversed) {
  gp_Pnt point;
  gp_Vec du;
  gp_Vec dv;
  surface.D1(u, v, point, du, dv);
  const double scale = du.Magnitude() * dv.Magnitude();
  gp_Vec normal = du.Crossed(dv);
  const double length = normal.Magnitude();
  if (!(scale > 1e-18) || !(length > 1e-9 * scale)) {
    return {};
  }
  normal /= reversed ? -length : length;
  return {static_cast<float>(normal.X()), static_cast<float>(normal.Y()), static_cast<float>(normal.Z())};
}

bool untriangulated(const TopoDS_Face& face) {
  TopLoc_Location location;
  const auto triangulation = BRep_Tool::Triangulation(face, location);
  return triangulation.IsNull() || triangulation->NbTriangles() == 0;
}

// `face` meshed alone, on a copy of its topology that shares its surface, healed first when `heal`:
// the copy's triangulation, in the frame of the face's own, becomes the face's. Its edges are
// divided apart from the neighbours', so the seam with them may not close exactly.
bool triangulateAlone(const TopoDS_Face& face, double chord, double angular, bool heal) {
  const TopoDS_Shape bare = face.Oriented(TopAbs_FORWARD).Located(TopLoc_Location());
  TopoDS_Face copy = TopoDS::Face(BRepBuilderAPI_Copy(bare, false, false).Shape());
  if (heal) {
    ShapeFix_Face fix(copy);
    fix.SetPrecision(std::max(BRep_Tool::Tolerance(face), Precision::Confusion()));
    fix.SetMaxTolerance(chord);
    fix.FixWireTool()->FixSmallMode() = 1;
    fix.FixWireTool()->FixSelfIntersectionMode() = 1;
    fix.FixWireTool()->FixLackingMode() = 1;
    // A wire dropped would be a hole drawn as if healed; a face left without one, an unbounded plane.
    fix.FixSmallAreaWireMode() = 0;
    fix.FixAddNaturalBoundMode() = 0;
    fix.Perform();
    copy = fix.Face();
    BRepLib::SameParameter(copy, Precision::Confusion(), true);
  }
  const BRepMesh_IncrementalMesh mesher(copy, chord, false, angular, false);
  TopLoc_Location location;
  const auto made = BRep_Tool::Triangulation(copy, location);
  if (made.IsNull() || made->NbTriangles() == 0) {
    return false;
  }
  // A healing that replaced the surface or its place would leave nodes in another frame.
  TopLoc_Location own;
  TopLoc_Location healed;
  if (BRep_Tool::Surface(TopoDS::Face(bare), own) != BRep_Tool::Surface(copy, healed) || !(own == healed)) {
    return false;
  }
  BRep_Builder().UpdateFace(face, made);
  return true;
}

// Every face of `shape` listed bare: what a body the library refuses to mesh is drawn as.
Mesh bareMesh(const TopoDS_Shape& shape) {
  Mesh mesh;
  const int faces = countSubshapes(shape, TopAbs_FACE);
  for (int id = 1; id <= faces; ++id) {
    mesh.faceRanges.insert(mesh.faceRanges.end(), {static_cast<std::uint32_t>(id), 0U, 0U});
  }
  return mesh;
}

Mesh meshOf(const TopoDS_Shape& shape, const MeshTolerance& tolerance);

Mesh drawnMesh(const TopoDS_Shape& shape, const MeshTolerance& tolerance) {
  try {
    return meshOf(shape, tolerance);
  } catch (const std::runtime_error&) {
    return bareMesh(shape);
  }
}

Mesh meshOf(const TopoDS_Shape& shape, const MeshTolerance& tolerance) {
  checkTolerance(tolerance);
  return guarded("tessellate", [&] {
    double chord = tolerance.linear;
    if (tolerance.relative > 0.0) {
      // Not from the triangulation: the box, and so the mesh, would depend on
      // what was meshed before.
      Bnd_Box box;
      BRepBndLib::Add(shape, box, false);
      if (!box.IsVoid()) {
        chord = std::max(chord, tolerance.relative * std::sqrt(box.SquareExtent()));
      }
    }
    std::optional<timing::Stage> meshing(std::in_place, "mesh");
    try {
      guarded("mesh", [&] { const BRepMesh_IncrementalMesh mesher(shape, chord, false, tolerance.angular, false); });
    } catch (const std::runtime_error&) {  // NOLINT(bugprone-empty-catch): refused part way, the faces left bare are taken one by one below
    }
    triangulateBare(shape, chord, tolerance.angular);
    meshing.reset();
    const timing::Stage extraction("mesh.extract");
    Mesh mesh;

    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(shape, TopAbs_FACE, faces);
    for (int id = 1; id <= faces.Extent(); ++id) {
      const TopoDS_Face face = TopoDS::Face(faces(id));
      TopLoc_Location location;
      const auto triangulation = BRep_Tool::Triangulation(face, location);
      if (triangulation.IsNull()) {
        const auto at = static_cast<std::uint32_t>(mesh.indices.size());
        mesh.faceRanges.insert(mesh.faceRanges.end(), {static_cast<std::uint32_t>(id), at, 0U});
        continue;
      }
      const gp_Trsf transform = location.Transformation();
      const bool reversed = face.Orientation() == TopAbs_REVERSED;
      const auto surface = BRep_Tool::Surface(face);
      const auto base = static_cast<std::uint32_t>(mesh.positions.size() / 3);
      const int nodes = triangulation->NbNodes();
      mesh.positions.reserve(mesh.positions.size() + 3 * static_cast<std::size_t>(nodes));
      mesh.normals.reserve(mesh.normals.size() + 3 * static_cast<std::size_t>(nodes));
      // The adaptor caches the spans of a spline surface, which the surface
      // itself evaluates again at each node.
      std::optional<GeomAdaptor_Surface> adaptor;
      std::optional<Normal> flat;
      if (!surface.IsNull() && triangulation->HasUVNodes()) {
        adaptor.emplace(surface);
        if (adaptor->GetType() == GeomAbs_Plane) {
          flat = nodeNormal(*adaptor, 0.0, 0.0, reversed);
        }
      }

      for (int node = 1; node <= nodes; ++node) {
        const gp_Pnt point = triangulation->Node(node).Transformed(transform);
        mesh.positions.insert(mesh.positions.end(), {static_cast<float>(point.X()), static_cast<float>(point.Y()),
                                                     static_cast<float>(point.Z())});
        // A null normal is rebuilt below from the triangles that meet at that node.
        Normal normal;
        if (flat) {
          normal = *flat;
        } else if (adaptor) {
          const gp_Pnt2d uv = triangulation->UVNode(node);
          normal = nodeNormal(*adaptor, uv.X(), uv.Y(), reversed);
        }
        mesh.normals.insert(mesh.normals.end(), {normal.x, normal.y, normal.z});
      }

      const auto firstIndex = static_cast<std::uint32_t>(mesh.indices.size());
      for (int triangle = 1; triangle <= triangulation->NbTriangles(); ++triangle) {
        int a = 0;
        int b = 0;
        int c = 0;
        triangulation->Triangle(triangle).Get(a, b, c);
        if (reversed) {
          std::swap(b, c);
        }
        for (const int node : {a, b, c}) {
          mesh.indices.push_back(base + static_cast<std::uint32_t>(node - 1));
        }
      }
      fillMissingNormals(mesh, firstIndex);
      mesh.faceRanges.insert(mesh.faceRanges.end(), {static_cast<std::uint32_t>(id), firstIndex,
                                                     static_cast<std::uint32_t>(mesh.indices.size()) - firstIndex});
    }

    TopTools_IndexedMapOfShape edges;
    TopExp::MapShapes(shape, TopAbs_EDGE, edges);
    TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
    TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    for (int id = 1; id <= edges.Extent(); ++id) {
      const TopoDS_Edge edge = TopoDS::Edge(edges(id));
      if (BRep_Tool::Degenerated(edge) || !edgeFaces.Contains(edge) || edgeFaces.FindFromKey(edge).IsEmpty()) {
        continue;
      }
      // The polyline of an edge is stored as node indices into the triangulation
      // of an adjacent face, so that edges and faces coincide exactly on screen.
      const TopTools_ListOfShape& around = edgeFaces.FindFromKey(edge);
      // The seam of a periodic face bounds that face on both sides: it keeps its
      // id but has no polyline, as in the drawing views, so it is neither drawn
      // nor picked.
      if (BRep_Tool::IsClosed(edge, TopoDS::Face(around.First()))) {
        continue;
      }
      // A face triangulated alone holds no polyline of its edges: a neighbour's is taken.
      TopLoc_Location location;
      Handle(Poly_Triangulation) triangulation;
      Handle(Poly_PolygonOnTriangulation) polygon;
      for (TopTools_ListIteratorOfListOfShape next(around); next.More() && polygon.IsNull(); next.Next()) {
        triangulation = BRep_Tool::Triangulation(TopoDS::Face(next.Value()), location);
        if (!triangulation.IsNull()) {
          polygon = BRep_Tool::PolygonOnTriangulation(edge, triangulation, location);
        }
      }
      if (polygon.IsNull()) {
        continue;
      }
      const gp_Trsf transform = location.Transformation();
      const auto firstVertex = static_cast<std::uint32_t>(mesh.edgePositions.size() / 3);
      const auto& nodes = polygon->Nodes();
      for (int k = nodes.Lower(); k <= nodes.Upper(); ++k) {
        const gp_Pnt point = triangulation->Node(nodes(k)).Transformed(transform);
        mesh.edgePositions.insert(mesh.edgePositions.end(), {static_cast<float>(point.X()), static_cast<float>(point.Y()),
                                                             static_cast<float>(point.Z())});
      }
      mesh.edgeRanges.insert(mesh.edgeRanges.end(),
                             {static_cast<std::uint32_t>(id), firstVertex,
                              static_cast<std::uint32_t>(mesh.edgePositions.size() / 3) - firstVertex});
    }
    return mesh;
  });
}

}  // namespace

int triangulateBare(const TopoDS_Shape& shape, double chord, double angular) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(shape, TopAbs_FACE, faces);
  int left = 0;
  for (int id = 1; id <= faces.Extent(); ++id) {
    const TopoDS_Face face = TopoDS::Face(faces(id));
    if (!untriangulated(face)) {
      continue;
    }
    bool done = false;
    for (const bool heal : {false, true}) {
      for (const double finer : {1.0, 4.0, 16.0}) {
        try {
          done = done || guarded("triangulate a face", [&] { return triangulateAlone(face, chord / finer, angular, heal); });
        } catch (const std::runtime_error&) {  // NOLINT(bugprone-empty-catch): a refused attempt, the next starts from the face again
        }
      }
    }
    left += done ? 0 : 1;
  }
  return left;
}

std::size_t detail::workerThreads() { return meshThreads(); }

Mesh Solid::tessellate(double linearDeflection) const {
  return impl_->display ? *impl_->display : drawnMesh(impl_->shape, {.linear = linearDeflection});
}

bool Solid::simplifiedDisplay() const { return impl_->display != nullptr && impl_->display->indices.size() / 3 < impl_->faceNames.size(); }

bool Solid::drawnFromFacets() const { return impl_->display != nullptr; }

Mesh Solid::tessellateCopy(double linearDeflection) const {
  if (impl_->display) {
    return *impl_->display;
  }
  return drawnMesh(guarded("copy", [&] { return BRepBuilderAPI_Copy(impl_->shape, true, false).Shape(); }),
                {.linear = linearDeflection});
}

std::vector<std::vector<std::size_t>> meshGroups(std::span<const Solid* const> solids) {
  // Union-find over the faces and edges the solids have in common.
  std::vector<std::size_t> parent(solids.size());
  std::iota(parent.begin(), parent.end(), std::size_t{0});
  const auto root = [&](std::size_t k) {
    while (parent[k] != k) {
      k = parent[k] = parent[parent[k]];
    }
    return k;
  };
  guarded("group meshes", [&] {
    std::unordered_map<const void*, std::size_t> owner;
    for (std::size_t k = 0; k < solids.size(); ++k) {
      for (const TopAbs_ShapeEnum type : {TopAbs_FACE, TopAbs_EDGE}) {
        TopTools_IndexedMapOfShape parts;
        TopExp::MapShapes(solids[k]->impl_->shape, type, parts);
        for (int id = 1; id <= parts.Extent(); ++id) {
          const auto [found, fresh] = owner.try_emplace(parts(id).TShape().get(), k);
          if (!fresh) {
            parent[root(k)] = root(found->second);
          }
        }
      }
    }
  });
  std::vector<std::vector<std::size_t>> groups;
  std::unordered_map<std::size_t, std::size_t> groupOf;
  for (std::size_t k = 0; k < solids.size(); ++k) {
    const auto [found, fresh] = groupOf.try_emplace(root(k), groups.size());
    if (fresh) {
      groups.emplace_back();
    }
    groups[found->second].push_back(k);
  }
  return groups;
}

std::vector<Mesh> tessellateAll(std::span<const Solid* const> solids, const MeshTolerance& tolerance, std::size_t threads) {
  checkTolerance(tolerance);
  const auto groups = meshGroups(solids);
  std::vector<std::size_t> weight(solids.size(), 0);
  guarded("group meshes", [&] {
    for (std::size_t k = 0; k < solids.size(); ++k) {
      weight[k] = static_cast<std::size_t>(countSubshapes(solids[k]->impl_->shape, TopAbs_FACE));
    }
  });
  // The heaviest groups first, so that the last thread to finish does not
  // start the biggest part last.
  std::vector<std::size_t> load(groups.size(), 0);
  for (std::size_t g = 0; g < groups.size(); ++g) {
    for (const std::size_t k : groups[g]) {
      load[g] += weight[k];
    }
  }
  std::vector<std::size_t> order(groups.size());
  std::iota(order.begin(), order.end(), std::size_t{0});
  std::stable_sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) { return load[a] > load[b]; });

  std::vector<Mesh> meshes(solids.size());
  std::vector<std::exception_ptr> failures(solids.size());
  std::atomic<std::size_t> next{0};
  // A fault jumps over destructors and may leave a lock of the allocator or
  // the library held: the other threads stop at their next group rather than
  // run into it, and the request is refused sooner.
  std::atomic<bool> stop{false};
  const timing::Stage batch("mesh.parallel");
  const auto work = [&] {
    const timing::Quiet perThread;
    for (std::size_t taken = next++; taken < order.size() && !stop; taken = next++) {
      for (const std::size_t k : groups[order[taken]]) {
        const Solid::Impl& impl = *solids[k]->impl_;
        try {
          meshes[k] = impl.display ? *impl.display : drawnMesh(impl.shape, tolerance);
        } catch (...) {
          failures[k] = std::current_exception();
          stop = true;
          break;
        }
      }
    }
  };
  const std::size_t wanted = std::min(threads == 0 ? meshThreads() : threads, groups.size());
  {
    std::vector<std::jthread> pool;
    for (std::size_t k = 1; k < wanted; ++k) {
      try {
        pool.emplace_back(work);
      } catch (const std::system_error&) {
        break;  // The threads already there do the work.
      }
    }
    work();
  }
  for (const auto& failure : failures) {
    if (failure) {
      std::rethrow_exception(failure);
    }
  }
  return meshes;
}

std::vector<std::array<std::array<double, 3>, 2>> boxesOf(std::span<const Solid* const> solids) {
  std::vector<std::array<std::array<double, 3>, 2>> boxes(solids.size());
  std::vector<std::exception_ptr> failures(solids.size());
  std::atomic<std::size_t> next{0};
  const timing::Stage batch("box.parallel");
  const auto work = [&] {
    const timing::Quiet perThread;
    for (std::size_t k = next++; k < solids.size(); k = next++) {
      try {
        boxes[k] = solids[k]->box();
      } catch (...) {
        failures[k] = std::current_exception();
      }
    }
  };
  {
    std::vector<std::jthread> pool;
    for (std::size_t k = 1; k < std::min(meshThreads(), solids.size()); ++k) {
      try {
        pool.emplace_back(work);
      } catch (const std::system_error&) {
        break;
      }
    }
    work();
  }
  for (const auto& failure : failures) {
    if (failure) {
      std::rethrow_exception(failure);
    }
  }
  return boxes;
}

void measureAll(std::span<const Solid* const> solids, std::size_t threads, bool mass) {
  // One solid for each memo: the others that share it find it filled.
  std::vector<const Solid*> wanted;
  std::set<const void*> memos;
  for (const Solid* solid : solids) {
    const Solid::Impl& impl = *solid->impl_;
    const auto& memo = impl.stats->stats;
    // Saved measures with the validity checked at reading leave only counts to `stats`, cheaper than a thread.
    const bool known = memo && (memo->complete || ((memo->hasMass || !mass) && memo->hasValidity)) && reusableFor(*memo, impl.shape);
    if (known || !rigid(impl.shape) || !memos.insert(impl.stats.get()).second) {
      continue;
    }
    wanted.push_back(solid);
  }
  if (wanted.empty()) {
    return;
  }
  const timing::Stage batch("stats.parallel");
  const auto groups = meshGroups(wanted);
  std::atomic<std::size_t> next{0};
  // As in `tessellateAll`: after a fault the other threads stop; what is left is measured, and
  // refused, by `stats` when it is asked.
  std::atomic<bool> stop{false};
  const auto work = [&] {
    const timing::Quiet perThread;
    for (std::size_t taken = next++; taken < groups.size() && !stop; taken = next++) {
      for (const std::size_t k : groups[taken]) {
        try {
          if (mass) {
            wanted[k]->stats();
          } else {
            wanted[k]->checked();
          }
        } catch (...) {
          stop = true;
          break;
        }
      }
    }
  };
  const std::size_t count = std::min(threads == 0 ? meshThreads() : threads, groups.size());
  std::vector<std::jthread> pool;
  for (std::size_t k = 1; k < count; ++k) {
    try {
      pool.emplace_back(work);
    } catch (const std::system_error&) {
      break;
    }
  }
  work();
}

namespace {

// Names the faces of a fillet or a chamfer: the faces of the body keep their
// names, each new face along an edge is named after that edge, whether it was
// given or reached along a chain, and the patch closing a corner after the
// vertex it replaces.
template <typename Maker>
std::vector<std::string> blendNames(Maker& maker, const TopoDS_Shape& before, const std::vector<std::string>& beforeNames,
                                    const TopoDS_Shape& result, const std::string& tag) {
  TopTools_IndexedMapOfShape edges;
  TopExp::MapShapes(before, TopAbs_EDGE, edges);
  const auto edgeNames = nameEdges(before, beforeNames).canonical;
  FaceNaming naming;
  inheritNames(maker, before, beforeNames, naming);
  for (int contour = 1; contour <= maker.NbContours(); ++contour) {
    for (int k = 1; k <= maker.NbEdges(contour); ++k) {
      const TopoDS_Edge& edge = maker.Edge(contour, k);
      const int id = edges.FindIndex(edge);
      if (id > 0) {
        naming.bind(facesOf(maker.Generated(edge)), tag + edgeNames[static_cast<std::size_t>(id) - 1]);
      }
    }
  }
  TopTools_IndexedMapOfShape vertices;
  TopExp::MapShapes(before, TopAbs_VERTEX, vertices);
  const auto corners = detail::vertexNames(before, beforeNames);
  for (int id = 1; id <= vertices.Extent(); ++id) {
    naming.bind(facesOf(maker.Generated(vertices(id))), tag + corners[static_cast<std::size_t>(id) - 1]);
  }
  return naming.inOrder(result, tag);
}

TopoDS_Edge edgeById(const TopTools_IndexedMapOfShape& edges, std::uint32_t id) {
  if (id < 1 || id > static_cast<std::uint32_t>(edges.Extent())) {
    throw std::invalid_argument("unknown edge " + std::to_string(id));
  }
  return TopoDS::Edge(edges(static_cast<int>(id)));
}

// Several sets are built in one operation; when it fails, each set is tried
// alone so that the refusal names the first that fails by itself. A refusal of
// the argument checks of the build is named by set the same way.
template <typename Together, typename Alone>
Solid builtBySets(const char* what, std::size_t count, Together together, Alone alone) {
  try {
    return together();
  } catch (const std::exception& error) {
    if (count < 2) {
      throw;
    }
    for (std::size_t k = 0; k < count; ++k) {
      try {
        alone(k);
      } catch (const std::exception& own) {
        throw std::runtime_error(std::string("set ") + std::to_string(k + 1) + ": " + own.what());
      }
    }
    if (dynamic_cast<const std::runtime_error*>(&error) == nullptr) {
      throw;
    }
    throw std::runtime_error(std::string("the sets of the ") + what + " cannot be built together: " + error.what());
  }
}

}  // namespace

namespace detail {

// The edges of the faces around the edges given, by their rank in the body: those a blend or a
// chamfer along them is walked on.
std::vector<int> edgesAround(const TopoDS_Shape& shape, std::span<const std::uint32_t> ids) {
  TopTools_IndexedMapOfShape edges;
  TopExp::MapShapes(shape, TopAbs_EDGE, edges);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  std::set<int> around;
  for (const std::uint32_t id : ids) {
    if (id < 1 || static_cast<int>(id) > edges.Extent() || !edgeFaces.Contains(edges(static_cast<int>(id)))) {
      continue;
    }
    for (const TopoDS_Shape& face : edgeFaces.FindFromKey(edges(static_cast<int>(id)))) {
      for (TopExp_Explorer it(face, TopAbs_EDGE); it.More(); it.Next()) {
        around.insert(edges.FindIndex(it.Current()));
      }
    }
  }
  return {around.begin(), around.end()};
}

// A copy of the body, in its order so that ids and names still apply, whose edges of the ranks given
// agree with their faces within the tolerance they claim. Imported edges often carry curves on their
// faces that drift from their 3D curve, off which a blend or a chamfer cannot be walked; the rest of
// the body is left as it was, so that one sloppy edge does not widen the tolerances of all.
TopoDS_Shape withEdgesRepaired(const TopoDS_Shape& shape, const std::vector<int>& ranks) {
  TopoDS_Shape own = BRepBuilderAPI_Copy(shape, true, false).Shape();
  TopTools_IndexedMapOfShape edges;
  TopExp::MapShapes(own, TopAbs_EDGE, edges);
  ShapeFix_Edge fix;
  for (const int rank : ranks) {
    if (rank >= 1 && rank <= edges.Extent()) {
      fix.FixSameParameter(TopoDS::Edge(edges(rank)));
      fix.FixVertexTolerance(TopoDS::Edge(edges(rank)));
    }
  }
  return own;
}

double largestTolerance(const TopoDS_Shape& shape, const std::vector<int>& ranks) {
  TopTools_IndexedMapOfShape edges;
  TopExp::MapShapes(shape, TopAbs_EDGE, edges);
  double largest = 0.0;
  for (const int rank : ranks) {
    if (rank >= 1 && rank <= edges.Extent()) {
      largest = std::max(largest, BRep_Tool::Tolerance(TopoDS::Edge(edges(rank))));
    }
  }
  return largest;
}

// The tolerance a builder works to along edges that claim more than its default.
double walkingTolerance(const TopoDS_Shape& shape, const std::vector<int>& ranks) {
  return std::clamp(1.5 * largestTolerance(shape, ranks), 1e-4, 1e-2);
}

// A result the validity check refuses, made valid by repairing the edges of the faces the builder
// made, if that is all it lacks: refused when the repair widens them past `limit` or changes the
// volume.
std::optional<TopoDS_Shape> validOrRepaired(const TopoDS_Shape& shape, const TopoDS_Shape& before, double limit) {
  if (BRepCheck_Analyzer(shape).IsValid()) {
    return shape;
  }
  TopTools_IndexedMapOfShape kept;
  TopExp::MapShapes(before, TopAbs_FACE, kept);
  TopTools_IndexedMapOfShape edges;
  TopExp::MapShapes(shape, TopAbs_EDGE, edges);
  std::set<int> made;
  for (TopExp_Explorer face(shape, TopAbs_FACE); face.More(); face.Next()) {
    if (!kept.Contains(face.Current())) {
      for (TopExp_Explorer edge(face.Current(), TopAbs_EDGE); edge.More(); edge.Next()) {
        made.insert(edges.FindIndex(edge.Current()));
      }
    }
  }
  const std::vector<int> ranks(made.begin(), made.end());
  TopoDS_Shape repaired = withEdgesRepaired(shape, ranks);
  const double volume = detail::volumeOf(shape);
  const double after = detail::volumeOf(repaired);
  if (largestTolerance(repaired, ranks) > limit || !std::isfinite(after) || !(after > 0.0) ||
      std::abs(after - volume) > 1e-6 * std::max(std::abs(volume), 1.0) || !BRepCheck_Analyzer(repaired).IsValid()) {
    return std::nullopt;
  }
  return repaired;
}

}  // namespace detail

namespace {

// Why the library gave up on a fillet, read on the contours and corners it reports faulty.
std::string filletFailure(const BRepFilletAPI_MakeFillet& maker) {
  for (int k = 1; k <= maker.NbFaultyContours(); ++k) {
    switch (maker.StripeStatus(maker.FaultyContour(k))) {
      case ChFiDS_StartsolFailure:
        return "the fillet could not be built with this radius: no blend of it fits between the faces of the edge";
      case ChFiDS_WalkingFailure:
        return "the fillet could not be built with this radius: it cannot follow the faces along the whole edge";
      case ChFiDS_TwistedSurface:
        return "the fillet could not be built with this radius: the blend would fold on itself";
      default:
        break;
    }
  }
  if (maker.NbFaultyVertices() > 0) {
    return "the fillet could not be built where its edges meet at a vertex";
  }
  return "the fillet could not be built with this radius";
}

}  // namespace

Solid Solid::filletEdges(std::span<const std::uint32_t> edgeIds, double radius, std::uint32_t featureTag) const {
  const BlendSet set{{edgeIds.begin(), edgeIds.end()}, radius};
  return filletEdges(std::span(&set, 1), "fillet:" + std::to_string(featureTag));
}

Solid Solid::filletEdges(std::span<const BlendSet> sets, const std::string& namePrefix) const {
  for (const BlendSet& set : sets) {
    const bool byCenter = set.conic && set.conic->method != ConicSection::Method::BoundaryAndRho;
    const bool byRho = set.conic && set.conic->method != ConicSection::Method::BoundaryAndCenter;
    if (!(set.radius > 0.0) && !(set.conic && set.conic->method == ConicSection::Method::CenterAndRho)) {
      throw std::invalid_argument("fillet radius must be strictly positive");
    }
    if (byCenter && !(set.conic->centerRadius > 0.0)) {
      throw std::invalid_argument("the center radius of a conic blend must be strictly positive");
    }
    if (byRho && !(set.conic->rho > 0.0 && set.conic->rho < 1.0)) {
      throw std::invalid_argument("the rho of a conic blend lies strictly between 0 and 1");
    }
    if (set.conic && !set.points.empty()) {
      throw std::invalid_argument("a conic blend has one boundary radius: it takes no variable radius points");
    }
    if (set.edges.empty()) {
      throw std::invalid_argument("a fillet needs at least one edge");
    }
  }
  if (sets.empty()) {
    throw std::invalid_argument("a fillet needs at least one edge");
  }
  const auto build = [&](std::span<const BlendSet> some) {
    return guarded("fillet", [&] {
      requireSolid(impl_->shape, "blended");
      std::vector<std::uint32_t> blended;
      for (const BlendSet& set : some) {
        blended.insert(blended.end(), set.edges.begin(), set.edges.end());
      }
      const bool plain = std::none_of(some.begin(), some.end(), [](const BlendSet& set) { return !set.points.empty() || set.conic; });
      const auto overflowEdges = [&] {
        std::vector<detail::OverflowEdge> swept;
        TopTools_IndexedMapOfShape edges;
        TopExp::MapShapes(impl_->shape, TopAbs_EDGE, edges);
        const auto edgeNames = nameEdges(impl_->shape, impl_->faceNames).canonical;
        for (const BlendSet& set : some) {
          for (const std::uint32_t id : set.edges) {
            swept.push_back({edgeById(edges, id), set.radius, edgeNames[id - 1]});
          }
        }
        return swept;
      };
      // Where an arc is tighter than the blend, its contact with the floor closes on a point: the
      // library rolls past it or gives up.
      const bool tighter = plain && std::any_of(some.begin(), some.end(), [&](const BlendSet& set) {
        TopTools_IndexedMapOfShape edges;
        TopExp::MapShapes(impl_->shape, TopAbs_EDGE, edges);
        return std::any_of(set.edges.begin(), set.edges.end(), [&](std::uint32_t id) {
          const BRepAdaptor_Curve curve(edgeById(edges, id));
          return curve.GetType() == GeomAbs_Circle && curve.Circle().Radius() < set.radius - 1e-7 * std::max(1.0, set.radius);
        });
      });
      if (tighter) {
        if (auto cornered = detail::cornerBlended(impl_->shape, impl_->faceNames, overflowEdges(), namePrefix + ":")) {
          auto impl = std::make_unique<Impl>();
          impl->shape = std::move(cornered->shape);
          impl->faceNames = std::move(cornered->faceNames);
          return Solid(std::move(impl));
        }
      }
      std::vector<int> around = edgesAround(impl_->shape, blended);
      std::string failure;
      std::optional<detail::UnifiedBody> unified;
      for (const int attempt : {0, 1, 2}) {
        if (attempt > 0) {
          interruption::check();
        }
        if (attempt == 2) {
          // Radius points and conic sections are given on the edges of the body as it is.
          if (std::any_of(some.begin(), some.end(), [](const BlendSet& set) { return !set.points.empty() || set.conic; })) {
            break;
          }
          unified = detail::unifiedForBlend(impl_->shape, impl_->faceNames, blended);
          if (!unified) {
            break;
          }
          std::vector<std::uint32_t> merged;
          merged.reserve(blended.size());
          for (const std::uint32_t id : blended) {
            merged.push_back(unified->edgeIds[id - 1]);
          }
          around = edgesAround(unified->shape, merged);
        }
        const bool repaired = attempt == 1;
        const TopoDS_Shape before = attempt == 2 ? unified->shape : repaired ? withEdgesRepaired(impl_->shape, around) : impl_->shape;
        const std::vector<std::string>& names = attempt == 2 ? unified->faceNames : impl_->faceNames;
        TopTools_IndexedMapOfShape edges;
        TopExp::MapShapes(before, TopAbs_EDGE, edges);
        const auto edgeOf = [&](std::uint32_t id) { return edgeById(edges, attempt == 2 ? unified->edgeIds[id - 1] : id); };

        BRepFilletAPI_MakeFillet maker(before);
        if (repaired) {
          const double tolerance = walkingTolerance(before, around);
          maker.SetParams(1e-2, tolerance, 1e-5, tolerance, 1e-5, 1e-3);
        }
        for (const BlendSet& set : some) {
          for (const std::uint32_t id : set.edges) {
            const TopoDS_Edge edge = edgeOf(id);
            // By its center radius, the boundary radius of a conic follows the angle of the faces.
            const bool byCenter = set.conic && set.conic->method == ConicSection::Method::CenterAndRho;
            maker.Add(byCenter ? detail::boundaryRadius(set.conic->centerRadius, set.conic->rho, detail::wedgeSine(before, edge)) : set.radius, edge);
          }
        }
        for (const BlendSet& set : some) {
          std::map<std::uint32_t, std::vector<RadiusPoint>> byEdge;
          for (const RadiusPoint& point : set.points) {
            if (!(point.radius > 0.0) || point.at < -1e-9 || point.at > 1.0 + 1e-9) {
              throw std::invalid_argument("a radius point has a strictly positive radius and lies between the ends of its edge");
            }
            byEdge[point.edge].push_back(point);
          }
          // Edges that follow one another share a vertex: a radius given there on
          // one of them holds for both, whichever is read first.
          NCollection_DataMap<TopoDS_Shape, double, TopTools_ShapeMapHasher> given;
          for (const auto& [id, points] : byEdge) {
            TopoDS_Vertex first;
            TopoDS_Vertex last;
            TopExp::Vertices(TopoDS::Edge(edgeOf(id).Oriented(TopAbs_FORWARD)), first, last);
            for (const RadiusPoint& point : points) {
              if (point.at > 1e-9 && point.at < 1.0 - 1e-9) {
                continue;
              }
              const TopoDS_Vertex& vertex = point.at < 0.5 ? first : last;
              if (given.IsBound(vertex) && std::abs(given.Find(vertex) - point.radius) > 1e-9) {
                throw std::invalid_argument("two radius points at the same end of an edge give different radii");
              }
              given.Bind(vertex, point.radius);
            }
          }
          for (auto& [id, points] : byEdge) {
            const TopoDS_Edge edge = edgeOf(id);
            const int contour = maker.Contour(edge);
            if (contour < 1) {
              throw std::invalid_argument("a radius point lies on an edge that is not blended");
            }
            // The first point given on a contour replaces its constant radius by a law, which is then set at both its ends.
            if (maker.IsConstant(contour)) {
              maker.SetRadius(set.radius, contour, maker.FirstVertex(contour));
              maker.SetRadius(set.radius, contour, maker.LastVertex(contour));
            }
            // The start of an edge is where the parameter of its curve begins.
            TopoDS_Vertex first;
            TopoDS_Vertex last;
            TopExp::Vertices(TopoDS::Edge(edge.Oriented(TopAbs_FORWARD)), first, last);
            std::sort(points.begin(), points.end(), [](const RadiusPoint& a, const RadiusPoint& b) { return a.at < b.at; });
            const double atStart = given.IsBound(first) ? given.Find(first) : set.radius;
            const double atEnd = given.IsBound(last) ? given.Find(last) : set.radius;
            std::vector<RadiusPoint> inside;
            for (const RadiusPoint& point : points) {
              if (point.at > 1e-9 && point.at < 1.0 - 1e-9) {
                inside.push_back(point);
              }
            }
            maker.SetRadius(atStart, contour, first);
            maker.SetRadius(atEnd, contour, last);
            if (inside.empty()) {
              continue;
            }
            int rank = 0;
            for (int k = 1; k <= maker.NbEdges(contour); ++k) {
              if (maker.Edge(contour, k).IsSame(edge)) {
                rank = k;
              }
            }
            // The law of an edge is given from one of its ends to the other, in the sense the contour runs.
            const bool along = maker.Abscissa(contour, first) < maker.Abscissa(contour, last);
            TColgp_Array1OfPnt2d law(1, static_cast<int>(inside.size()) + 2);
            law.SetValue(1, gp_Pnt2d(0.0, along ? atStart : atEnd));
            for (std::size_t k = 0; k < inside.size(); ++k) {
              const RadiusPoint& point = along ? inside[k] : inside[inside.size() - 1 - k];
              law.SetValue(static_cast<int>(k) + 2, gp_Pnt2d(along ? point.at : 1.0 - point.at, point.radius));
            }
            law.SetValue(law.Upper(), gp_Pnt2d(1.0, along ? atEnd : atStart));
            maker.SetRadius(law, contour, rank);
          }
        }
        try {
          maker.Build();
        } catch (const Standard_Failure& thrown) {
          failure = failure.empty() ? std::string("fillet: ") + thrown.GetMessageString() : failure;
          continue;
        }
        if (!maker.IsDone()) {
          failure = failure.empty() ? filletFailure(maker) : failure;
          continue;
        }
        auto impl = std::make_unique<Impl>();
        impl->shape = maker.Shape();
        // Named on the circular blend: the conic faces replace its faces in place.
        impl->faceNames = blendNames(maker, before, names, impl->shape, namePrefix + ":");
        std::vector<detail::ConicFace> conic;
        for (const BlendSet& set : some) {
          if (!set.conic) {
            continue;
          }
          for (const std::uint32_t id : set.edges) {
            const int contour = maker.Contour(edgeOf(id));
            for (int k = 1; contour > 0 && k <= maker.NbEdges(contour); ++k) {
              for (const TopoDS_Shape& face : maker.Generated(maker.Edge(contour, k))) {
                if (face.ShapeType() == TopAbs_FACE &&
                    std::none_of(conic.begin(), conic.end(), [&](const detail::ConicFace& known) { return known.face.IsSame(face); })) {
                  conic.push_back({TopoDS::Face(face), *set.conic});
                }
              }
            }
          }
        }
        if (!conic.empty()) {
          impl->shape = detail::conicBlended(impl->shape, conic);
        }
        const std::optional<TopoDS_Shape> valid = validOrRepaired(impl->shape, before, walkingTolerance(before, around));
        if (!valid) {
          failure = failure.empty() ? (conic.empty() ? "the fillet produced an invalid solid" : "the conic blend produced an invalid solid") : failure;
          continue;
        }
        impl->shape = *valid;
        return Solid(std::move(impl));
      }
      if (plain) {
        interruption::check();
        const std::vector<detail::OverflowEdge> swept = overflowEdges();
        if (auto rolled = detail::sectionBlended(impl_->shape, impl_->faceNames, swept, false, namePrefix + ":")) {
          auto impl = std::make_unique<Impl>();
          impl->shape = std::move(rolled->shape);
          impl->faceNames = std::move(rolled->faceNames);
          return Solid(std::move(impl));
        }
        if (auto rounded = detail::fullRounded(impl_->shape, impl_->faceNames, swept, namePrefix + ":")) {
          auto impl = std::make_unique<Impl>();
          impl->shape = std::move(rounded->shape);
          impl->faceNames = std::move(rounded->faceNames);
          Solid partial(std::move(impl));
          TopTools_IndexedMapOfShape after;
          TopExp::MapShapes(partial.impl_->shape, TopAbs_EDGE, after);
          std::vector<BlendSet> rest;
          std::size_t k = 0;
          for (const BlendSet& set : some) {
            BlendSet left{{}, set.radius};
            for (std::size_t n = 0; n < set.edges.size(); ++n, ++k) {
              if (rounded->rest[k].IsNull()) {
                continue;
              }
              const int id = after.FindIndex(rounded->rest[k]);
              if (id < 1) {
                throw std::runtime_error(failure);
              }
              left.edges.push_back(static_cast<std::uint32_t>(id));
            }
            if (!left.edges.empty()) {
              rest.push_back(std::move(left));
            }
          }
          if (rest.empty()) {
            return partial;
          }
          return partial.filletEdges(std::span<const BlendSet>(rest), namePrefix);
        }
      }
      throw std::runtime_error(failure);
    });
  };
  return builtBySets("fillet", sets.size(), [&] { return build(sets); }, [&](std::size_t k) { build(sets.subspan(k, 1)); });
}

std::vector<std::uint32_t> Solid::tangentChain(std::span<const std::uint32_t> edgeIds) const {
  return guarded("tangentChain", [&] {
    TopTools_IndexedMapOfShape edges;
    TopExp::MapShapes(impl_->shape, TopAbs_EDGE, edges);
    // The fillet builder is only asked which edges it would follow: nothing is built.
    BRepFilletAPI_MakeFillet maker(impl_->shape);
    for (const std::uint32_t id : edgeIds) {
      maker.Add(1.0, edgeById(edges, id));
    }
    std::vector<std::uint32_t> chain;
    for (int contour = 1; contour <= maker.NbContours(); ++contour) {
      for (int k = 1; k <= maker.NbEdges(contour); ++k) {
        const int id = edges.FindIndex(maker.Edge(contour, k));
        if (id > 0 && std::find(chain.begin(), chain.end(), static_cast<std::uint32_t>(id)) == chain.end()) {
          chain.push_back(static_cast<std::uint32_t>(id));
        }
      }
    }
    return chain;
  });
}

Solid Solid::chamferEdges(std::span<const std::uint32_t> edgeIds, double distance, std::uint32_t featureTag) const {
  ChamferSection section;
  section.distance = distance;
  return chamferEdges(edgeIds, section, "chamfer:" + std::to_string(featureTag));
}

Solid Solid::chamferEdges(std::span<const std::uint32_t> edgeIds, const ChamferSection& section,
                          const std::string& namePrefix) const {
  const ChamferSet set{{edgeIds.begin(), edgeIds.end()}, section};
  return chamferEdges(std::span(&set, 1), namePrefix);
}

Solid Solid::chamferEdges(std::span<const ChamferSet> sets, const std::string& namePrefix) const {
  if (sets.empty()) {
    throw std::invalid_argument("a chamfer needs at least one edge");
  }
  for (const ChamferSet& set : sets) {
    const ChamferSection& section = set.section;
    if (!(section.distance > 0.0)) {
      throw std::invalid_argument("chamfer distance must be strictly positive");
    }
    if (section.kind == ChamferSection::Kind::Asymmetric && !(section.distance2 > 0.0)) {
      throw std::invalid_argument("the second chamfer distance must be strictly positive");
    }
    if (section.kind == ChamferSection::Kind::OffsetAndAngle && !(section.angle > 0.0 && section.angle < 90.0)) {
      throw std::invalid_argument("a chamfer angle lies strictly between 0 and 90 degrees");
    }
    if (set.edges.empty()) {
      throw std::invalid_argument("a chamfer needs at least one edge");
    }
  }
  // The face a distance is measured on must not depend on the order of the
  // topology: it is the one whose name sorts first.
  const auto firstFace = [](const TopTools_IndexedDataMapOfShapeListOfShape& edgeFaces, const TopTools_IndexedMapOfShape& faces,
                            const std::vector<std::string>& names, const TopoDS_Edge& edge, bool reverse) {
    std::vector<std::pair<std::string, TopoDS_Shape>> around;
    for (const TopoDS_Shape& face : edgeFaces.FindFromKey(edge)) {
      around.emplace_back(names[static_cast<std::size_t>(faces.FindIndex(face)) - 1], face);
    }
    if (around.size() != 2) {
      throw std::runtime_error("an edge to chamfer does not separate two faces");
    }
    std::sort(around.begin(), around.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
    return TopoDS::Face(around[reverse ? 1 : 0].second);
  };
  const auto build = [&](std::span<const ChamferSet> some) {
    return guarded("chamfer", [&] {
      requireSolid(impl_->shape, "chamfered");
      std::vector<std::uint32_t> chamfered;
      for (const ChamferSet& set : some) {
        chamfered.insert(chamfered.end(), set.edges.begin(), set.edges.end());
      }
      std::vector<int> around = edgesAround(impl_->shape, chamfered);
      std::string failure;
      std::optional<detail::UnifiedBody> unified;
      for (const int attempt : {0, 1, 2}) {
        if (attempt > 0) {
          interruption::check();
        }
        if (attempt == 2) {
          // The side a distance or an angle is measured on is told by the names of the faces, which a merge changes.
          if (std::any_of(some.begin(), some.end(), [](const ChamferSet& set) { return set.section.kind != ChamferSection::Kind::Symmetric; })) {
            break;
          }
          unified = detail::unifiedForBlend(impl_->shape, impl_->faceNames, chamfered);
          if (!unified) {
            break;
          }
          std::vector<std::uint32_t> merged;
          merged.reserve(chamfered.size());
          for (const std::uint32_t id : chamfered) {
            merged.push_back(unified->edgeIds[id - 1]);
          }
          around = edgesAround(unified->shape, merged);
        }
        const bool repaired = attempt == 1;
        const TopoDS_Shape before = attempt == 2 ? unified->shape : repaired ? withEdgesRepaired(impl_->shape, around) : impl_->shape;
        const std::vector<std::string>& names = attempt == 2 ? unified->faceNames : impl_->faceNames;
        TopTools_IndexedMapOfShape edges;
        TopExp::MapShapes(before, TopAbs_EDGE, edges);
        const auto edgeOf = [&](std::uint32_t id) { return edgeById(edges, attempt == 2 ? unified->edgeIds[id - 1] : id); };
        TopTools_IndexedMapOfShape faces;
        TopExp::MapShapes(before, TopAbs_FACE, faces);
        TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
        TopExp::MapShapesAndAncestors(before, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
        BRepFilletAPI_MakeChamfer maker(before);
        for (const ChamferSet& set : some) {
          const ChamferSection& section = set.section;
          for (const std::uint32_t id : set.edges) {
            const TopoDS_Edge edge = edgeOf(id);
            switch (section.kind) {
              case ChamferSection::Kind::Symmetric:
                maker.Add(section.distance, edge);
                break;
              case ChamferSection::Kind::Asymmetric:
                maker.Add(section.distance, section.distance2, edge, firstFace(edgeFaces, faces, names, edge, section.reverse));
                break;
              case ChamferSection::Kind::OffsetAndAngle:
                maker.AddDA(section.distance, section.angle * std::numbers::pi / 180.0, edge,
                            firstFace(edgeFaces, faces, names, edge, section.reverse));
                break;
            }
          }
        }
        try {
          maker.Build();
        } catch (const Standard_Failure& thrown) {
          failure = failure.empty() ? std::string("chamfer: ") + thrown.GetMessageString() : failure;
          continue;
        }
        if (!maker.IsDone()) {
          failure = failure.empty() ? "the chamfer could not be built with this distance" : failure;
          continue;
        }
        auto impl = std::make_unique<Impl>();
        impl->shape = maker.Shape();
        const std::optional<TopoDS_Shape> valid = validOrRepaired(impl->shape, before, walkingTolerance(before, around));
        if (!valid) {
          failure = failure.empty() ? "the chamfer produced an invalid solid" : failure;
          continue;
        }
        // Named on the library's result, whose faces its history knows; the copy keeps their order.
        impl->faceNames = blendNames(maker, before, names, impl->shape, namePrefix + ":");
        impl->shape = *valid;
        return Solid(std::move(impl));
      }
      if (std::none_of(some.begin(), some.end(), [](const ChamferSet& set) { return set.section.kind == ChamferSection::Kind::OffsetAndAngle; })) {
        interruption::check();
        std::vector<detail::OverflowEdge> swept;
        TopTools_IndexedMapOfShape edges;
        TopExp::MapShapes(impl_->shape, TopAbs_EDGE, edges);
        TopTools_IndexedMapOfShape faces;
        TopExp::MapShapes(impl_->shape, TopAbs_FACE, faces);
        TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
        TopExp::MapShapesAndAncestors(impl_->shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
        const auto edgeNames = nameEdges(impl_->shape, impl_->faceNames).canonical;
        for (const ChamferSet& set : some) {
          for (const std::uint32_t id : set.edges) {
            detail::OverflowEdge given{edgeById(edges, id), set.section.distance, edgeNames[id - 1]};
            if (set.section.kind == ChamferSection::Kind::Asymmetric) {
              given.first = firstFace(edgeFaces, faces, impl_->faceNames, given.edge, set.section.reverse);
              given.second = set.section.distance2;
            }
            swept.push_back(std::move(given));
          }
        }
        if (auto cut = detail::sectionBlended(impl_->shape, impl_->faceNames, swept, true, namePrefix + ":")) {
          auto impl = std::make_unique<Impl>();
          impl->shape = std::move(cut->shape);
          impl->faceNames = std::move(cut->faceNames);
          return Solid(std::move(impl));
        }
      }
      throw std::runtime_error(failure);
    });
  };
  return builtBySets("chamfer", sets.size(), [&] { return build(sets); }, [&](std::size_t k) { build(sets.subspan(k, 1)); });
}

Solid Solid::cylinder(const std::array<double, 3>& base, const std::array<double, 3>& axis, double radius, double height,
                      const std::string& namePrefix) {
  if (!(radius > 0.0 && height > 0.0)) {
    throw std::invalid_argument("a cylinder needs a positive radius and height");
  }
  return guarded("cylinder", [&] {
    BRepPrimAPI_MakeCylinder maker(gp_Ax2(toPnt(base), toDir(axis)), radius, height);
    auto impl = std::make_unique<Impl>();
    impl->shape = maker.Shape();
    FaceNaming naming;
    naming.bind({maker.Cylinder().LateralFace()}, namePrefix + ":wall");
    naming.bind({maker.Cylinder().BottomFace()}, namePrefix + ":start");
    naming.bind({maker.Cylinder().TopFace()}, namePrefix + ":end");
    impl->faceNames = naming.inOrder(impl->shape, namePrefix + ":");
    return Solid(std::move(impl));
  });
}

namespace {

// One pass of unification, carrying the names of the faces across it. Of the
// faces merged into one, the name of the earliest operand wins (the body, then
// each tool in order, as tools applied one by one would leave it), and the first
// in alphabetical order among equals: the choice must not depend on the order of
// the topology.
Combined unified(const Combined& input, const std::map<std::string, std::size_t>& rankOf, bool unifyFaces,
                 const TopTools_MapOfShape& keep) {
  ShapeUpgrade_UnifySameDomain unifier(input.shape, !unifyFaces, unifyFaces, false);
  unifier.KeepShapes(keep);
  // Two surfaces are one when nowhere on the body they part by more than the length two points
  // are told apart by. The library's own angle, 1e-12, keeps apart planes drawn from coordinates
  // written with twelve digits, which turn by some 1e-11 over a few millimetres.
  Bnd_Box box;
  BRepBndLib::Add(input.shape, box);
  if (!box.IsVoid()) {
    unifier.SetAngularTolerance(std::max(Precision::Angular(), Precision::Confusion() / std::sqrt(box.SquareExtent())));
  }
  unifier.Build();
  const auto history = unifier.History();
  Combined output{unifier.Shape(), {}};

  TopTools_IndexedMapOfShape before;
  TopExp::MapShapes(input.shape, TopAbs_FACE, before);
  TopTools_IndexedMapOfShape after;
  TopExp::MapShapes(output.shape, TopAbs_FACE, after);
  std::vector<std::vector<std::string>> candidates(static_cast<std::size_t>(after.Extent()));
  for (int id = 1; id <= before.Extent(); ++id) {
    if (history->IsRemoved(before(id))) {
      continue;
    }
    const auto& modified = history->Modified(before(id));
    const TopoDS_Shape& face = modified.IsEmpty() ? before(id) : modified.First();
    const int target = after.FindIndex(face);
    if (target > 0) {
      candidates[static_cast<std::size_t>(target) - 1].push_back(input.names[static_cast<std::size_t>(id) - 1]);
    }
  }
  for (std::size_t k = 0; k < candidates.size(); ++k) {
    auto& names = candidates[k];
    if (names.empty()) {
      output.names.push_back("boolean:untracked;" + std::to_string(k + 1));
      continue;
    }
    const auto rank = [&](const std::string& name) {
      const auto found = rankOf.find(name);
      return found == rankOf.end() ? std::numeric_limits<std::size_t>::max() : found->second;
    };
    std::sort(names.begin(), names.end(),
              [&](const std::string& a, const std::string& b) { return std::pair(rank(a), a) < std::pair(rank(b), b); });
    output.names.push_back(names.front());
  }
  return output;
}

// Merges what a boolean leaves needlessly divided: a face of the tool lying in
// the surface of a face of the body it touches becomes one face with it, pieces
// of one face that touch become one again, and the edges this leaves in line
// become one edge. Faces that were both already in one operand were separate
// before the boolean and stay so. `operands` are the body first, then each tool.
// With `onlyIfMerged`, a result whose faces all stay apart is left untouched.
Combined mergedAcrossSeam(const Combined& fused, const std::vector<TopoDS_Shape>& operands,
                          BRepBuilderAPI_MakeShape& maker, bool onlyIfMerged) {
  // Which face of which operand each face of the union is, or is a piece of. A
  // face common to several counts as the earliest's.
  NCollection_DataMap<TopoDS_Shape, int, TopTools_ShapeMapHasher> origin;
  NCollection_DataMap<TopoDS_Shape, std::size_t, TopTools_ShapeMapHasher> sideOf;
  int rank = 0;
  for (std::size_t side = 0; side < operands.size(); ++side) {
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(operands[side], TopAbs_FACE, faces);
    for (int id = 1; id <= faces.Extent(); ++id) {
      ++rank;
      if (maker.IsDeleted(faces(id))) {
        continue;
      }
      auto pieces = facesOf(maker.Modified(faces(id)));
      if (pieces.empty()) {
        pieces.push_back(faces(id));
      }
      for (const TopoDS_Shape& piece : pieces) {
        if (origin.IsBound(piece)) {
          continue;
        }
        origin.Bind(piece, rank);
        sideOf.Bind(piece, side);
      }
    }
  }
  // An edge stays where it separates two faces that were already two faces of
  // one operand before the union. It goes where the union put it: between two
  // operands, or across one face it cut in pieces.
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(fused.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  TopTools_MapOfShape keep;
  for (int id = 1; id <= edgeFaces.Extent(); ++id) {
    const auto& faces = edgeFaces(id);
    const auto originOf = [&](const TopoDS_Shape& face) { return origin.IsBound(face) ? origin.Find(face) : 0; };
    const auto sideOfFace = [&](const TopoDS_Shape& face) { return sideOf.IsBound(face) ? sideOf.Find(face) : operands.size(); };
    const bool sameSide = std::all_of(faces.begin(), faces.end(),
                                      [&](const TopoDS_Shape& face) { return sideOfFace(face) == sideOfFace(faces.First()); });
    const bool onePiece = std::all_of(faces.begin(), faces.end(), [&](const TopoDS_Shape& face) {
      return originOf(face) != 0 && originOf(face) == originOf(faces.First());
    });
    if (sameSide && !(onePiece && faces.Extent() > 1)) {
      keep.Add(edgeFaces.FindKey(id));
    }
  }
  std::map<std::string, std::size_t> rankOf;
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(fused.shape, TopAbs_FACE, faces);
  for (int id = 1; id <= faces.Extent(); ++id) {
    if (sideOf.IsBound(faces(id))) {
      const std::string& name = fused.names[static_cast<std::size_t>(id) - 1];
      const std::size_t side = sideOf.Find(faces(id));
      const auto at = rankOf.try_emplace(name, side).first;
      at->second = std::min(at->second, side);
    }
  }
  const Combined facesMerged = unified(fused, rankOf, true, keep);
  if (onlyIfMerged && faces.Extent() == countSubshapes(facesMerged.shape, TopAbs_FACE)) {
    return fused;
  }
  Combined result = unified(facesMerged, rankOf, false, {});
  // Merging is a tidying of a boolean that is already correct: if it damages
  // the solid or its volume, the boolean is kept as it was.
  const auto volumeKept = [&] {
    const double volume = volumeOf(fused.shape);
    return std::abs(volumeOf(result.shape) - volume) <= 1e-9 * std::max(1.0, std::abs(volume));
  };
  if (!BRepCheck_Analyzer(result.shape).IsValid() || (onlyIfMerged && !volumeKept())) {
    return fused;
  }
  return result;
}

// What a subtraction leaves that a kernel without seams has not: a seam ending inside a curve, and a
// vertex where only two pieces of one circle or line meet, such as where a face of the tool touched a
// curved face of the body.
Combined withoutNeedlessVertices(const Combined& input) {
  Combined moved = seamsOffCurves(input);
  const TopTools_MapOfShape needless = needlessVertices(moved.shape);
  if (needless.IsEmpty()) {
    return moved;
  }
  TopTools_MapOfShape keep;
  for (TopExp_Explorer vertex(moved.shape, TopAbs_VERTEX); vertex.More(); vertex.Next()) {
    if (!needless.Contains(vertex.Current())) {
      keep.Add(vertex.Current());
    }
  }
  Combined joined = unified(moved, {}, false, keep);
  const double volume = volumeOf(moved.shape);
  if (countSubshapes(joined.shape, TopAbs_FACE) != countSubshapes(moved.shape, TopAbs_FACE) || !BRepCheck_Analyzer(joined.shape).IsValid() ||
      std::abs(volumeOf(joined.shape) - volume) > 1e-9 * std::max(1.0, std::abs(volume))) {
    return moved;
  }
  return joined;
}

// The boolean named: pieces of one face are told apart only once the merge has
// said which of them remain apart. A union always merges across its seams; a
// subtraction or an intersection only when some face merges.
Combined mergedBoolean(Combined fused, FaceNaming& naming, const std::vector<TopoDS_Shape>& operands,
                       BRepBuilderAPI_MakeShape& maker, bool unite) {
  fused.names = naming.unresolved(fused.shape, "boolean:");
  auto merged = mergedAcrossSeam(fused, operands, maker, !unite);
  if (!unite && merged.shape.IsSame(fused.shape)) {
    return withoutNeedlessVertices({std::move(merged.shape), naming.inOrder(fused.shape, "boolean:")});
  }
  Combined result{std::move(merged.shape), {}};
  FaceNaming pieces;
  std::map<std::string, std::vector<TopoDS_Shape>> sharing;
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(result.shape, TopAbs_FACE, faces);
  for (int id = 1; id <= faces.Extent(); ++id) {
    sharing[merged.names[static_cast<std::size_t>(id) - 1]].push_back(faces(id));
  }
  for (const auto& [name, group] : sharing) {
    pieces.bind(group, name);
  }
  result.names = pieces.inOrder(result.shape, "boolean:");
  return unite ? result : withoutNeedlessVertices(result);
}

}  // namespace

Solid Solid::united(const Solid& tool) const {
  if (sheet() || tool.sheet()) {
    throw std::runtime_error("a sheet body cannot be united, subtracted or intersected: sew sheets together, or thicken a sheet into a solid");
  }
  return guarded("unite", [&] {
    FaceNaming naming;
    // The constructor that takes both shapes builds at once: a `Build` after it would build a second time.
    BRepAlgoAPI_Fuse maker;
    maker.SetArguments(listOf(impl_->shape));
    maker.SetTools(listOf(tool.impl_->shape));
    const Handle(Interruptible) indicator = new Interruptible;
    maker.Build(indicator->Start());
    if (!maker.IsDone()) {
      throw std::runtime_error("the bodies could not be united");
    }
    Combined fused{maker.Shape(), {}};
    if (solidCount(fused.shape) > solidCount(impl_->shape)) {
      throw std::runtime_error("the new material does not touch the body: nothing to unite it with");
    }
    const double before = volumeOf(impl_->shape);
    if (volumeOf(fused.shape) - before <= negligibleVolume(before)) {
      throw std::runtime_error("the new material lies entirely inside the body: nothing would be added");
    }
    if (!BRepCheck_Analyzer(fused.shape).IsValid()) {
      throw std::runtime_error("uniting the bodies produced an invalid solid");
    }
    inheritNames(maker, impl_->shape, impl_->faceNames, naming);
    inheritNames(maker, tool.impl_->shape, tool.impl_->faceNames, naming);
    auto merged = mergedBoolean(fused, naming, {impl_->shape, tool.impl_->shape}, maker, true);
    auto impl = std::make_unique<Impl>();
    impl->shape = std::move(merged.shape);
    impl->faceNames = std::move(merged.names);
    return Solid(std::move(impl));
  });
}

Solid Solid::subtracted(const Solid& tool, bool mergePieces) const {
  if (sheet() || tool.sheet()) {
    throw std::runtime_error("a sheet body cannot be united, subtracted or intersected: sew sheets together, or thicken a sheet into a solid");
  }
  return guarded("subtract", [&] {
    FaceNaming naming;
    BRepAlgoAPI_Cut maker;
    maker.SetArguments(listOf(impl_->shape));
    maker.SetTools(listOf(tool.impl_->shape));
    const Handle(Interruptible) indicator = new Interruptible;
    maker.Build(indicator->Start());
    if (!maker.IsDone()) {
      throw std::runtime_error("the material could not be removed");
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = maker.Shape();
    const double before = volumeOf(impl_->shape);
    if (before - volumeOf(impl->shape) <= negligibleVolume(before)) {
      throw std::runtime_error("nothing would be removed: the tool does not go into the body");
    }
    if (!TopExp_Explorer(impl->shape, TopAbs_SOLID).More()) {
      throw std::runtime_error("nothing would remain of the body");
    }
    if (!BRepCheck_Analyzer(impl->shape).IsValid()) {
      throw std::runtime_error("removing the material produced an invalid solid");
    }
    inheritNames(maker, impl_->shape, impl_->faceNames, naming);
    inheritNames(maker, tool.impl_->shape, tool.impl_->faceNames, naming);
    if (!mergePieces) {
      impl->faceNames = naming.inOrder(impl->shape, "boolean:");
      return Solid(std::move(impl));
    }
    auto merged = mergedBoolean(Combined{impl->shape, {}}, naming, {impl_->shape, tool.impl_->shape}, maker, false);
    impl->shape = std::move(merged.shape);
    impl->faceNames = std::move(merged.names);
    return Solid(std::move(impl));
  });
}

namespace {

std::atomic<bool> combiningAtOnce = true;

}  // namespace

bool setCombinedAtOnce(bool enabled) { return combiningAtOnce.exchange(enabled); }

std::optional<Solid> Solid::combinedAtOnce(std::span<const Solid* const> tools, bool unite, bool mergePieces) const {
  if (!combiningAtOnce || tools.size() < 2 || sheet() ||
      std::any_of(tools.begin(), tools.end(), [](const Solid* tool) { return tool->sheet(); })) {
    return std::nullopt;
  }
  // A fault of the library in this many-tool boolean, a call one by one does not make, falls back
  // to one by one rather than refuse the pattern; the fault is still counted, the reply tainted.
  try {
    return combinedAtOnceGuarded(tools, unite, mergePieces);
  } catch (const std::runtime_error&) {
    return std::nullopt;
  } catch (const GeometryFault&) {
    return std::nullopt;
  }
}

std::optional<Solid> Solid::combinedAtOnceGuarded(std::span<const Solid* const> tools, bool unite, bool mergePieces) const {
  return guarded(unite ? "unite" : "subtract", [&]() -> std::optional<Solid> {
    TopTools_ListOfShape arguments;
    TopTools_ListOfShape toolShapes;
    std::vector<TopoDS_Shape> operands{impl_->shape};
    arguments.Append(impl_->shape);
    for (const Solid* tool : tools) {
      toolShapes.Append(tool->impl_->shape);
      operands.push_back(tool->impl_->shape);
    }
    BRepAlgoAPI_Fuse fuse;
    BRepAlgoAPI_Cut cut;
    BRepAlgoAPI_BooleanOperation& maker = unite ? static_cast<BRepAlgoAPI_BooleanOperation&>(fuse) : cut;
    maker.SetArguments(arguments);
    maker.SetTools(toolShapes);
    const Handle(Interruptible) indicator = new Interruptible;
    maker.Build(indicator->Start());
    if (!maker.IsDone()) {
      return std::nullopt;
    }
    const TopoDS_Shape& result = maker.Shape();
    const auto imagesOf = [&](const TopoDS_Shape& face) {
      auto images = facesOf(maker.Modified(face));
      if (images.empty() && !maker.IsDeleted(face)) {
        images.push_back(face);
      }
      return images;
    };
    TopTools_MapOfShape fromBody;
    for (TopExp_Explorer face(impl_->shape, TopAbs_FACE); face.More(); face.Next()) {
      for (const TopoDS_Shape& image : imagesOf(face.Current())) {
        fromBody.Add(image);
      }
    }
    // Each copy must leave a face of its own, one that is neither the body's nor an earlier copy's:
    // a copy that only touches the body, lies inside it or inside the copies before it, or lies on
    // one of them, is refused one by one and names its instance there.
    TopTools_MapOfShape claimed = fromBody;
    for (const Solid* tool : tools) {
      bool own = false;
      std::vector<TopoDS_Shape> images;
      for (TopExp_Explorer face(tool->impl_->shape, TopAbs_FACE); face.More(); face.Next()) {
        for (const TopoDS_Shape& image : imagesOf(face.Current())) {
          own = own || !claimed.Contains(image);
          images.push_back(image);
        }
      }
      if (!own) {
        return std::nullopt;
      }
      for (const TopoDS_Shape& image : images) {
        claimed.Add(image);
      }
    }
    // A copy that joins two solids of the body would hide a copy floating apart in the count of
    // solids: each solid of a union must hold a face of the body.
    if (unite) {
      for (TopExp_Explorer solid(result, TopAbs_SOLID); solid.More(); solid.Next()) {
        bool touched = false;
        for (TopExp_Explorer face(solid.Current(), TopAbs_FACE); face.More() && !touched; face.Next()) {
          touched = fromBody.Contains(face.Current());
        }
        if (!touched) {
          return std::nullopt;
        }
      }
    }
    const double before = volumeOf(impl_->shape);
    const double change = unite ? volumeOf(result) - before : before - volumeOf(result);
    if (change <= negligibleVolume(before) || solidCount(result) == 0 || !BRepCheck_Analyzer(result).IsValid()) {
      return std::nullopt;
    }
    FaceNaming naming;
    inheritNames(maker, impl_->shape, impl_->faceNames, naming);
    for (const Solid* tool : tools) {
      inheritNames(maker, tool->impl_->shape, tool->impl_->faceNames, naming);
    }
    auto impl = std::make_unique<Impl>();
    if (!unite && !mergePieces) {
      impl->shape = result;
      impl->faceNames = naming.inOrder(impl->shape, "boolean:");
      return Solid(std::move(impl));
    }
    auto merged = mergedBoolean(Combined{result, {}}, naming, operands, maker, unite);
    impl->shape = std::move(merged.shape);
    impl->faceNames = std::move(merged.names);
    return Solid(std::move(impl));
  });
}

double Solid::commonVolume(const Solid& other) const {
  if (sheet() || other.sheet()) {
    return 0.0;
  }
  return guarded("commonVolume", [&] {
    BRepAlgoAPI_Common maker(impl_->shape, other.impl_->shape);
    maker.Build();
    if (!maker.IsDone()) {
      throw std::runtime_error("the bodies could not be compared");
    }
    return volumeOf(maker.Shape());
  });
}

std::vector<std::string> Solid::faceNames() const { return impl_->faceNames; }

namespace {

std::vector<std::string> namedByFaces(const char* kind, const FacetNaming& naming, const std::vector<std::uint32_t>& start, const std::vector<std::uint32_t>& faces) {
  std::vector<std::string> names;
  names.reserve(start.empty() ? 0 : start.size() - 1);
  for (std::size_t owner = 0; owner + 1 < start.size(); ++owner) {
    std::string name = kind;
    name += '(';
    for (std::uint32_t at = start[owner]; at < start[owner + 1]; ++at) {
      if (at != start[owner]) {
        name += '|';
      }
      name += naming.prefix;
      name += '#';
      name += std::to_string(faces[at]);
    }
    name += ')';
    names.push_back(std::move(name));
  }
  return names;
}

// A template, the implementation being private to `Solid`.
template <class Impl, class Naming>
const auto* facetNames(const Impl& impl, Naming&& namingOf) {
  using Memo = typename std::decay_t<decltype(*impl.names)>::value_type;
  if (impl.display == nullptr) {
    return static_cast<const Memo*>(nullptr);
  }
  auto& memo = *impl.names;
  if (!memo || !memo->shape.IsEqual(impl.shape) || memo->faceNames != impl.faceNames) {
    if (const std::shared_ptr<const FacetNaming> naming = namingOf(); naming != nullptr) {
      memo = Memo{impl.shape, impl.faceNames, namedByFaces("edge", *naming, naming->edgeStart, naming->edgeFaces),
                  namedByFaces("vertex", *naming, naming->vertexStart, naming->vertexFaces)};
    } else {
      memo = Memo{impl.shape, impl.faceNames, nameEdges(impl.shape, impl.faceNames).canonical, detail::vertexNames(impl.shape, impl.faceNames)};
    }
  }
  return static_cast<const Memo*>(&*memo);
}

}  // namespace

std::vector<std::string> Solid::edgeNames() const {
  return guarded("edgeNames", [&] {
    const auto* memo = facetNames(*impl_, [&] { return facetNaming(); });
    return memo != nullptr ? memo->edges : nameEdges(impl_->shape, impl_->faceNames).canonical;
  });
}

std::size_t Solid::edgeCount() const {
  if (const std::optional<StatsMemo>& memo = impl_->stats->stats; memo && memo->complete && reusableFor(*memo, impl_->shape)) {
    return static_cast<std::size_t>(memo->stats.edges);
  }
  return guarded("edgeCount", [&] {
    TopTools_IndexedMapOfShape edges;
    TopExp::MapShapes(impl_->shape, TopAbs_EDGE, edges);
    return static_cast<std::size_t>(edges.Extent());
  });
}

std::size_t Solid::vertexCount() const {
  if (const std::optional<StatsMemo>& memo = impl_->stats->stats; memo && memo->complete && reusableFor(*memo, impl_->shape)) {
    return static_cast<std::size_t>(memo->stats.vertices);
  }
  return guarded("vertexCount", [&] {
    TopTools_IndexedMapOfShape vertices;
    TopExp::MapShapes(impl_->shape, TopAbs_VERTEX, vertices);
    return static_cast<std::size_t>(vertices.Extent());
  });
}

std::optional<std::uint32_t> Solid::faceByName(std::string_view name) const {
  const auto found = std::find(impl_->faceNames.begin(), impl_->faceNames.end(), name);
  if (found == impl_->faceNames.end()) {
    return std::nullopt;
  }
  return static_cast<std::uint32_t>(found - impl_->faceNames.begin()) + 1;
}

Frame planeFrame(const std::array<double, 3>& point, const std::array<double, 3>& normal) {
  const gp_Vec raw(normal[0], normal[1], normal[2]);
  if (raw.Magnitude() < 1e-12) {
    throw std::invalid_argument("a plane needs a normal");
  }
  // On a plane that is not horizontal, y is world +Z projected onto it, so that
  // a sketch is never upside down. On a horizontal one x is world +X: facing
  // up, that is the frame of the XY datum plane.
  const gp_Vec n = raw.Normalized();
  const gp_Vec toPlane = n * gp_Vec(point[0], point[1], point[2]).Dot(n);
  gp_Vec x(1.0, 0.0, 0.0);
  gp_Vec y = gp_Vec(0.0, 0.0, 1.0) - n * n.Z();
  if (y.Magnitude() > 1e-7) {
    y.Normalize();
    x = y.Crossed(n);
  } else {
    y = n.Crossed(x);
  }
  Frame frame;
  frame.origin = toArray(toPlane.XYZ());
  frame.x = toArray(x.XYZ());
  frame.y = toArray(y.XYZ());
  frame.normal = toArray(n.XYZ());
  return frame;
}

std::optional<Frame> Solid::planarFaceFrame(std::uint32_t faceId) const {
  return guarded("planarFaceFrame", [&]() -> std::optional<Frame> {
    const TopoDS_Face face = faceById(impl_->shape, faceId);
    const BRepAdaptor_Surface surface(face);
    if (surface.GetType() != GeomAbs_Plane) {
      return std::nullopt;
    }
    const gp_Pln plane = surface.Plane();
    const gp_Dir normal = outwardPlaneNormal(face, plane);
    return planeFrame(toArray(plane.Location().XYZ()), toArray(normal.XYZ()));
  });
}

std::array<double, 2> Solid::extentAlong(const std::array<double, 3>& origin, const std::array<double, 3>& direction) const {
  return guarded("extentAlong", [&] {
    Bnd_Box box;
    BRepBndLib::AddOptimal(impl_->shape, box, false, false);
    if (box.IsVoid()) {
      return std::array<double, 2>{0.0, 0.0};
    }
    const gp_Pnt low = box.CornerMin();
    const gp_Pnt high = box.CornerMax();
    const gp_Vec axis(toDir(direction));
    std::array<double, 2> extent{std::numeric_limits<double>::max(), std::numeric_limits<double>::lowest()};
    for (int corner = 0; corner < 8; ++corner) {
      const gp_Pnt point((corner & 1) != 0 ? high.X() : low.X(), (corner & 2) != 0 ? high.Y() : low.Y(),
                         (corner & 4) != 0 ? high.Z() : low.Z());
      const double along = gp_Vec(toPnt(origin), point).Dot(axis);
      extent[0] = std::min(extent[0], along);
      extent[1] = std::max(extent[1], along);
    }
    return extent;
  });
}

std::optional<std::uint32_t> Solid::edgeByName(std::string_view name) const {
  return guarded("edgeByName", [&]() -> std::optional<std::uint32_t> {
    const auto names = nameEdges(impl_->shape, impl_->faceNames);
    for (const auto* list : {&names.canonical, &names.qualified}) {
      const auto found = std::find(list->begin(), list->end(), name);
      if (found != list->end()) {
        return static_cast<std::uint32_t>(found - list->begin()) + 1;
      }
    }
    return std::nullopt;
  });
}

std::array<double, 3> Solid::faceCentroid(std::uint32_t faceId) const {
  return guarded("faceCentroid", [&] {
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, faces);
    if (faceId < 1 || faceId > static_cast<std::uint32_t>(faces.Extent())) {
      throw std::invalid_argument("unknown face " + std::to_string(faceId));
    }
    return centroid(faces(static_cast<int>(faceId)));
  });
}

std::vector<std::uint32_t> Solid::neighbours(EntityKind kind, std::uint32_t id, EntityKind wanted) const {
  return guarded("neighbours", [&] {
    const auto typeOf = [](EntityKind one) { return one == EntityKind::Face ? TopAbs_FACE : one == EntityKind::Edge ? TopAbs_EDGE : TopAbs_VERTEX; };
    const TopoDS_Shape entity = subshapeById(impl_->shape, typeOf(kind), id, "entity");
    TopTools_IndexedMapOfShape all;
    TopExp::MapShapes(impl_->shape, typeOf(wanted), all);
    TopTools_IndexedMapOfShape found;
    const auto above = [&](const TopoDS_Shape& below, TopAbs_ShapeEnum belowType) {
      TopTools_IndexedDataMapOfShapeListOfShape ancestors;
      TopExp::MapShapesAndAncestors(impl_->shape, belowType, typeOf(wanted), ancestors);
      if (ancestors.Contains(below)) {
        for (const TopoDS_Shape& ancestor : ancestors.FindFromKey(below)) {
          found.Add(ancestor);
        }
      }
    };
    if (kind == wanted) {
      if (kind != EntityKind::Face) {
        throw std::invalid_argument("only faces have neighbours of their own kind");
      }
      for (TopExp_Explorer edge(entity, TopAbs_EDGE); edge.More(); edge.Next()) {
        above(edge.Current(), TopAbs_EDGE);
      }
    } else if (typeOf(wanted) > typeOf(kind)) {
      // Sub-shapes come after their owners in the order of the library.
      TopExp::MapShapes(entity, typeOf(wanted), found);
    } else {
      above(entity, typeOf(kind));
    }
    std::vector<std::uint32_t> ids;
    for (int rank = 1; rank <= found.Extent(); ++rank) {
      const int index = all.FindIndex(found(rank));
      if (index > 0 && !(kind == wanted && found(rank).IsSame(entity))) {
        ids.push_back(static_cast<std::uint32_t>(index));
      }
    }
    std::sort(ids.begin(), ids.end());
    return ids;
  });
}

std::vector<std::uint32_t> Solid::seamsOf(std::uint32_t faceId) const {
  return guarded("seamsOf", [&] {
    const TopoDS_Shape face = subshapeById(impl_->shape, TopAbs_FACE, faceId, "face");
    TopTools_IndexedMapOfShape all;
    TopExp::MapShapes(impl_->shape, TopAbs_EDGE, all);
    std::map<int, int> uses;
    for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
      const int index = all.FindIndex(edge.Current());
      uses[index] += BRep_Tool::Degenerated(TopoDS::Edge(edge.Current())) ? 2 : 1;
    }
    std::vector<std::uint32_t> ids;
    for (const auto& [index, count] : uses) {
      if (index > 0 && count >= 2) {
        ids.push_back(static_cast<std::uint32_t>(index));
      }
    }
    return ids;
  });
}

double Solid::edgeLength(std::uint32_t edgeId) const {
  return guarded("edgeLength", [&] {
    TopTools_IndexedMapOfShape edges;
    TopExp::MapShapes(impl_->shape, TopAbs_EDGE, edges);
    if (edgeId < 1 || edgeId > static_cast<std::uint32_t>(edges.Extent())) {
      throw std::invalid_argument("unknown edge " + std::to_string(edgeId));
    }
    return lengthOf(BRepAdaptor_Curve(TopoDS::Edge(edges(static_cast<int>(edgeId)))));
  });
}

namespace {

// A closed face of a sphere that runs into a pole and whose seam its boundary cuts.
bool cutSeamPoleFace(const TopoDS_Face& face) {
  if (BRepAdaptor_Surface(face, false).GetType() != GeomAbs_Sphere) {
    return false;
  }
  bool pole = false;
  TopTools_IndexedMapOfShape seams;
  for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
    const TopoDS_Edge& one = TopoDS::Edge(edge.Current());
    pole = pole || BRep_Tool::Degenerated(one);
    if (BRep_Tool::IsClosed(one, face)) {
      seams.Add(one);
    }
  }
  return pole && seams.Extent() > 1;
}

class CutSeamPoleFaceDivide : public ShapeUpgrade_ClosedFaceDivide {
 public:
  bool Perform(const double area = 0.) override {
    if (cutSeamPoleFace(myFace)) {
      return ShapeUpgrade_ClosedFaceDivide::Perform(area);
    }
    myResult = myFace;
    myStatus = ShapeExtend::EncodeStatus(ShapeExtend_OK);
    return Standard_False;
  }
};

}  // namespace

// A STEP file has no edge for the pole of a sphere: the loop of a ball face whose seam a flat cuts
// is written as the circle with the pieces of seam left on either side, and the reader of the
// library rebuilds the cap the flat took off instead of the rest of the ball. Such a face is
// written in two halves, whose loops leave no doubt. Why not every closed face: two halves of a
// ball cannot grow back to close the body when a face they border is deleted, which moving it
// by a cut needs, and every other closed face reads back as it was written.
TopoDS_Shape detail::stepWritable(const TopoDS_Shape& shape, std::vector<std::vector<TopoDS_Shape>>* images) {
  const auto unchanged = [&] {
    if (images != nullptr) {
      TopTools_IndexedMapOfShape given;
      TopExp::MapShapes(shape, TopAbs_FACE, given);
      images->assign(static_cast<std::size_t>(given.Extent()), {});
      for (int k = 1; k <= given.Extent(); ++k) {
        (*images)[static_cast<std::size_t>(k - 1)] = {given(k)};
      }
    }
    return shape;
  };
  bool any = false;
  for (TopExp_Explorer face(shape, TopAbs_FACE); face.More() && !any; face.Next()) {
    any = cutSeamPoleFace(TopoDS::Face(face.Current()));
  }
  if (!any) {
    return unchanged();
  }
  // Healing updates the tolerances of edges in place, which the body exported must not see.
  BRepBuilderAPI_Copy copier(shape, true, false);
  const TopoDS_Shape copy = copier.Shape();
  TopTools_IndexedMapOfShape before;
  TopExp::MapShapes(copy, TopAbs_FACE, before);
  ShapeUpgrade_ShapeDivideClosed divide(copy);
  Handle(CutSeamPoleFaceDivide) tool = new CutSeamPoleFaceDivide;
  tool->SetNbSplitPoints(1);
  divide.SetSplitFaceTool(tool);
  if (!divide.Perform()) {
    return unchanged();
  }
  const TopoDS_Shape result = divide.Result();
  TopTools_IndexedMapOfShape after;
  TopExp::MapShapes(result, TopAbs_FACE, after);
  std::vector<TopoDS_Face> changed;
  for (int k = 1; k <= after.Extent(); ++k) {
    if (!before.Contains(after(k))) {
      changed.push_back(TopoDS::Face(after(k)));
    }
  }
  // Only the edges of the halves are healed, whose curves may not agree with the surface yet.
  for (const TopoDS_Face& face : changed) {
    if (BRepAdaptor_Surface(face, false).GetType() == GeomAbs_Sphere) {
      for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
        ShapeFix_Edge().FixSameParameter(TopoDS::Edge(edge.Current()));
      }
    }
  }
  const auto areaOf = [](const TopoDS_Shape& face) {
    GProp_GProps props;
    surfaceProperties(face, props);
    return props.Mass();
  };
  // A face beside a halved one gains a vertex where the halves meet its boundary: it is still
  // the same face when it lies on the same surface with the same area.
  const auto sameFace = [&](const TopoDS_Face& face) {
    TopLoc_Location where;
    const Handle(Geom_Surface)& surface = BRep_Tool::Surface(face, where);
    const double area = areaOf(face);
    return std::any_of(changed.begin(), changed.end(), [&](const TopoDS_Face& other) {
      TopLoc_Location there;
      return BRep_Tool::Surface(other, there) == surface && there.IsEqual(where) && other.Orientation() == face.Orientation() &&
             std::abs(areaOf(other) - area) <= 1e-9 * std::max(area, 1.0);
    });
  };
  int halved = 0;
  bool kept = true;
  for (int k = 1; k <= before.Extent() && kept; ++k) {
    const TopoDS_Face& face = TopoDS::Face(before(k));
    if (cutSeamPoleFace(face)) {
      ++halved;
    } else {
      kept = after.Contains(face) || sameFace(face);
    }
  }
  // The volume integrated over a ball face whole and in halves differs by a few billionths.
  const double volume = volumeOf(shape);
  if (!kept || after.Extent() != before.Extent() + halved || !BRepCheck_Analyzer(result).IsValid() ||
      solidsOf(result).size() != solidsOf(shape).size() || std::abs(volumeOf(result) - volume) > 1e-7 * std::max(std::abs(volume), 1.0)) {
    return unchanged();
  }
  if (images != nullptr) {
    // A face is followed through the replacements the division recorded; a neighbour rebuilt with a new
    // vertex may not be recorded there, and is then the changed face on its surface with its area.
    const Handle(ShapeBuild_ReShape) context = divide.GetContext();
    std::function<void(const TopoDS_Shape&, int, std::vector<TopoDS_Shape>&)> follow = [&](const TopoDS_Shape& face, int depth,
                                                                                            std::vector<TopoDS_Shape>& found) {
      if (after.Contains(face)) {
        found.push_back(after.FindKey(after.FindIndex(face)));
        return;
      }
      const TopoDS_Shape next = context.IsNull() || depth > 8 ? TopoDS_Shape() : context->Value(face);
      if (next.IsNull() || next.IsSame(face)) {
        return;
      }
      for (TopExp_Explorer part(next, TopAbs_FACE); part.More(); part.Next()) {
        follow(part.Current(), depth + 1, found);
      }
    };
    TopTools_IndexedMapOfShape given;
    TopExp::MapShapes(shape, TopAbs_FACE, given);
    images->assign(static_cast<std::size_t>(given.Extent()), {});
    for (int k = 1; k <= given.Extent(); ++k) {
      const TopoDS_Shape copied = copier.ModifiedShape(given(k));
      std::vector<TopoDS_Shape>& found = (*images)[static_cast<std::size_t>(k - 1)];
      follow(copied, 0, found);
      if (found.empty() && !cutSeamPoleFace(TopoDS::Face(copied))) {
        TopLoc_Location where;
        const Handle(Geom_Surface)& surface = BRep_Tool::Surface(TopoDS::Face(copied), where);
        const double area = areaOf(copied);
        for (const TopoDS_Face& other : changed) {
          TopLoc_Location there;
          if (BRep_Tool::Surface(other, there) == surface && there.IsEqual(where) && std::abs(areaOf(other) - area) <= 1e-9 * std::max(area, 1.0)) {
            found.push_back(other);
            break;
          }
        }
      }
    }
  }
  return result;
}

void Solid::writeStep(const std::filesystem::path& file, const std::string& units, const std::string& product) const {
  guarded("writeStep", [&] {
    detail::StepWriteUnit unit(units);
    STEPControl_Writer writer;
    unit.set();
    if (writer.Transfer(stepWritable(impl_->shape), STEPControl_AsIs) != IFSelect_RetDone) {
      throw std::runtime_error("the shape could not be translated to STEP");
    }
    detail::nameStepProducts(writer.Model(), product);
    if (writer.Write(file.string().c_str()) != IFSelect_RetDone) {
      throw std::runtime_error("could not write " + file.string());
    }
  });
}

std::string Solid::toStep(const std::string& units, const std::string& product) const {
  // The STEP writer only writes to a named file.
  static std::atomic<unsigned> counter{0};
  const auto file = std::filesystem::temp_directory_path() /
                    ("kernel-" + std::to_string(::getpid()) + "-" + std::to_string(counter++) + ".step");
  writeStep(file, units, product);
  std::ostringstream content;
  content << std::ifstream(file, std::ios::binary).rdbuf();
  std::filesystem::remove(file);
  return content.str();
}

Solid Solid::readStep(const std::filesystem::path& file) {
  return guarded("readStep", [&] {
    STEPControl_Reader reader;
    if (reader.ReadFile(file.string().c_str()) != IFSelect_RetDone) {
      throw std::runtime_error("could not read " + file.string());
    }
    reader.TransferRoots();
    auto impl = std::make_unique<Impl>();
    impl->shape = reader.OneShape();
    if (impl->shape.IsNull()) {
      throw std::runtime_error(file.string() + " contains no shape");
    }
    // An imported solid has no history: its faces are only numbered.
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(impl->shape, TopAbs_FACE, faces);
    for (int id = 1; id <= faces.Extent(); ++id) {
      impl->faceNames.push_back("imported;" + std::to_string(id));
    }
    return Solid(std::move(impl));
  });
}

double Solid::volume() const {
  return guarded("volume", [&] { return volumeOf(impl_->shape); });
}

std::array<double, 3> Solid::centreOfMass() const {
  return guarded("centreOfMass", [&] {
    GProp_GProps props;
    if (sheet()) {
      surfaceProperties(impl_->shape, props);
    } else {
      volumeProperties(impl_->shape, props, Integrated::Centre);
    }
    return toArray(props.CentreOfMass().XYZ());
  });
}

Solid Solid::copy() const { return Solid(std::make_unique<Impl>(*impl_)); }

Solid Solid::none() { return Solid(std::make_unique<Impl>()); }

// Why the geometry is not copied: OCCT algorithms replace curves and surfaces rather than change them,
// while tolerances and triangulations live on the topology. The copy keeps the order of the faces,
// which `faceNames` follows.
Solid Solid::detached() const {
  return guarded("detached", [&] {
    auto impl = std::make_unique<Impl>(*impl_);
    impl->shape = BRepBuilderAPI_Copy(impl_->shape, Standard_False, Standard_True).Shape();
    // Shared, the names worked out for one shape would be worked out again for the other at each call.
    impl->names = std::make_shared<std::optional<Impl::NamesMemo>>();
    // The same surfaces in the same place: the measures of the shape hold for its copy, kept apart so that
    // neither works them out again for the other.
    const SharedMeasures& known = *impl_->stats;
    impl->stats = std::make_shared<SharedMeasures>();
    if (known.stats && reusableFor(*known.stats, impl_->shape)) {
      StatsMemo copied = *known.stats;
      copied.shape = impl->shape;
      impl->stats->stats = std::move(copied);
    }
    if (known.mass && known.mass->shape.IsEqual(impl_->shape)) {
      impl->stats->mass = SharedMeasures::MassMemo{impl->shape, known.mass->properties};
    }
    return Solid(std::move(impl));
  });
}

double Solid::maxTolerance() const {
  return guarded("maxTolerance", [&] {
    double most = 0.0;
    for (TopExp_Explorer face(impl_->shape, TopAbs_FACE); face.More(); face.Next()) {
      most = std::max(most, BRep_Tool::Tolerance(TopoDS::Face(face.Current())));
    }
    for (TopExp_Explorer edge(impl_->shape, TopAbs_EDGE); edge.More(); edge.Next()) {
      most = std::max(most, BRep_Tool::Tolerance(TopoDS::Edge(edge.Current())));
    }
    for (TopExp_Explorer vertex(impl_->shape, TopAbs_VERTEX); vertex.More(); vertex.Next()) {
      most = std::max(most, BRep_Tool::Tolerance(TopoDS::Vertex(vertex.Current())));
    }
    return most;
  });
}

std::vector<Solid> Solid::lumps() const {
  return guarded("lumps", [&] {
    std::vector<Solid> pieces;
    auto solids = solidsOf(impl_->shape);
    if (solids.empty()) {
      // The pieces of a sheet are its shells.
      for (TopExp_Explorer shell(impl_->shape, TopAbs_SHELL); shell.More(); shell.Next()) {
        solids.push_back(shell.Current());
      }
    }
    if (solids.size() < 2) {
      pieces.push_back(copy());
      return pieces;
    }
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, faces);
    for (const TopoDS_Shape& solid : solids) {
      auto impl = std::make_unique<Impl>();
      impl->shape = solid;
      TopTools_IndexedMapOfShape own;
      TopExp::MapShapes(solid, TopAbs_FACE, own);
      for (int id = 1; id <= own.Extent(); ++id) {
        impl->faceNames.push_back(impl_->faceNames[static_cast<std::size_t>(faces.FindIndex(own(id))) - 1]);
      }
      pieces.push_back(Solid(std::move(impl)));
    }
    return pieces;
  });
}

Solid::CurvePoint Solid::edgePointAt(std::uint32_t edgeId, double arcLength) const {
  return guarded("edgePointAt", [&] {
    const BRepAdaptor_Curve curve(edgeById(impl_->shape, edgeId));
    const double length = lengthOf(curve);
    if (arcLength < -1e-9 || arcLength > length + 1e-9) {
      throw std::runtime_error("the curve is " + std::to_string(length) + " long: there is no point of it at " +
                               std::to_string(arcLength));
    }
    const GCPnts_AbscissaPoint at(lengthTolerance, curve, std::clamp(arcLength, 0.0, length), curve.FirstParameter());
    if (!at.IsDone()) {
      throw std::runtime_error("the point could not be found on the curve");
    }
    gp_Pnt point;
    gp_Vec tangent;
    curve.D1(at.Parameter(), point, tangent);
    if (tangent.Magnitude() < 1e-12) {
      throw std::runtime_error("the curve has no tangent at that point");
    }
    return CurvePoint{toArray(point.XYZ()), toArray(tangent.Normalized().XYZ())};
  });
}

Solid Solid::cone(const std::array<double, 3>& base, const std::array<double, 3>& axis, double baseRadius, double topRadius,
                  double height, const std::string& namePrefix) {
  if (!(height > 0.0) || baseRadius < 0.0 || topRadius < 0.0 || !(baseRadius + topRadius > 0.0)) {
    throw std::invalid_argument("a cone needs a positive height and a radius at one end at least");
  }
  if (std::abs(baseRadius - topRadius) < 1e-9) {
    return cylinder(base, axis, baseRadius, height, namePrefix);
  }
  return guarded("cone", [&] {
    BRepPrimAPI_MakeCone maker(gp_Ax2(toPnt(base), toDir(axis)), baseRadius, topRadius, height);
    auto impl = std::make_unique<Impl>();
    impl->shape = maker.Shape();
    FaceNaming naming;
    naming.bind({maker.Cone().LateralFace()}, namePrefix + ":wall");
    if (baseRadius > 1e-9) {
      naming.bind({maker.Cone().BottomFace()}, namePrefix + ":start");
    }
    if (topRadius > 1e-9) {
      naming.bind({maker.Cone().TopFace()}, namePrefix + ":end");
    }
    impl->faceNames = naming.inOrder(impl->shape, namePrefix + ":");
    return Solid(std::move(impl));
  });
}

Solid Solid::sphere(const std::array<double, 3>& centre, double radius, const std::string& namePrefix) {
  if (!(radius > 0.0)) {
    throw std::invalid_argument("a sphere needs a positive diameter");
  }
  return guarded("sphere", [&] {
    BRepPrimAPI_MakeSphere maker(toPnt(centre), radius);
    auto impl = std::make_unique<Impl>();
    impl->shape = maker.Shape();
    FaceNaming naming;
    bindRemaining(impl->shape, namePrefix + ":surface", naming);
    impl->faceNames = naming.inOrder(impl->shape, namePrefix + ":");
    return Solid(std::move(impl));
  });
}

Solid Solid::intersected(const Solid& tool, bool mergePieces) const {
  if (sheet() || tool.sheet()) {
    throw std::runtime_error("a sheet body cannot be united, subtracted or intersected: sew sheets together, or thicken a sheet into a solid");
  }
  return guarded("intersect", [&] {
    FaceNaming naming;
    BRepAlgoAPI_Common maker(impl_->shape, tool.impl_->shape);
    maker.Build();
    if (!maker.IsDone()) {
      throw std::runtime_error("the bodies could not be intersected");
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = maker.Shape();
    const double before = volumeOf(impl_->shape);
    const double after = volumeOf(impl->shape);
    if (!TopExp_Explorer(impl->shape, TopAbs_SOLID).More() || after <= negligibleVolume(before)) {
      throw std::runtime_error("the bodies have nothing in common: nothing would remain");
    }
    if (before - after <= negligibleVolume(before)) {
      throw std::runtime_error("the body lies entirely inside the tool: nothing would be removed");
    }
    if (!BRepCheck_Analyzer(impl->shape).IsValid()) {
      throw std::runtime_error("intersecting the bodies produced an invalid solid");
    }
    inheritNames(maker, impl_->shape, impl_->faceNames, naming);
    inheritNames(maker, tool.impl_->shape, tool.impl_->faceNames, naming);
    if (!mergePieces) {
      impl->faceNames = naming.inOrder(impl->shape, "boolean:");
      return Solid(std::move(impl));
    }
    auto merged = mergedBoolean(Combined{impl->shape, {}}, naming, {impl_->shape, tool.impl_->shape}, maker, false);
    impl->shape = std::move(merged.shape);
    impl->faceNames = std::move(merged.names);
    return Solid(std::move(impl));
  });
}

double Solid::distanceTo(const Solid& other) const {
  return guarded("distanceTo", [&] {
    BRepExtrema_DistShapeShape distance(impl_->shape, other.impl_->shape);
    if (!distance.IsDone()) {
      throw std::runtime_error("the distance between the bodies could not be measured");
    }
    return distance.Value();
  });
}

std::vector<std::string> Solid::vertexNames() const {
  return guarded("vertexNames", [&] {
    const auto* memo = facetNames(*impl_, [&] { return facetNaming(); });
    return memo != nullptr ? memo->vertices : detail::vertexNames(impl_->shape, impl_->faceNames);
  });
}

std::optional<std::uint32_t> Solid::vertexByName(std::string_view name) const {
  const auto names = vertexNames();
  const auto found = std::find(names.begin(), names.end(), name);
  if (found == names.end()) {
    return std::nullopt;
  }
  return static_cast<std::uint32_t>(found - names.begin()) + 1;
}

std::array<double, 3> Solid::vertexPoint(std::uint32_t vertexId) const {
  return guarded("vertexPoint", [&] { return toArray(BRep_Tool::Pnt(vertexById(impl_->shape, vertexId)).XYZ()); });
}

Solid::FaceSpans Solid::faceSpans(std::uint32_t faceId) const {
  return guarded("faceSpans", [&] {
    const BRepAdaptor_Surface surface(faceById(impl_->shape, faceId));
    FaceSpans spans;
    if (surface.GetType() != GeomAbs_BSplineSurface) {
      return spans;
    }
    const Handle(Geom_BSplineSurface) spline = surface.BSpline();
    spans.uDegree = spline->UDegree();
    spans.vDegree = spline->VDegree();
    for (int i = 1; i <= spline->NbUKnots(); ++i) {
      spans.uKnots.push_back(spline->UKnot(i));
    }
    for (int i = 1; i <= spline->NbVKnots(); ++i) {
      spans.vKnots.push_back(spline->VKnot(i));
    }
    return spans;
  });
}

FaceGeometry Solid::faceGeometry(std::uint32_t faceId, bool withArea) const {
  return guarded("faceGeometry", [&] {
    const TopoDS_Face face = faceById(impl_->shape, faceId);
    const BRepAdaptor_Surface surface(face);
    FaceGeometry geometry;
    switch (surface.GetType()) {
      case GeomAbs_Plane: {
        geometry.kind = FaceGeometry::Kind::Plane;
        const gp_Dir normal = outwardPlaneNormal(face, surface.Plane());
        geometry.point = toArray(surface.Plane().Location().XYZ());
        geometry.direction = toArray(normal.XYZ());
        break;
      }
      case GeomAbs_Cylinder:
        geometry.kind = FaceGeometry::Kind::Cylinder;
        geometry.point = toArray(surface.Cylinder().Location().XYZ());
        geometry.direction = toArray(surface.Cylinder().Axis().Direction().XYZ());
        geometry.radius = surface.Cylinder().Radius();
        break;
      case GeomAbs_Cone:
        geometry.kind = FaceGeometry::Kind::Cone;
        geometry.point = toArray(surface.Cone().Location().XYZ());
        geometry.direction = toArray(surface.Cone().Axis().Direction().XYZ());
        geometry.radius = surface.Cone().RefRadius();
        geometry.angle = surface.Cone().SemiAngle();
        break;
      case GeomAbs_Sphere:
        geometry.kind = FaceGeometry::Kind::Sphere;
        geometry.point = toArray(surface.Sphere().Location().XYZ());
        geometry.radius = surface.Sphere().Radius();
        break;
      case GeomAbs_Torus:
        geometry.kind = FaceGeometry::Kind::Torus;
        geometry.point = toArray(surface.Torus().Location().XYZ());
        geometry.direction = toArray(surface.Torus().Axis().Direction().XYZ());
        geometry.radius = surface.Torus().MinorRadius();
        break;
      case GeomAbs_SurfaceOfRevolution:
        geometry.revolved = true;
        geometry.point = toArray(surface.AxeOfRevolution().Location().XYZ());
        geometry.direction = toArray(surface.AxeOfRevolution().Direction().XYZ());
        break;
      default:
        break;
    }
    if (geometry.kind == FaceGeometry::Kind::Cylinder || geometry.kind == FaceGeometry::Kind::Cone ||
        geometry.kind == FaceGeometry::Kind::Sphere) {
      // Read from the face itself and not from the frame of its surface, which a mirror leaves indirect.
      gp_Pnt at;
      gp_Vec du;
      gp_Vec dv;
      surface.D1((surface.FirstUParameter() + surface.LastUParameter()) / 2.0, (surface.FirstVParameter() + surface.LastVParameter()) / 2.0,
                 at, du, dv);
      gp_Vec outward = du.Crossed(dv);
      if (face.Orientation() == TopAbs_REVERSED) {
        outward.Reverse();
      }
      const gp_XYZ origin(geometry.point[0], geometry.point[1], geometry.point[2]);
      gp_Vec radial(at.XYZ() - origin);
      if (geometry.kind != FaceGeometry::Kind::Sphere) {
        const gp_Vec axis(geometry.direction[0], geometry.direction[1], geometry.direction[2]);
        radial -= axis * radial.Dot(axis);
      }
      geometry.inward = outward.Dot(radial) < 0.0;
    }
    if (withArea) {
      GProp_GProps props;
      surfaceProperties(face, props);
      geometry.area = props.Mass();
    }
    return geometry;
  });
}

EdgeGeometry Solid::edgeGeometry(std::uint32_t edgeId) const {
  return guarded("edgeGeometry", [&] {
    const BRepAdaptor_Curve curve(edgeById(impl_->shape, edgeId));
    EdgeGeometry geometry;
    geometry.start = toArray(curve.Value(curve.FirstParameter()).XYZ());
    geometry.end = toArray(curve.Value(curve.LastParameter()).XYZ());
    geometry.length = lengthOf(curve);
    if (curve.GetType() == GeomAbs_Line) {
      geometry.kind = EdgeGeometry::Kind::Line;
      geometry.point = geometry.start;
      geometry.direction = toArray(curve.Line().Direction().XYZ());
    } else if (curve.GetType() == GeomAbs_Circle) {
      geometry.kind = EdgeGeometry::Kind::Circle;
      geometry.point = toArray(curve.Circle().Location().XYZ());
      geometry.direction = toArray(curve.Circle().Axis().Direction().XYZ());
      geometry.radius = curve.Circle().Radius();
    }
    return geometry;
  });
}

Solid::NearestFace Solid::nearestFace(const std::array<double, 3>& point) const {
  return guarded("nearestFace", [&] {
    const gp_Pnt from = toPnt(point);
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, faces);
    NearestFace nearest;
    std::array<double, 2> at{};
    double best = std::numeric_limits<double>::max();
    const TopoDS_Vertex probe = BRepBuilderAPI_MakeVertex(from).Vertex();
    for (int id = 1; id <= faces.Extent(); ++id) {
      BRepExtrema_DistShapeShape distance(probe, faces(id));
      // Of faces at the same distance, as around an edge, the first in the
      // order of their names is taken: the choice must not follow the topology.
      const bool closer = distance.IsDone() && distance.NbSolution() > 0 &&
                          (distance.Value() < best - 1e-9 ||
                           (distance.Value() < best + 1e-9 && nearest.face != 0 &&
                            impl_->faceNames[static_cast<std::size_t>(id) - 1] < impl_->faceNames[nearest.face - 1]));
      if (!closer) {
        continue;
      }
      best = std::min(best, distance.Value());
      nearest.face = static_cast<std::uint32_t>(id);
      nearest.point = toArray(distance.PointOnShape2(1).XYZ());
      // Where the nearest point is in the parameters of the face: read from
      // the solution itself, inside the face, on an edge or at a vertex of it.
      const TopoDS_Face face = TopoDS::Face(faces(id));
      double u = 0.0;
      double v = 0.0;
      if (distance.SupportTypeShape2(1) == BRepExtrema_IsInFace) {
        distance.ParOnFaceS2(1, u, v);
      } else if (distance.SupportTypeShape2(1) == BRepExtrema_IsOnEdge) {
        double along = 0.0;
        distance.ParOnEdgeS2(1, along);
        double first = 0.0;
        double last = 0.0;
        const auto curve = BRep_Tool::CurveOnSurface(TopoDS::Edge(distance.SupportOnShape2(1)), face, first, last);
        if (!curve.IsNull()) {
          curve->Value(along).Coord(u, v);
        }
      } else {
        BRep_Tool::Parameters(TopoDS::Vertex(distance.SupportOnShape2(1)), face).Coord(u, v);
      }
      at = {u, v};
    }
    if (nearest.face == 0) {
      throw std::runtime_error("the body has no face to measure to");
    }
    const TopoDS_Face face = TopoDS::Face(faces(static_cast<int>(nearest.face)));
    const auto surface = BRep_Tool::Surface(face);
    GeomLProp_SLProps props(surface, at[0], at[1], 1, 1e-9);
    if (!props.IsNormalDefined()) {
      throw std::runtime_error("the face under the point has no normal there");
    }
    const gp_Dir normal = face.Orientation() == TopAbs_REVERSED ? props.Normal().Reversed() : props.Normal();
    nearest.normal = toArray(normal.XYZ());
    return nearest;
  });
}

Solid::NearestFace Solid::nearestOnFace(std::uint32_t faceId, const std::array<double, 3>& point) const {
  return guarded("nearestOnFace", [&] {
    const TopoDS_Face face = faceById(impl_->shape, faceId);
    BRepExtrema_DistShapeShape distance(BRepBuilderAPI_MakeVertex(toPnt(point)).Vertex(), face);
    if (!distance.IsDone() || distance.NbSolution() < 1) {
      throw std::runtime_error("the nearest point of the face could not be found");
    }
    NearestFace nearest;
    nearest.face = faceId;
    nearest.point = toArray(distance.PointOnShape2(1).XYZ());
    // Where the nearest point is in the parameters of the face, read from the
    // solution itself: inside the face, on an edge or at a vertex of it.
    double u = 0.0;
    double v = 0.0;
    if (distance.SupportTypeShape2(1) == BRepExtrema_IsInFace) {
      distance.ParOnFaceS2(1, u, v);
    } else if (distance.SupportTypeShape2(1) == BRepExtrema_IsOnEdge) {
      double along = 0.0;
      distance.ParOnEdgeS2(1, along);
      double first = 0.0;
      double last = 0.0;
      const auto curve = BRep_Tool::CurveOnSurface(TopoDS::Edge(distance.SupportOnShape2(1)), face, first, last);
      if (!curve.IsNull()) {
        curve->Value(along).Coord(u, v);
      }
    } else {
      BRep_Tool::Parameters(TopoDS::Vertex(distance.SupportOnShape2(1)), face).Coord(u, v);
    }
    GeomLProp_SLProps props(BRep_Tool::Surface(face), u, v, 1, 1e-9);
    if (!props.IsNormalDefined()) {
      throw std::runtime_error("the face has no normal at the point nearest to the one given");
    }
    nearest.normal = toArray((face.Orientation() == TopAbs_REVERSED ? props.Normal().Reversed() : props.Normal()).XYZ());
    return nearest;
  });
}

Solid::NearestFace Solid::facePointAt(std::uint32_t faceId, double u, double v) const {
  if (u < -1e-9 || u > 1.0 + 1e-9 || v < -1e-9 || v > 1.0 + 1e-9) {
    throw std::invalid_argument("a place on a face lies between 0 and 100 percent of each of its two parameters");
  }
  return guarded("facePointAt", [&] {
    const TopoDS_Face face = faceById(impl_->shape, faceId);
    double uLow = 0.0;
    double uHigh = 0.0;
    double vLow = 0.0;
    double vHigh = 0.0;
    BRepTools::UVBounds(face, uLow, uHigh, vLow, vHigh);
    const auto surface = BRep_Tool::Surface(face);
    GeomLProp_SLProps props(surface, uLow + (uHigh - uLow) * std::clamp(u, 0.0, 1.0), vLow + (vHigh - vLow) * std::clamp(v, 0.0, 1.0), 1,
                            1e-9);
    NearestFace place;
    place.face = faceId;
    place.point = toArray(props.Value().XYZ());
    if (props.IsNormalDefined()) {
      place.normal = toArray((face.Orientation() == TopAbs_REVERSED ? props.Normal().Reversed() : props.Normal()).XYZ());
    }
    return place;
  });
}

std::array<std::array<double, 3>, 2> Solid::bounds(EntityKind kind, std::uint32_t id) const {
  return guarded("bounds", [&] {
    const TopAbs_ShapeEnum type = kind == EntityKind::Face ? TopAbs_FACE : kind == EntityKind::Edge ? TopAbs_EDGE : TopAbs_VERTEX;
    Bnd_Box box;
    BRepBndLib::AddOptimal(subshapeById(impl_->shape, type, id, "entity"), box, false, false);
    return std::array{toArray(box.CornerMin().XYZ()), toArray(box.CornerMax().XYZ())};
  });
}

MassProperties Solid::massProperties() const {
  if (impl_->facets != nullptr && impl_->facets->of.IsSame(impl_->shape)) {
    return facetMassProperties(impl_->facets->mesh, impl_->facets->measures.closed);
  }
  std::optional<SharedMeasures::MassMemo>& memo = impl_->stats->mass;
  if (memo && memo->shape.IsEqual(impl_->shape)) {
    return memo->properties;
  }
  const MassProperties worked = guarded("massProperties", [&] {
    const timing::Stage stage("massProperties");
    MassProperties result;
    GProp_GProps volume;
    GProp_GProps surface;
    surfaceProperties(impl_->shape, surface);
    result.area = surface.Mass();
    // A sheet has the centroid and the moments of its area, and no volume.
    if (sheet()) {
      volume = surface;
    } else {
      volumeProperties(impl_->shape, volume);
      result.volume = volume.Mass();
    }
    result.centroid = toArray(volume.CentreOfMass().XYZ());
    const GProp_PrincipalProps principal = volume.PrincipalProperties();
    principal.Moments(result.principalMoments[0], result.principalMoments[1], result.principalMoments[2]);
    const gp_Mat inertia = volume.MatrixOfInertia();
    for (int row = 0; row < 3; ++row) {
      for (int column = 0; column < 3; ++column) {
        result.inertia[static_cast<std::size_t>(row)][static_cast<std::size_t>(column)] = inertia.Value(row + 1, column + 1);
      }
    }
    // The axes in the order of their moments, increasing.
    std::array<std::pair<double, gp_Vec>, 3> axes = {std::pair(result.principalMoments[0], principal.FirstAxisOfInertia()),
                                                     std::pair(result.principalMoments[1], principal.SecondAxisOfInertia()),
                                                     std::pair(result.principalMoments[2], principal.ThirdAxisOfInertia())};
    std::stable_sort(axes.begin(), axes.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
    for (std::size_t k = 0; k < 3; ++k) {
      result.principalMoments[k] = axes[k].first;
      result.principalAxes[k] = {axes[k].second.X(), axes[k].second.Y(), axes[k].second.Z()};
    }
    return result;
  });
  memo = SharedMeasures::MassMemo{impl_->shape, worked};
  return worked;
}

std::string geometryLibraryVersion() { return "Open CASCADE " OCC_VERSION_COMPLETE; }

void (*detail::faultInjection)(const char* what) = nullptr;

namespace {
std::atomic<std::uint64_t> refusedFaults{0};
}  // namespace

std::uint64_t geometryFaults() { return refusedFaults.load(); }

void detail::refuseFault(const char* what, const Standard_Failure& failure) {
  ++refusedFaults;
  ++threadFaults;
  if (const char* stack = failure.GetStackString(); stack != nullptr && *stack != '\0') {
    std::string line(stack);
    std::replace(line.begin(), line.end(), '\n', ' ');
    std::fprintf(stderr, "[stack] %s\n", line.c_str());
  }
  throw GeometryFault(std::string("the geometry kernel failed on this operation (") + what + ": " + failure.GetMessageString() +
                      "); it was refused and nothing was changed");
}

#ifndef _WIN32
namespace {

constexpr std::array faultSignals = {SIGSEGV, SIGBUS, SIGILL, SIGFPE};
std::array<struct sigaction, faultSignals.size()> libraryHandlers{};
std::array<struct sigaction, faultSignals.size()> formerHandlers{};

void hand(const struct sigaction& to, int signal, siginfo_t* info, void* context) {
  if ((to.sa_flags & SA_SIGINFO) != 0) {
    to.sa_sigaction(signal, info, context);
    return;
  }
  if (to.sa_handler != SIG_DFL && to.sa_handler != SIG_IGN) {
    to.sa_handler(signal);
    return;
  }
  // The default action: a fault of the hardware recurs on return and ends the
  // process with a core; a signal sent stays pending until the return.
  struct sigaction fallback {};
  fallback.sa_handler = SIG_DFL;
  ::sigaction(signal, &fallback, nullptr);
  if (info == nullptr || info->si_code <= 0) {
    ::raise(signal);
  }
}

// The library's handler ends the process by `exit` when no guard is open, from
// inside the handler: a deadlock if the fault held the allocator's lock, and an
// exit the interface does not see as a crash. Outside every guard the fault goes
// to whatever handled it before, the address sanitizer's report included.
void onFault(int signal, siginfo_t* info, void* context) {
  for (std::size_t k = 0; k < faultSignals.size(); ++k) {
    if (faultSignals[k] == signal) {
      hand(detail::guardDepth > 0 ? libraryHandlers[k] : formerHandlers[k], signal, info, context);
      return;
    }
  }
}

bool ours(const struct sigaction& action) { return (action.sa_flags & SA_SIGINFO) != 0 && action.sa_sigaction == onFault; }

}  // namespace
#endif

void catchGeometryFaults() {
#ifdef _WIN32
  OSD::SetSignal(false);
#else
  // The library also takes hangup, interrupt, quit and bad system call, and
  // swallows an interrupt: those keep the handling they had.
  constexpr std::array kept = {SIGHUP, SIGINT, SIGQUIT, SIGSYS};
  std::array<struct sigaction, kept.size()> before{};
  for (std::size_t k = 0; k < kept.size(); ++k) {
    ::sigaction(kept[k], nullptr, &before[k]);
  }
  for (std::size_t k = 0; k < faultSignals.size(); ++k) {
    struct sigaction now {};
    ::sigaction(faultSignals[k], nullptr, &now);
    if (!ours(now)) {
      formerHandlers[k] = now;
    }
  }
  // Floating point traps stay off: the library computes through infinities.
  OSD::SetSignal(false);
  // A campaign that traces a fault reads where in the library it happened in the message of the failure.
  if (const char* frames = std::getenv("MONGE3D_FAULT_STACK")) {
    OSD::SetSignalStackTraceLength(std::atoi(frames));
  }
  for (std::size_t k = 0; k < kept.size(); ++k) {
    ::sigaction(kept[k], &before[k], nullptr);
  }
  for (std::size_t k = 0; k < faultSignals.size(); ++k) {
    ::sigaction(faultSignals[k], nullptr, &libraryHandlers[k]);
    if (ours(libraryHandlers[k])) {
      libraryHandlers[k] = formerHandlers[k];
    }
    struct sigaction wrapper = libraryHandlers[k];
    wrapper.sa_flags = static_cast<int>((static_cast<unsigned>(wrapper.sa_flags) & ~static_cast<unsigned>(SA_RESETHAND)) | SA_SIGINFO);
    wrapper.sa_sigaction = onFault;
    ::sigaction(faultSignals[k], &wrapper, nullptr);
  }
#endif
}

}  // namespace kernel
