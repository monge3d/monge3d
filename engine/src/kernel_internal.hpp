// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// Shared by the translation units that implement kernel/solid.hpp on Open CASCADE.
// Nothing here is visible to callers of the kernel.

#include "kernel/curve.hpp"
#include "kernel/drawing.hpp"
#include "kernel/solid.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstring>
#include <fstream>
#include <functional>
#include <iterator>
#include <limits>
#include <map>
#include <memory>
#include <numbers>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <set>
#include <iomanip>
#include <sstream>
#include <stdexcept>
#include <unordered_map>
#include <utility>
#include <vector>

#include <unistd.h>

#include <BRepAdaptor_Curve.hxx>
#include <Standard_ErrorHandler.hxx>
#include <TDF_Label.hxx>
#include <TDocStd_Document.hxx>
#include <gp_Trsf.hxx>
#include <BRepAdaptor_Curve2d.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <Geom_BSplineSurface.hxx>
#include <BRepAlgoAPI_Common.hxx>
#include <BRepAlgoAPI_Cut.hxx>
#include <BRepAlgoAPI_Fuse.hxx>
#include <BRepBndLib.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepClass_FaceClassifier.hxx>
#include <BRepExtrema_DistShapeShape.hxx>
#include <BRepFilletAPI_MakeChamfer.hxx>
#include <BRepFilletAPI_MakeFillet.hxx>
#include <BRepGProp.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepPrimAPI_MakeCone.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRepPrimAPI_MakeSphere.hxx>
#include <Geom2d_Curve.hxx>
#include <GProp_PrincipalProps.hxx>
#include <gp_Cone.hxx>
#include <gp_Cylinder.hxx>
#include <gp_Lin.hxx>
#include <gp_Sphere.hxx>
#include <gp_Torus.hxx>
#include <BRepPrimAPI_MakePrism.hxx>
#include <BRepTools_History.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <GCPnts_AbscissaPoint.hxx>
#include <GProp_GProps.hxx>
#include <GeomLProp_SLProps.hxx>
#include <Geom_Circle.hxx>
#include <Geom_Ellipse.hxx>
#include <Geom_Surface.hxx>
#include <IFSelect_ReturnStatus.hxx>
#include <Poly_PolygonOnTriangulation.hxx>
#include <Poly_Triangulation.hxx>
#include <STEPControl_Reader.hxx>
#include <ShapeFix_Face.hxx>
#include <ShapeUpgrade_UnifySameDomain.hxx>
#include <STEPControl_Writer.hxx>
#include <StepData_StepModel.hxx>
#include <OSD_Signal.hxx>
#include <OSD_Exception.hxx>
#include <Standard_ErrorHandler.hxx>
#include <Standard_Failure.hxx>
#include <Standard_Version.hxx>
#include <TopAbs_ShapeEnum.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopLoc_Location.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <NCollection_DataMap.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopTools_ListOfShape.hxx>
#include <TopTools_MapOfShape.hxx>
#include <TopTools_ShapeMapHasher.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Compound.hxx>
#include <TopoDS_Face.hxx>
#include <TopoDS_Shape.hxx>
#include <TopoDS_Shell.hxx>
#include <TopoDS_Solid.hxx>
#include <gp_Ax2.hxx>
#include <gp_Ax3.hxx>
#include <gp_Circ.hxx>
#include <gp_Pln.hxx>
#include <gp_Pnt2d.hxx>
#include <gp_Trsf.hxx>
#include <gp_Vec.hxx>
#include <mutex>
#include <shared_mutex>

namespace kernel {

// The measures of `shape` once worked out. Valid for another shape only when `reusableFor` says so.
// Some are known before the others: the validity checked at import, the volume and area saved with
// the file; `stats` then works out only what is missing.
struct StatsMemo {
  TopoDS_Shape shape;
  ShapeStats stats;
  bool hasValidity = true;
  bool hasMass = true;
  bool complete = true;
};

bool reusableFor(const StatsMemo& memo, const TopoDS_Shape& shape);

// The measures shared by the copies of a solid. `mass` is worked out apart, and holds for `shape`
// where it lies, `IsEqual`: moved, its centre and inertia change.
struct SharedMeasures {
  std::optional<StatsMemo> stats;
  struct MassMemo {
    TopoDS_Shape shape;
    MassProperties properties;
  };
  std::optional<MassMemo> mass;
};

// Placed without scaling or mirroring.
bool rigid(const TopoDS_Shape& shape);

struct Solid::Impl {
  TopoDS_Shape shape;
  // Indexed like the faces of TopExp::MapShapes(shape, TopAbs_FACE), from 0.
  std::vector<std::string> faceNames;
  // The faces of the blends the edit that made the solid removed with the edge they rounded.
  std::vector<std::string> blendsDropped;
  // The faces other than blends that the move of faces which made the solid swallowed.
  std::vector<std::string> facesAbsorbed;
  // The faces a move of faces took with those given, as the rest of their feature.
  std::vector<std::string> facesAdded;
  // Shared by the copies of the solid, and by the solids of an import that place the same shape:
  // working out the measures of thousands of bodies at every state of the part takes minutes.
  std::shared_ptr<SharedMeasures> stats = std::make_shared<SharedMeasures>();
  // Drawn in place of a tessellation of `shape`; the same shape moved carries it moved.
  std::shared_ptr<const Mesh> display;
  // The edge and vertex names of a facet body, worked out once for the state and the saved facets: 17 s
  // for a million triangles. Kept for the shape and face names they were worked out from.
  struct NamesMemo {
    TopoDS_Shape shape;
    std::vector<std::string> faceNames;
    std::vector<std::string> edges;
    std::vector<std::string> vertices;
  };
  std::shared_ptr<std::optional<NamesMemo>> names = std::make_shared<std::optional<NamesMemo>>();
  // A facet body's triangles, outward and where it is now, and the faces around its edges and vertices:
  // measured, exported and named without reading a million faces back. For the shape `IsSame` as `of`.
  struct Facets {
    TopoDS_Shape of;
    FacetMesh mesh;
    FacetMeasures measures;
    std::shared_ptr<const FacetNaming> naming;
  };
  std::shared_ptr<const Facets> facets;
};

struct Curve::Impl {
  // Indexed by id - 1. Every edge is built forward on its curve in space, so
  // that its start is where its parameter begins, and edges that meet share
  // their vertex.
  std::vector<TopoDS_Edge> edges;
  std::vector<std::string> edgeNames;
  // For each edge, the indices of the vertices at its start and at its end.
  std::vector<std::array<std::size_t, 2>> edgeEnds;
  std::vector<TopoDS_Vertex> vertices;
  std::vector<std::string> vertexNames;
  // The plane the curve was built on, when it was built on one.
  std::optional<Frame> support;
};

// `project` on shapes rather than solids; the ids of a curve index the edges and faces of `TopExp::MapShapes`.
// An edge `skip` gives true for is left out before coincident curves are told apart.
Projection projectShapes(std::span<const TopoDS_Shape> shapes, const ViewAxes& axes, const ProjectionOptions& options,
                         const std::function<bool(std::size_t, std::uint32_t)>& skip = {});

namespace detail {

// The edges of a curve in the order they follow one another, each with
// whether it is travelled against its own direction.
struct Chain {
  std::vector<std::size_t> order;
  std::vector<bool> reversed;
  bool closed = false;
};

// Empty when the edges branch or are in several pieces.
std::optional<Chain> chainOf(const Curve::Impl& curve);
// The wire of a chain, travelled from its start.
TopoDS_Wire wireOf(const Curve::Impl& curve, const Chain& chain);
// Whether consecutive edges of a chain leave each vertex in the direction they reach it.
bool smooth(const Curve::Impl& curve, const Chain& chain);

// A length in a message: four decimals at most, trailing zeros dropped.
inline std::string lengthText(double value) {
  std::ostringstream text;
  text << std::fixed << std::setprecision(4) << value;
  std::string written = text.str();
  written.erase(written.find_last_not_of('0') + 1);
  if (written.back() == '.') {
    written.pop_back();
  }
  return written;
}

inline int countSubshapes(const TopoDS_Shape& shape, TopAbs_ShapeEnum type) {
  TopTools_IndexedMapOfShape map;
  TopExp::MapShapes(shape, type, map);
  return map.Extent();
}

inline void requireSolid(const TopoDS_Shape& shape, const char* operation) {
  if (!TopExp_Explorer(shape, TopAbs_SOLID).More()) {
    throw std::runtime_error(std::string("a sheet body cannot be ") + operation + ": it encloses no volume");
  }
}

// Open CASCADE reports errors by throwing Standard_Failure, which does not derive
// from std::exception; nothing of that type may cross the kernel boundary.
//
// A fault inside the library (access violation, bus error, illegal instruction, arithmetic trap)
// jumps back to the innermost `guarded` once `catchGeometryFaults` has installed the handlers, and
// becomes a refusal. The handler and `setjmp` below expand `OCC_CATCH_SIGNALS`, which the library's
// headers leave undefined (it is built with `OCC_CONVERT_SIGNALS`). The jump skips the destructors
// of every frame in between, which is undefined behaviour: what they held leaks, and a lock or a
// structure of the library may be left half written (decision 114).
[[noreturn]] void refuseFault(const char* what, const Standard_Failure& failure);

// Null but in the tests, which set it to raise a real fault inside a guard.
extern void (*faultInjection)(const char* what);

// How many `guarded` calls this thread is inside. The fault handler hands a
// fault to the library only when it is not zero; one outside every guard ends
// the process by the handler that was there before.
inline thread_local int guardDepth = 0;

// How many faults this thread refused: a fault of a step left running on another thread is not one
// of the edit under way here.
inline thread_local std::uint64_t threadFaults = 0;

struct GuardDepth {
  GuardDepth() noexcept {
    ++guardDepth;
    std::atomic_signal_fence(std::memory_order_seq_cst);
  }
  GuardDepth(const GuardDepth&) = delete;
  GuardDepth& operator=(const GuardDepth&) = delete;
  GuardDepth(GuardDepth&&) = delete;
  GuardDepth& operator=(GuardDepth&&) = delete;
  ~GuardDepth() {
    std::atomic_signal_fence(std::memory_order_seq_cst);
    --guardDepth;
  }
};

// Some failures of the library carry no message, or one of blanks: they are known by their type.
inline std::string failureText(const Standard_Failure& failure) {
  std::string said = failure.GetMessageString() != nullptr ? failure.GetMessageString() : "";
  if (said.find_first_not_of(" \t\r\n") != std::string::npos) {
    return said;
  }
  return std::string("the geometry library failed (") + failure.ExceptionType() + ")";
}

template <typename F>
auto guarded(const char* what, F&& body) {
  try {
    // Made before the handler and so undone after it: the depth covers every
    // moment the handler can take a jump, the landing included.
    const GuardDepth depth;
    Standard_ErrorHandler handler;
    if (setjmp(handler.Label()) != 0) {  // NOLINT(cert-err52-cpp): the only way the library hands back a fault
      handler.Raise();
    }
    if (faultInjection != nullptr) {
      faultInjection(what);
    }
    return body();
  } catch (const OSD_Signal& fault) {
    refuseFault(what, fault);
  } catch (const OSD_Exception& fault) {
    refuseFault(what, fault);
  } catch (const Standard_Failure& failure) {
    throw std::runtime_error(std::string(what) + ": " + failureText(failure));
  }
}

using NameByShape = NCollection_DataMap<TopoDS_Shape, std::string, TopTools_ShapeMapHasher>;

// The default integration of a length is a fixed number of points over the
// whole curve, which is some ten thousandths off on half an ellipse.
constexpr double lengthTolerance = 1e-10;

inline double lengthOf(const Adaptor3d_Curve& curve) { return GCPnts_AbscissaPoint::Length(curve, lengthTolerance); }

inline std::array<double, 3> centroid(const TopoDS_Shape& shape) {
  GProp_GProps props;
  if (shape.ShapeType() == TopAbs_FACE) {
    BRepGProp::SurfaceProperties(shape, props);
  } else {
    BRepGProp::LinearProperties(shape, props);
  }
  const gp_Pnt centre = props.CentreOfMass();
  return {centre.X(), centre.Y(), centre.Z()};
}

// Orders shapes that neither history nor their surroundings tell apart by where
// they are. A name built on this holds while the shapes keep their relative
// positions and no longer, which is why it is marked with '#'.
inline void sortByPosition(std::vector<TopoDS_Shape>& shapes) {
  const auto key = [](const TopoDS_Shape& shape) {
    auto c = centroid(shape);
    for (double& value : c) {
      value = std::round(value * 1e6) / 1e6;
    }
    return c;
  };
  // Each centroid once: an integration per comparison took seconds on groups of curved faces.
  std::vector<std::pair<decltype(key(shapes.front())), TopoDS_Shape>> keyed;
  keyed.reserve(shapes.size());
  for (const TopoDS_Shape& shape : shapes) {
    keyed.emplace_back(key(shape), shape);
  }
  std::stable_sort(keyed.begin(), keyed.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
  for (std::size_t k = 0; k < shapes.size(); ++k) {
    shapes[k] = keyed[k].second;
  }
}

inline std::string joined(const std::set<std::string>& names) {
  std::string text;
  for (const std::string& name : names) {
    text += (text.empty() ? "" : "|") + name;
  }
  return text;
}

// The names of the faces of a result while they are being worked out. Faces
// that share a name because an operation cut one face into pieces, or generated
// several from one source, are first bound to that common name and recorded as
// a group; `resolveGroups` then tells them apart.
struct FaceNaming {
  NameByShape names;
  std::vector<std::vector<TopoDS_Shape>> groups;

  // A face already named keeps its first name: when a piece descends from a
  // face of each operand, the first operand named is the one that counts.
  void bind(const std::vector<TopoDS_Shape>& shapes, const std::string& name) {
    std::vector<TopoDS_Shape> bound;
    for (const TopoDS_Shape& shape : shapes) {
      if (!names.IsBound(shape)) {
        names.Bind(shape, name);
        bound.push_back(shape);
      }
    }
    if (bound.size() > 1) {
      groups.push_back(std::move(bound));
    }
  }

  // Forgets the faces that are not in the part of a result that is kept, so
  // that what is thrown away has no say in the names of what remains.
  void keepOnly(const TopoDS_Shape& kept) {
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(kept, TopAbs_FACE, faces);
    for (auto& group : groups) {
      std::erase_if(group, [&](const TopoDS_Shape& face) { return !faces.Contains(face); });
    }
    std::erase_if(groups, [](const std::vector<TopoDS_Shape>& group) { return group.size() < 2; });
  }

  // Each face of a group is named by the neighbours that not all of the group
  // have: what surrounds it identifies it whatever the number of pieces and
  // wherever they lie. Only faces with the same such neighbours, or none, are
  // numbered by position.
  void resolveGroups(const TopoDS_Shape& result) {
    if (groups.empty()) {
      return;
    }
    TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
    TopExp::MapShapesAndAncestors(result, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    std::vector<std::pair<TopoDS_Shape, std::string>> renamed;
    for (const auto& group : groups) {
      const std::string base = names.Find(group.front());
      std::vector<std::set<std::string>> neighbours;
      for (const TopoDS_Shape& face : group) {
        std::set<std::string> around;
        for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
          if (!edgeFaces.Contains(edge.Current())) {
            continue;
          }
          for (const TopoDS_Shape& other : edgeFaces.FindFromKey(edge.Current())) {
            if (names.IsBound(other) && names.Find(other) != base) {
              around.insert(names.Find(other));
            }
          }
        }
        neighbours.push_back(std::move(around));
      }
      std::map<std::string, std::vector<TopoDS_Shape>> bySignature;
      for (std::size_t k = 0; k < group.size(); ++k) {
        std::set<std::string> own;
        for (const std::string& name : neighbours[k]) {
          const bool common = std::all_of(neighbours.begin(), neighbours.end(),
                                          [&](const std::set<std::string>& other) { return other.contains(name); });
          if (!common) {
            own.insert(name);
          }
        }
        bySignature[joined(own)].push_back(group[k]);
      }
      for (auto& [signature, faces] : bySignature) {
        std::string name = base;
        if (!signature.empty()) {
          name.append(";(").append(signature).append(")");
        }
        if (faces.size() == 1 && !signature.empty()) {
          renamed.emplace_back(faces.front(), name);
          continue;
        }
        sortByPosition(faces);
        for (std::size_t k = 0; k < faces.size(); ++k) {
          renamed.emplace_back(faces[k], name + "#" + std::to_string(k + 1));
        }
      }
    }
    // Applied last, so that every group reads the common names of the others.
    for (const auto& [face, name] : renamed) {
      names.ChangeFind(face) = name;
    }
    groups.clear();
  }

  // The names as bound, pieces of one face still sharing its name.
  std::vector<std::string> unresolved(const TopoDS_Shape& result, const std::string& tag) const {
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(result, TopAbs_FACE, faces);
    std::vector<std::string> ordered;
    for (int id = 1; id <= faces.Extent(); ++id) {
      ordered.push_back(names.IsBound(faces(id)) ? names.Find(faces(id)) : tag + "untracked;" + std::to_string(id));
    }
    return ordered;
  }

  // The names in the order of the topology of the result. A face the history
  // does not account for gets a name that says so: a reference to it cannot be
  // trusted across a recomputation.
  std::vector<std::string> inOrder(const TopoDS_Shape& result, const std::string& tag) {
    resolveGroups(result);
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(result, TopAbs_FACE, faces);
    std::vector<std::string> ordered;
    for (int id = 1; id <= faces.Extent(); ++id) {
      ordered.push_back(names.IsBound(faces(id)) ? names.Find(faces(id)) : tag + "untracked;" + std::to_string(id));
    }
    return ordered;
  }
};

inline std::vector<TopoDS_Shape> facesOf(const TopTools_ListOfShape& shapes) {
  std::vector<TopoDS_Shape> faces;
  for (const TopoDS_Shape& shape : shapes) {
    if (shape.ShapeType() == TopAbs_FACE) {
      faces.push_back(shape);
    }
  }
  return faces;
}

// Looks up the names of the faces around the sub-shapes of a solid. A set of faces is a sorted list of
// ranks among the distinct face names, so that joining it gives the names in `std::set` order, once each.
class Surroundings {
 public:
  Surroundings(const TopoDS_Shape& shape, const std::vector<std::string>& faceNames) : faceNames_(faceNames) {
    TopExp::MapShapes(shape, TopAbs_FACE, faces_);
    TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, ancestors_);
    TopExp::MapShapesAndAncestors(shape, TopAbs_VERTEX, TopAbs_FACE, ancestors_);
    std::vector<std::uint32_t> order(faceNames.size());
    for (std::size_t k = 0; k < order.size(); ++k) {
      order[k] = static_cast<std::uint32_t>(k);
    }
    std::sort(order.begin(), order.end(), [&](std::uint32_t a, std::uint32_t b) { return faceNames[a] < faceNames[b]; });
    rank_.resize(faceNames.size());
    for (std::size_t k = 0; k < order.size(); ++k) {
      if (k == 0 || faceNames[order[k]] != faceNames[order[k - 1]]) {
        byRank_.push_back(order[k]);
      }
      rank_[order[k]] = static_cast<std::uint32_t>(byRank_.size() - 1);
    }
  }

  std::vector<std::uint32_t> around(const TopoDS_Shape& subshape) const {
    std::vector<std::uint32_t> ranks;
    if (const TopTools_ListOfShape* faces = ancestors_.Seek(subshape); faces != nullptr) {
      for (const TopoDS_Shape& face : *faces) {
        ranks.push_back(rank_[static_cast<std::size_t>(faces_.FindIndex(face)) - 1]);
      }
    }
    std::sort(ranks.begin(), ranks.end());
    ranks.erase(std::unique(ranks.begin(), ranks.end()), ranks.end());
    return ranks;
  }

  std::string joined(const std::vector<std::uint32_t>& ranks) const {
    std::string text;
    for (const std::uint32_t rank : ranks) {
      if (!text.empty()) {
        text += '|';
      }
      text += faceNames_[byRank_[rank]];
    }
    return text;
  }

 private:
  const std::vector<std::string>& faceNames_;
  TopTools_IndexedMapOfShape faces_;
  TopTools_IndexedDataMapOfShapeListOfShape ancestors_;
  std::vector<std::uint32_t> rank_;
  // For each rank, a face of that name.
  std::vector<std::uint32_t> byRank_;
};

// Appends '#' and a rank by position to the names that several shapes share.
inline void numberDuplicates(std::vector<std::string>& names, const TopTools_IndexedMapOfShape& shapes) {
  std::map<std::string, std::vector<int>> sharing;
  {
    std::unordered_map<std::string_view, int> first;
    first.reserve(static_cast<std::size_t>(shapes.Extent()));
    for (int id = 1; id <= shapes.Extent(); ++id) {
      const auto [found, added] = first.try_emplace(names[static_cast<std::size_t>(id) - 1], id);
      if (!added) {
        std::vector<int>& group = sharing[std::string(found->first)];
        if (group.empty()) {
          group.push_back(found->second);
        }
        group.push_back(id);
      }
    }
  }
  for (const auto& [name, ids] : sharing) {
    std::vector<TopoDS_Shape> group;
    for (const int id : ids) {
      group.push_back(shapes(id));
    }
    sortByPosition(group);
    for (std::size_t k = 0; k < group.size(); ++k) {
      names[static_cast<std::size_t>(shapes.FindIndex(group[k])) - 1] = name + "#" + std::to_string(k + 1);
    }
  }
}

// A vertex is named by the faces that meet at it.
inline std::vector<std::string> vertexNames(const TopoDS_Shape& shape, const std::vector<std::string>& faceNames) {
  const Surroundings surroundings(shape, faceNames);
  TopTools_IndexedMapOfShape vertices;
  TopExp::MapShapes(shape, TopAbs_VERTEX, vertices);
  std::vector<std::string> names;
  names.reserve(static_cast<std::size_t>(vertices.Extent()));
  for (int id = 1; id <= vertices.Extent(); ++id) {
    names.push_back("vertex(" + surroundings.joined(surroundings.around(vertices(id))) + ")");
  }
  numberDuplicates(names, vertices);
  return names;
}

struct EdgeNames {
  // What an edge is called: the faces it separates, and, only when several
  // edges separate the same faces, the other faces met at each of its ends.
  std::vector<std::string> canonical;
  // The same with the ends always written. A reference stored when the ends
  // were needed still designates its edge once they no longer are.
  std::vector<std::string> qualified;
};

// An edge is not tracked through history: it is named by the faces around it.
// Edges that separate the same faces differ by what they run into at their
// ends, which does not depend on how many of them there are; a reference to one
// of them is lost, not moved to another, when an end changes. Only edges that
// are alike in that too (the two arcs a face shares with a cylinder crossing it)
// are numbered by position.
inline EdgeNames nameEdges(const TopoDS_Shape& shape, const std::vector<std::string>& faceNames) {
  const Surroundings surroundings(shape, faceNames);
  TopTools_IndexedMapOfShape edges;
  TopExp::MapShapes(shape, TopAbs_EDGE, edges);

  EdgeNames names;
  names.canonical.reserve(static_cast<std::size_t>(edges.Extent()));
  names.qualified.reserve(static_cast<std::size_t>(edges.Extent()));
  for (int id = 1; id <= edges.Extent(); ++id) {
    const std::vector<std::uint32_t> sides = surroundings.around(edges(id));
    TopoDS_Vertex first;
    TopoDS_Vertex last;
    TopExp::Vertices(TopoDS::Edge(edges(id)), first, last);
    std::vector<std::string> ends;
    for (const TopoDS_Vertex& vertex : {first, last}) {
      if (vertex.IsNull() || (!ends.empty() && vertex.IsSame(first))) {
        continue;
      }
      const std::vector<std::uint32_t> around = surroundings.around(vertex);
      std::vector<std::uint32_t> met;
      std::set_difference(around.begin(), around.end(), sides.begin(), sides.end(), std::back_inserter(met));
      ends.push_back("[" + surroundings.joined(met) + "]");
    }
    std::sort(ends.begin(), ends.end());
    std::string base = "edge(" + surroundings.joined(sides) + ")";
    std::string qualified = base;
    for (const std::string& end : ends) {
      qualified += end;
    }
    names.canonical.push_back(std::move(base));
    names.qualified.push_back(std::move(qualified));
  }
  std::vector<bool> shared(names.canonical.size(), false);
  {
    std::unordered_map<std::string_view, std::size_t> first;
    first.reserve(names.canonical.size());
    for (std::size_t k = 0; k < names.canonical.size(); ++k) {
      const auto [found, added] = first.try_emplace(names.canonical[k], k);
      if (!added) {
        shared[k] = true;
        shared[found->second] = true;
      }
    }
  }
  for (std::size_t k = 0; k < names.canonical.size(); ++k) {
    if (shared[k]) {
      names.canonical[k] = names.qualified[k];
    }
  }
  // The same edges collide in both lists and get the same ranks.
  numberDuplicates(names.canonical, edges);
  numberDuplicates(names.qualified, edges);
  return names;
}

inline gp_Pnt toPnt(const std::array<double, 3>& p) { return {p[0], p[1], p[2]}; }

// The outward normal of a planar face. The axis of a `gp_Pln` is the opposite
// of the normal of its surface (du x dv) when its coordinate system is
// left-handed, which is what turning a line about an axis, or a mirror, builds.
inline gp_Dir outwardPlaneNormal(const TopoDS_Face& face, const gp_Pln& plane) {
  gp_Dir normal = plane.Axis().Direction();
  if (!plane.Direct()) {
    normal.Reverse();
  }
  if (face.Orientation() == TopAbs_REVERSED) {
    normal.Reverse();
  }
  return normal;
}
// The shape as the STEP writer is given it, so that the reader of the library rebuilds the same solid.
// `images`, when given, receives for each face of `shape` by rank in `TopExp::MapShapes` the faces of the
// result it became: itself, a rebuilt copy, or the two halves of a face cut in two.
TopoDS_Shape stepWritable(const TopoDS_Shape& shape, std::vector<std::vector<TopoDS_Shape>>* images = nullptr);

inline gp_Dir toDir(const std::array<double, 3>& d) { return {d[0], d[1], d[2]}; }
inline std::array<double, 3> toArray(const gp_XYZ& v) { return {v.X(), v.Y(), v.Z()}; }

// Carries face names from the inputs of an operation to its result: a face
// keeps its name whether the operation left it alone or cut it into pieces.
// Faces the operation created are bound by the caller, which knows what they
// were generated from.
inline void inheritNames(BRepBuilderAPI_MakeShape& maker, const TopoDS_Shape& input, const std::vector<std::string>& inputNames,
                  FaceNaming& naming) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input, TopAbs_FACE, faces);
  for (int id = 1; id <= faces.Extent(); ++id) {
    const TopoDS_Shape& face = faces(id);
    if (maker.IsDeleted(face)) {
      continue;
    }
    auto modified = facesOf(maker.Modified(face));
    if (modified.empty()) {
      modified.push_back(face);
    }
    naming.bind(modified, inputNames[static_cast<std::size_t>(id) - 1]);
  }
}

// A face on a spline surface whose weights differ by more than 0.1 %, or an offset of one: its body's
// volume is integrated along the boundaries, to the tolerance only when they do not close. A spline flagged rational with equal weights is a polynomial one, which the fixed points
// integrate in milliseconds where the tolerance took minutes (a loft through two circles has one).
bool rationalFace(const TopoDS_Face& face);
// Its area, centre and inertia, integrated along its boundary in pieces halved until they agree. The
// library's integrations came up to 1 % short on the area where the weights are far from 1 (a conic
// blend of rho 0.98), and its fixed points far off on the volume. Also exact on planes and on
// surfaces of extrusion.
void boundaryFaceProperties(const TopoDS_Face& face, GProp_GProps& props);
// For a solid of planes, cylinders, cones, spheres and tori alone, `props`, the library's, are replaced by
// the same integration of its volume, centre and inertia; any other shape keeps them.
void elementaryVolumeProperties(const TopoDS_Shape& shape, GProp_GProps& props);
// The volume, centre and inertia of closed solids, integrated along the boundaries of all their faces;
// false, and `props` untouched, when the faces do not close.
bool boundaryVolumeProperties(const TopoDS_Shape& shape, GProp_GProps& props);

// An extrusion of a spline of several spans, whose area the library misses beyond 1e-6.
inline bool splineExtrusionFace(const TopoDS_Face& face) {
  const BRepAdaptor_Surface surface(face, false);
  if (surface.GetType() != GeomAbs_SurfaceOfExtrusion) {
    return false;
  }
  const auto basis = surface.BasisCurve();
  return basis->GetType() == GeomAbs_BSplineCurve && basis->NbKnots() > 2;
}

// The library's integration with a fixed number of points takes a surface of extrusion as one span
// however many spans its curve has: some thousandths off for an extrusion of a long spline. Such shapes
// are integrated to a tolerance instead, which does not end in reasonable time on spline surfaces nor
// on surfaces of revolution, so it is kept to the one kind that needs it. An extrusion of a line or a
// conic stays on the fixed points: on a circle extruded aslant they give the volume to 1e-6 at once,
// where the tolerance takes some 30 s and is 1 % off on the area. A ruled spline surface with corners inside also goes to the tolerance.
inline bool analytic(const TopoDS_Shape& shape) {
  for (TopExp_Explorer face(shape, TopAbs_FACE); face.More(); face.Next()) {
    if (rationalFace(TopoDS::Face(face.Current()))) {
      return false;
    }
    const BRepAdaptor_Surface surface(TopoDS::Face(face.Current()), false);
    if (surface.GetType() == GeomAbs_BSplineSurface) {
      if (surface.BSpline()->Continuity() == GeomAbs_C0) {
        return false;
      }
      continue;
    }
    if (surface.GetType() != GeomAbs_SurfaceOfExtrusion) {
      continue;
    }
    switch (surface.BasisCurve()->GetType()) {
      case GeomAbs_Line:
      case GeomAbs_Circle:
      case GeomAbs_Ellipse:
      case GeomAbs_Hyperbola:
      case GeomAbs_Parabola:
        break;
      default:
        return false;
    }
  }
  return true;
}

constexpr double integrationTolerance = 1e-8;

// The fixed points take a span of a spline as smooth whatever its degree: on a spline face closed on
// itself, the side of a disc cut wrapped round a bend, they were 1.3 % off on the face, 11 % on what
// the cut removed, and some 1e-5 off on a cylinder holed by a high-degree spline. A shape with spline
// faces or spline boundaries, and no surface of extrusion (49), is integrated by the same points
// subdivided to a relative tolerance: some milliseconds more, to 1e-6 of a cut's volume.
constexpr double refinedTolerance = 1e-7;

inline bool refined(const TopoDS_Shape& shape) {
  bool spline = false;
  for (TopExp_Explorer face(shape, TopAbs_FACE); face.More(); face.Next()) {
    const TopoDS_Face& one = TopoDS::Face(face.Current());
    const GeomAbs_SurfaceType type = BRepAdaptor_Surface(one, false).GetType();
    if (type == GeomAbs_SurfaceOfExtrusion) {
      return false;
    }
    spline = spline || type == GeomAbs_BSplineSurface || type == GeomAbs_BezierSurface;
    for (TopExp_Explorer edge(one, TopAbs_EDGE); edge.More() && !spline; edge.Next()) {
      const GeomAbs_CurveType curve = BRepAdaptor_Curve2d(TopoDS::Edge(edge.Current()), one).GetType();
      spline = curve == GeomAbs_BSplineCurve || curve == GeomAbs_BezierCurve || curve == GeomAbs_OtherCurve;
    }
  }
  return spline;
}

// On a ring turned from an arc whose centre is nearer the axis than its radius, a surface of revolution, notched
// across its seam, that tolerance was 6e-5 off on the volume and 15 % on the moments: such a body is measured
// along its boundaries. Only measured: the checks that compare a volume before and after an operation keep the
// library's, alike on both sides to 1e-9.
inline bool turnedFace(const TopoDS_Shape& shape) {
  for (TopExp_Explorer face(shape, TopAbs_FACE); face.More(); face.Next()) {
    if (BRepAdaptor_Surface(TopoDS::Face(face.Current()), false).GetType() == GeomAbs_SurfaceOfRevolution) {
      return true;
    }
  }
  return false;
}

// What the integration to a tolerance works out besides the volume. The moments
// of inertia are the costly part: on an extrusion of a spline closed by a line
// they take over a minute with sanitizers where the volume alone takes 50 ms.
enum class Integrated { Volume, Centre, Inertia };

inline void volumeProperties(const TopoDS_Shape& shape, GProp_GProps& props, Integrated wanted = Integrated::Inertia) {
  if (!analytic(shape)) {
    // The library's integration to a tolerance took minutes on a vendor's solid, and did not end on the inertia.
    if (!boundaryVolumeProperties(shape, props)) {
      BRepGProp::VolumePropertiesGK(shape, props, integrationTolerance, false, true, wanted != Integrated::Volume,
                                    wanted == Integrated::Inertia);
    }
  } else if (refined(shape)) {
    if (wanted == Integrated::Inertia && turnedFace(shape) && boundaryVolumeProperties(shape, props)) {
      return;
    }
    BRepGProp::VolumeProperties(shape, props, refinedTolerance);
    // That tolerance holds the volume alone: the inertia of a tube cut aslant was 1e-5 off.
    if (wanted == Integrated::Inertia) {
      elementaryVolumeProperties(shape, props);
    }
  } else {
    BRepGProp::VolumeProperties(shape, props);
  }
}

inline void librarySurfaceProperties(const TopoDS_Shape& shape, GProp_GProps& props) {
  if (!analytic(shape)) {
    BRepGProp::SurfaceProperties(shape, props, integrationTolerance);
  } else if (refined(shape)) {
    BRepGProp::SurfaceProperties(shape, props, refinedTolerance);
  } else {
    BRepGProp::SurfaceProperties(shape, props);
  }
}

inline void surfaceProperties(const TopoDS_Shape& shape, GProp_GProps& props) {
  bool extruded = false;
  for (TopExp_Explorer face(shape, TopAbs_FACE); face.More() && !extruded; face.Next()) {
    extruded = splineExtrusionFace(TopoDS::Face(face.Current()));
  }
  std::vector<TopoDS_Face> own;
  TopoDS_Compound others;
  BRep_Builder builder;
  builder.MakeCompound(others);
  bool other = false;
  for (TopExp_Explorer face(shape, TopAbs_FACE); face.More(); face.Next()) {
    const TopoDS_Face& one = TopoDS::Face(face.Current());
    // The planes beside a spline extrusion are bounded by its spline.
    if (rationalFace(one) || (extruded && (splineExtrusionFace(one) || BRepAdaptor_Surface(one, false).GetType() == GeomAbs_Plane))) {
      own.push_back(one);
    } else {
      builder.Add(others, one);
      other = true;
    }
  }
  if (own.empty()) {
    librarySurfaceProperties(shape, props);
    return;
  }
  props = GProp_GProps();
  if (other) {
    librarySurfaceProperties(others, props);
  }
  for (const TopoDS_Face& face : own) {
    GProp_GProps one;
    boundaryFaceProperties(face, one);
    props.Add(one);
  }
}

// A sheet has no volume; the integration would give that of the cone its faces subtend.
inline double volumeOf(const TopoDS_Shape& shape) {
  if (!TopExp_Explorer(shape, TopAbs_SOLID).More()) {
    return 0.0;
  }
  GProp_GProps props;
  volumeProperties(shape, props, Integrated::Volume);
  return props.Mass();
}

// The volume a body is told by, the one its mass properties give.
inline double measuredVolume(const TopoDS_Shape& shape) {
  if (TopExp_Explorer(shape, TopAbs_SOLID).More() && analytic(shape) && refined(shape) && turnedFace(shape)) {
    GProp_GProps props;
    if (boundaryVolumeProperties(shape, props)) {
      return props.Mass();
    }
  }
  return volumeOf(shape);
}

// The solid a closed shell encloses, in the form the library builds its own:
// solid and shell forward, each face turned to look out of the material.
// `BRepLib::OrientClosedSolid` only turns the solid over, and its classifier
// gives up on some curved shells; blends and chamfers, which read each face in
// its shell, then take the edge of a can for the rim of a cavity and build an
// invalid body. The signed volume says which way the faces look.
inline TopoDS_Solid outwardSolid(const TopoDS_Shape& shell) {
  BRep_Builder builder;
  TopoDS_Shell faces;
  builder.MakeShell(faces);
  for (TopExp_Explorer face(shell, TopAbs_FACE); face.More(); face.Next()) {
    builder.Add(faces, face.Current());
  }
  faces.Closed(Standard_True);
  TopoDS_Solid solid;
  builder.MakeSolid(solid);
  builder.Add(solid, faces);
  if (volumeOf(solid) >= 0.0) {
    return solid;
  }
  TopoDS_Shell turned;
  builder.MakeShell(turned);
  for (TopExp_Explorer face(faces, TopAbs_FACE); face.More(); face.Next()) {
    builder.Add(turned, face.Current().Reversed());
  }
  turned.Closed(Standard_True);
  TopoDS_Solid outward;
  builder.MakeSolid(outward);
  builder.Add(outward, turned);
  return outward;
}

// Gives every node of the triangles from firstIndex onwards that has a null
// normal the normalised sum of the normals of the triangles using it.
inline void fillMissingNormals(Mesh& mesh, std::size_t firstIndex) {
  const auto isNull = [&](std::size_t node) {
    return mesh.normals[node * 3] == 0.0F && mesh.normals[node * 3 + 1] == 0.0F && mesh.normals[node * 3 + 2] == 0.0F;
  };
  std::vector<std::size_t> missing;
  for (std::size_t i = firstIndex; i < mesh.indices.size(); ++i) {
    if (isNull(mesh.indices[i])) {
      missing.push_back(mesh.indices[i]);
    }
  }
  if (missing.empty()) {
    return;
  }
  for (std::size_t t = firstIndex; t + 2 < mesh.indices.size(); t += 3) {
    const auto point = [&](std::size_t corner) {
      const std::size_t node = std::size_t{mesh.indices[t + corner]} * 3;
      return gp_Vec(mesh.positions[node], mesh.positions[node + 1], mesh.positions[node + 2]);
    };
    const gp_Vec facet = (point(1) - point(0)).Crossed(point(2) - point(0));
    for (std::size_t corner = 0; corner < 3; ++corner) {
      const std::size_t node = mesh.indices[t + corner];
      if (std::find(missing.begin(), missing.end(), node) != missing.end()) {
        mesh.normals[node * 3] += static_cast<float>(facet.X());
        mesh.normals[node * 3 + 1] += static_cast<float>(facet.Y());
        mesh.normals[node * 3 + 2] += static_cast<float>(facet.Z());
      }
    }
  }
  for (const auto node : missing) {
    const float length = std::hypot(mesh.normals[node * 3], mesh.normals[node * 3 + 1], mesh.normals[node * 3 + 2]);
    if (length > 0.0F) {
      mesh.normals[node * 3] /= length;
      mesh.normals[node * 3 + 1] /= length;
      mesh.normals[node * 3 + 2] /= length;
    }
  }
}

// A change of volume smaller than this is no change: it is what two bodies that
// only touch can exchange through the tolerances of their faces.
inline double negligibleVolume(double volume) { return 1e-9 * std::max(volume, 1.0); }

inline int solidCount(const TopoDS_Shape& shape) {
  int count = 0;
  for (TopExp_Explorer solid(shape, TopAbs_SOLID); solid.More(); solid.Next()) {
    ++count;
  }
  return count;
}

inline TopoDS_Shape subshapeById(const TopoDS_Shape& shape, TopAbs_ShapeEnum type, std::uint32_t id, const char* what) {
  TopTools_IndexedMapOfShape map;
  TopExp::MapShapes(shape, type, map);
  if (id < 1 || id > static_cast<std::uint32_t>(map.Extent())) {
    throw std::invalid_argument(std::string("unknown ") + what + " " + std::to_string(id));
  }
  return map(static_cast<int>(id));
}

inline TopoDS_Face faceById(const TopoDS_Shape& shape, std::uint32_t id) {
  return TopoDS::Face(subshapeById(shape, TopAbs_FACE, id, "face"));
}

inline TopoDS_Edge edgeById(const TopoDS_Shape& shape, std::uint32_t id) {
  return TopoDS::Edge(subshapeById(shape, TopAbs_EDGE, id, "edge"));
}

inline TopoDS_Vertex vertexById(const TopoDS_Shape& shape, std::uint32_t id) {
  return TopoDS::Vertex(subshapeById(shape, TopAbs_VERTEX, id, "vertex"));
}

inline std::vector<TopoDS_Shape> solidsOf(const TopoDS_Shape& shape) {
  std::vector<TopoDS_Shape> solids;
  for (TopExp_Explorer solid(shape, TopAbs_SOLID); solid.More(); solid.Next()) {
    solids.push_back(solid.Current());
  }
  return solids;
}

// The one solid of a body that an operation works on as a whole, or the
// refusal completed with what the body is instead.
inline TopoDS_Shape soleSolid(const TopoDS_Shape& shape, const std::string& refusal) {
  const auto solids = solidsOf(shape);
  if (solids.empty()) {
    throw std::runtime_error(refusal + ": the body is an open sheet, it encloses no volume");
  }
  if (solids.size() > 1) {
    throw std::runtime_error(refusal + ": the body is " + std::to_string(solids.size()) + " separate solids");
  }
  return solids.front();
}

inline TopoDS_Shape compoundOf(const std::vector<TopoDS_Shape>& shapes) {
  if (shapes.size() == 1) {
    return shapes.front();
  }
  BRep_Builder builder;
  TopoDS_Compound compound;
  builder.MakeCompound(compound);
  for (const TopoDS_Shape& shape : shapes) {
    builder.Add(compound, shape);
  }
  return compound;
}

// The faces of the result that no history accounts for are those an operation
// made from something other than its named inputs: they take the name given.
inline void bindRemaining(const TopoDS_Shape& result, const std::string& name, FaceNaming& naming) {
  std::vector<TopoDS_Shape> remaining;
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(result, TopAbs_FACE, faces);
  for (int id = 1; id <= faces.Extent(); ++id) {
    if (!naming.names.IsBound(faces(id))) {
      remaining.push_back(faces(id));
    }
  }
  naming.bind(remaining, name);
}

inline gp_Vec toVec(const std::array<double, 3>& v) { return {v[0], v[1], v[2]}; }

// The face moved along its normals by a distance given at fractions s and t of
// its parameter ranges and at the point there: sampled on a grid of the
// parameters, interpolated by a B-spline of uniform parameters, the edges of
// the face carried over by the affine map between the two parameter rectangles.
// A margin widens the grid by that fraction of each range on each side, for
// planes, cylinders and cones, s and t then going beyond 0 and 1.
using DistanceAt = std::function<double(double, double, const gp_Pnt&)>;
TopoDS_Face movedFace(const TopoDS_Face& face, const DistanceAt& distanceAt, int samples, double margin = 0.0);
// The edge of a spline of a profile, its poles lifted into space.
TopoDS_Edge planeSplineEdge(const PlaneSpline& spline, const std::function<gp_Pnt(const std::array<double, 2>&)>& lift);

inline gp_Pln toPln(const Frame& frame) { return {gp_Ax3(toPnt(frame.origin), toDir(frame.normal), toDir(frame.x))}; }

// A face of a plane large enough to hold everything a box holds.
inline TopoDS_Face planeAround(const Frame& plane, const Bnd_Box& box) {
  const gp_Pnt centre((box.CornerMin().XYZ() + box.CornerMax().XYZ()) / 2.0);
  const gp_Vec normal = toVec(plane.normal);
  const double off = gp_Vec(toPnt(plane.origin), centre).Dot(normal);
  const double half = box.CornerMin().Distance(box.CornerMax()) + std::abs(off) + 1.0;
  const gp_Pln surface(gp_Ax3(centre.Translated(normal * -off), toDir(plane.normal), toDir(plane.x)));
  return BRepBuilderAPI_MakeFace(surface, -half, half, -half, half).Face();
}

struct Combined {
  TopoDS_Shape shape;
  std::vector<std::string> names;
};

// The names of a shape whose faces are, one for one, those of another: each
// takes the name of the face it is the image of, with a prefix.
template <typename Modifier>
Combined carried(Modifier& maker, const TopoDS_Shape& before, const std::vector<std::string>& beforeNames,
                 const std::string& prefix) {
  Combined result{maker.Shape(), {}};
  FaceNaming naming;
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(before, TopAbs_FACE, faces);
  for (int id = 1; id <= faces.Extent(); ++id) {
    naming.bind({maker.ModifiedShape(faces(id))}, prefix + beforeNames[static_cast<std::size_t>(id) - 1]);
  }
  result.names = naming.inOrder(result.shape, prefix);
  return result;
}

Combined draftedFaces(const Combined& input, const std::vector<TopoDS_Shape>& faces, const gp_Dir& direction,
                      double angle, const gp_Pln& stationary);
// `angles` runs along `faces`.
Combined draftedFaces(const Combined& input, const std::vector<TopoDS_Shape>& faces, const gp_Dir& direction,
                      const std::vector<double>& angles, const gp_Pln& stationary);

// A face of a circular blend to give a conic cross-section: a cylinder along a straight edge or a
// torus about an axis, ending on planes or on other such faces.
struct ConicFace {
  TopoDS_Face face;
  ConicSection section;
};
// The faces replaced in place, so that every face keeps its rank in the shape.
TopoDS_Shape conicBlended(const TopoDS_Shape& shape, const std::vector<ConicFace>& faces);
// The sine of half the angle at which the two faces of an edge meet, at its middle.
double wedgeSine(const TopoDS_Shape& solid, const TopoDS_Edge& edge);
// The boundary radius of a conic with its center radius and rho, between faces meeting at an
// angle of that half sine.
double boundaryRadius(double centerRadius, double rho, double sine);
// A body whose faces split on one surface are merged around the edges of a blend: imported parts
// carry such splits, and the blend walks off a seam it could have crossed. `edgeIds` gives, for each
// edge of the body given, its id in the merged body.
struct UnifiedBody {
  TopoDS_Shape shape;
  std::vector<std::string> faceNames;
  std::vector<std::uint32_t> edgeIds;
};
// None when nothing merges near `edgeIds`, when one of them is merged away, or when the merge fails.
std::optional<UnifiedBody> unifiedForBlend(const TopoDS_Shape& shape, const std::vector<std::string>& faceNames,
                                           std::span<const std::uint32_t> edgeIds);

// An edge to blend or chamfer by its section, `size` its radius or distance, `name` the name of the edge.
// For an asymmetric chamfer, `first` is the face `size` is measured on and `second` the distance on the other.
struct OverflowEdge {
  TopoDS_Edge edge;
  double size = 0.0;
  std::string name;
  TopoDS_Face first{};
  double second = 0.0;
};
struct Overflowed {
  TopoDS_Shape shape;
  std::vector<std::string> faceNames;
};
// Blends or chamfers straight edges between planar faces, ending at planes square to them, by sweeping
// their sections and cutting them from the body (convex) or adding them (concave): overlapping sections
// trim one another; a blend wider than a face beside its edge rolls on the far edge of the narrow one.
// A chamfer also takes a circle or an arc between a plane square to its axis and a plane, cylinder or
// cone on it, its section turned about the axis; its edges may go on into one another tangentially and
// its strip run past its face onto void. Nothing when an edge is not such an edge.
std::optional<Overflowed> sectionBlended(const TopoDS_Shape& shape, const std::vector<std::string>& faceNames,
                                         const std::vector<OverflowEdge>& edges, bool chamfer, const std::string& tag);

// The floor of a slot or pocket whose walls rise square to it, as wide as twice the radius of the blends
// of its edges: the blends meet in one half cylinder, closed by quarter balls where the floor ends in
// half circles of the radius, run out where it ends on other faces. `rest` runs along `edges`: the image
// of each edge left to blend, null for those rounded. Nothing when no floor is such a floor.
struct FullRounded {
  TopoDS_Shape shape;
  std::vector<std::string> faceNames;
  std::vector<TopoDS_Edge> rest;
};
std::optional<FullRounded> fullRounded(const TopoDS_Shape& shape, const std::vector<std::string>& faceNames,
                                       const std::vector<OverflowEdge>& edges, const std::string& tag);

// Concave blends along chains of lines and arcs where a floor meets walls square to it, an arc of a
// radius under the blend's between two lines: its contacts with the floor close on the point where
// the contacts of the lines cross, each section between the slanted ends of the lines' blends an arc
// of the wall's radius tangent to both. Nothing when a chain is not such a chain.
std::optional<Overflowed> cornerBlended(const TopoDS_Shape& shape, const std::vector<std::string>& faceNames,
                                        const std::vector<OverflowEdge>& edges, const std::string& tag);

// Each face drafted about its own plane; `angles` and `planes` run along `faces`.
Combined draftedFaces(const Combined& input, const std::vector<TopoDS_Shape>& faces, const gp_Dir& direction,
                      const std::vector<double>& angles, const std::vector<gp_Pln>& planes);

// A kernel without seams has no vertex where a seam ends inside a curve. The seam of a cylinder or cone
// that does so is moved, with the seams of the faces of revolution it runs on into, to a vertex of that
// curve. Faces keep their order and names; the input is given back when nothing moves.
Combined seamsOffCurves(const Combined& input);
// The vertices where nothing meets but two pieces of one circle or line between the same two faces.
TopTools_MapOfShape needlessVertices(const TopoDS_Shape& shape);

// What `importStep` makes of a shape already read, as if read from `content`: its pieces, in the order
// of the bodies, kept for an import of that text while `held` is.
struct HeldImport {
  std::vector<TopoDS_Shape> pieces;
  std::shared_ptr<const void> held;
  // Shapes repaired, each once however many times it is placed.
  std::size_t healed = 0;
};
HeldImport holdImport(const TopoDS_Shape& shape, std::string content);
// AP242 tessellated shape geometry; tessellated annotations do not count.
inline bool tessellatedGeometry(std::string_view content) {
  return std::ranges::any_of(std::array<std::string_view, 4>{"TESSELLATED_SHELL", "TESSELLATED_SOLID", "TRIANGULATED_FACE", "COMPLEX_TRIANGULATED_FACE"},
                             [&](std::string_view entity) { return content.find(entity) != std::string_view::npos; });
}
// A STEP text of tessellated geometry and no boundary representation, which the library's reader crashes
// on: it is refused before being read.
inline bool tessellatedOnly(std::string_view content) {
  return tessellatedGeometry(content) && content.find("ADVANCED_FACE") == std::string_view::npos && content.find("FACE_SURFACE") == std::string_view::npos &&
         content.find("FACETED_BREP") == std::string_view::npos && content.find("POLY_LOOP") == std::string_view::npos;
}
// A STEP text of several solid items, one of them at least with a name that is not blank: the plain reader
// leaves the names, which the XCAF reader keeps.
inline bool namesSolids(std::string_view content) {
  std::size_t solids = 0;
  bool named = false;
  for (const std::string_view entity : {std::string_view("MANIFOLD_SOLID_BREP"), std::string_view("BREP_WITH_VOIDS")}) {
    for (std::size_t at = content.find(entity); at != std::string_view::npos; at = content.find(entity, at + entity.size())) {
      std::size_t next = at + entity.size();
      const auto skip = [&] {
        while (next < content.size() && (content[next] == ' ' || content[next] == '\r' || content[next] == '\n')) {
          ++next;
        }
      };
      skip();
      if (next >= content.size() || content[next] != '(') {
        continue;
      }
      ++next;
      skip();
      if (next >= content.size() || content[next] != '\'') {
        continue;
      }
      ++solids;
      for (++next; next < content.size() && content[next] != '\''; ++next) {
        named = named || content[next] != ' ';
      }
    }
  }
  return named && solids > 1;
}
// The readers' settings, once for the process: they are global to the library. Tessellated geometry is read
// as faces without a surface, which neither the checker nor the operations take: it is left out.
void stepReaderSettings();
// Reserved for tests: the way the last shell with removed faces on this thread was made, in the order `shelled`
// tries them: 0 to 3 the thick solid of the library, 4 the simple offset, 5 and 6 the thick solid of the healed
// body, 7 the skin taken out and the opening cut, 8 and 9 arcs at the joins, 10 the skin of arcs; 11 and 12
// the skin reaching the faces removed in place, tried after 7 and before the arcs.
inline thread_local int lastShellWay = -1;
// Reserved for tests: the ways numbered below it are not tried, to reach a fallback on a part a first way shells.
inline thread_local int firstShellWay = 0;
// Whether every face around the planar faces `removed` meets them square at stations along their edges, and
// none of them meets another: then an opening cut straight through from the inner skin is the offset's wall.
bool squareOpening(const TopoDS_Shape& body, const std::vector<TopoDS_Shape>& removed);
// Whether the wall of a shell of `body` is as thick as asked behind each face kept, its own thickness given:
// points inside the face lie on `result`, the nearest at that distance from its skin within 5 %. A volume
// alone passes a wall too thin in one place and too thick in another, and refuses thin parts.
bool wallAsAsked(const TopoDS_Shape& body, const std::vector<std::pair<TopoDS_Shape, double>>& kept, const TopoDS_Shape& result);
// The limit `setEditTimeLimit` gives an edit, in seconds.
double editTimeLimitNow();
// A part of an assembly file as `importStep` makes it, from a shape of the file already read: its pieces,
// unchecked, and the stored form of each alone, which `importStep` takes while `held` is.
// Distinct shapes may be made on several threads at once.
struct OwnImport {
  std::vector<TopoDS_Shape> pieces;
  std::vector<std::string> contents;
  std::shared_ptr<const void> held;
};
OwnImport ownImport(const TopoDS_Shape& shape);
// Reserved for tests: while set, the parts of an assembly are imported as files written before their
// content was their stored form, each with its shape rewritten as a STEP text.
extern std::atomic<bool> partsAsStepText;
// The threads work spread over the CPUs takes: those the process may use, or `MONGE3D_MESH_THREADS`.
std::size_t workerThreads();
std::string stepText(const TopoDS_Shape& shape, const std::string& units = "mm", const std::string& product = {});
// Gives `name` to every product the writer named itself, which it does with a counter of the session,
// none with an empty name, and numbers the assembly occurrences from 1 in the file.
void nameStepProducts(const Handle(StepData_StepModel) & model, const std::string& name);
// The length unit of the STEP writer is a setting of the whole process. Every STEP write holds one of
// these from before its writer is made until the text is written: millimetre writes share it, so many
// run at once, and an inch write holds it alone while the setting reads inches, then puts millimetres
// back: it reads millimetres whenever a millimetre write holds it. It exists only once the first STEP
// reader or writer of the process is made, so `set` comes after the writer is made. The schema is a
// setting too: an AP242 write holds it alone as an inch write does, and puts AP214 back.
class StepWriteUnit {
 public:
  explicit StepWriteUnit(const std::string& units, bool ap242 = false);
  ~StepWriteUnit();
  void set();
  // A writer that makes its model anew sets the schema, makes the model, then sets the unit.
  void setSchema();
  void setLength();
  StepWriteUnit(const StepWriteUnit&) = delete;
  StepWriteUnit& operator=(const StepWriteUnit&) = delete;

 private:
  bool inches_ = false;
  bool ap242_ = false;
  std::optional<int> schema_;
  std::shared_lock<std::shared_mutex> shared_;
  std::unique_lock<std::shared_mutex> exclusive_;
};

// A solid as the XCAF document of a STEP write holds it: the shape given, the shape written (healed for
// the writer), each face of the given one as the faces written of it, and the factor from millimetres to
// the numbers of the file that PMI values take: the writer converts geometry and placements itself.
struct StepWrittenSolid {
  TopoDS_Shape given;
  TopoDS_Shape written;
  std::vector<std::vector<TopoDS_Shape>> faces;
  TDF_Label label;
  double values = 1.0;
};
// Adds `pmi` to the dimensions, datums and tolerances of `document`, on the faces and edges of `solids`;
// a PMI whose targets are not found is left out.
void addStepPmi(const Handle(TDocStd_Document) & document, const std::vector<StepWrittenSolid>& solids, std::span<const StepPmi> pmi);
// The PMI of an XCAF document read from STEP whose meaning a part keeps, on faces and edges of `pieces`;
// `skipped` counts the others.
std::vector<StepPmi> readStepPmi(const Handle(TDocStd_Document) & document, const std::vector<TopoDS_Shape>& pieces, std::size_t& skipped);
// Closes an XCAF document. Its dimension, tolerance and datum links are graph nodes that hold each other,
// which closing alone does not free: its attributes are forgotten first.
void closeXcaf(const Handle(TDocStd_Document) & document);
// How many dimensions, geometric tolerances and datum features of distinct letters an XCAF document holds.
std::size_t countStepPmi(const Handle(TDocStd_Document) & document);
// The factor from millimetres to the numbers of a STEP file in `units`. The writer converts shapes,
// placements and PMI positions to the unit `StepWriteUnit` set, but not the values of PMI.
double stepValueScale(const std::string& units);

// The repair a blend or a chamfer is tried again on.
std::vector<int> edgesAround(const TopoDS_Shape& shape, std::span<const std::uint32_t> ids);
TopoDS_Shape withEdgesRepaired(const TopoDS_Shape& shape, const std::vector<int>& ranks);
double largestTolerance(const TopoDS_Shape& shape, const std::vector<int>& ranks);
double walkingTolerance(const TopoDS_Shape& shape, const std::vector<int>& ranks);
std::optional<TopoDS_Shape> validOrRepaired(const TopoDS_Shape& shape, const TopoDS_Shape& before, double limit);

}  // namespace detail

// After a mesh of `shape` at `chord`: each face the mesher left bare triangulated alone, at that chord
// then finer, then healed first. Returns how many faces stay bare.
int triangulateBare(const TopoDS_Shape& shape, double chord, double angular);

// The triangles of an STL file as `readStl` makes them, so that an export reads back as it was written;
// points of unmatched edges within `weld` of each other are merged too.
FacetMesh stlMeshOf(std::span<const std::array<std::array<float, 3>, 3>> triangles, double weld = 0.0);

}  // namespace kernel
