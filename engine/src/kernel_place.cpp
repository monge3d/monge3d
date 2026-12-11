// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"
#include "markers.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <cstdint>
#include <functional>
#include <numeric>
#include <string_view>

#include <BRepAdaptor_Surface.hxx>
#include <BRepTools.hxx>
#include <BRep_Tool.hxx>
#include <GeomAPI_ProjectPointOnSurf.hxx>
#include <Geom_Surface.hxx>
#include <Precision.hxx>
#include <ShapeUpgrade_UnifySameDomain.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopoDS.hxx>
#include <gp_Circ.hxx>
#include <gp_Cone.hxx>
#include <gp_Cylinder.hxx>
#include <gp_Lin.hxx>
#include <gp_Pln.hxx>
#include <gp_Sphere.hxx>
#include <gp_Torus.hxx>
#include <Message_ProgressIndicator.hxx>

// What an assembly needs of the kernel: a part seen where a component puts it,
// and what two placed parts have in common.

namespace kernel {

using namespace detail;

namespace {

// A location carries neither a mirror nor a scale: each `Moved` of a placement asks the library to
// refuse one, which it no longer does unasked.
TopLoc_Location locationOf(const Placement& placement) {
  gp_Trsf transform;
  transform.SetValues(placement.x[0], placement.y[0], placement.z[0], placement.origin[0],
                      placement.x[1], placement.y[1], placement.z[1], placement.origin[1],
                      placement.x[2], placement.y[2], placement.z[2], placement.origin[2]);
  return {transform};
}

std::array<double, 3> movedPoint(const Placement& p, const std::array<double, 3>& v) {
  return {p.origin[0] + p.x[0] * v[0] + p.y[0] * v[1] + p.z[0] * v[2], p.origin[1] + p.x[1] * v[0] + p.y[1] * v[1] + p.z[1] * v[2],
          p.origin[2] + p.x[2] * v[0] + p.y[2] * v[1] + p.z[2] * v[2]};
}

std::array<double, 3> movedDirection(const Placement& p, const std::array<double, 3>& v) {
  return {p.x[0] * v[0] + p.y[0] * v[1] + p.z[0] * v[2], p.x[1] * v[0] + p.y[1] * v[1] + p.z[1] * v[2],
          p.x[2] * v[0] + p.y[2] * v[1] + p.z[2] * v[2]};
}

// Polled by the boolean operation, which stops when the time allowed is spent.
class Budget : public Message_ProgressIndicator {
 public:
  explicit Budget(double seconds)
      : end_(std::chrono::steady_clock::now() +
             std::chrono::duration_cast<std::chrono::steady_clock::duration>(std::chrono::duration<double>(seconds))) {}

  Standard_Boolean UserBreak() override {
    expired_ = expired_ || std::chrono::steady_clock::now() > end_;
    return expired_;
  }
  bool expired() const { return expired_; }

 protected:
  void Show(const Message_ProgressScope&, const Standard_Boolean) override {}

 private:
  std::chrono::steady_clock::time_point end_;
  bool expired_ = false;
};

}  // namespace

Solid Solid::placed(const Placement& placement) const {
  return guarded("place", [&] {
    auto impl = std::make_unique<Impl>();
    impl->shape = impl_->shape.Moved(locationOf(placement), Standard_True);
    impl->faceNames = impl_->faceNames;
    if (rigid(impl->shape)) {
      impl->stats = impl_->stats;
    }
    if (impl_->display) {
      auto display = std::make_shared<Mesh>(*impl_->display);
      const auto move = [&](std::vector<float>& values, bool direction) {
        for (std::size_t k = 0; k + 2 < values.size(); k += 3) {
          const std::array<double, 3> given{values[k], values[k + 1], values[k + 2]};
          const std::array<double, 3> moved = direction ? movedDirection(placement, given) : movedPoint(placement, given);
          for (std::size_t axis = 0; axis < 3; ++axis) {
            values[k + axis] = static_cast<float>(moved[axis]);
          }
        }
      };
      move(display->positions, false);
      move(display->normals, true);
      move(display->edgePositions, false);
      const auto& x = placement.x;
      const auto& y = placement.y;
      const auto& z = placement.z;
      // A mirror would leave each triangle clockwise seen from outside.
      if (x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]) < 0.0) {
        for (std::size_t k = 0; k + 2 < display->indices.size(); k += 3) {
          std::swap(display->indices[k + 1], display->indices[k + 2]);
        }
      }
      impl->display = std::move(display);
    }
    if (impl_->facets != nullptr && impl_->facets->of.IsSame(impl_->shape)) {
      auto kept = std::make_shared<Impl::Facets>(*impl_->facets);
      kept->of = impl->shape;
      for (auto& point : kept->mesh.points) {
        point = movedPoint(placement, point);
      }
      const auto& x = placement.x;
      const auto& y = placement.y;
      const auto& z = placement.z;
      if (x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]) < 0.0) {
        for (auto& triangle : kept->mesh.triangles) {
          std::swap(triangle[1], triangle[2]);
        }
      }
      auto& box = kept->measures.box;
      box = {std::array{1e300, 1e300, 1e300}, std::array{-1e300, -1e300, -1e300}};
      for (const auto& triangle : kept->mesh.triangles) {
        for (const std::uint32_t corner : triangle) {
          for (std::size_t axis = 0; axis < 3; ++axis) {
            box[0][axis] = std::min(box[0][axis], kept->mesh.points[corner][axis]);
            box[1][axis] = std::max(box[1][axis], kept->mesh.points[corner][axis]);
          }
        }
      }
      impl->facets = std::move(kept);
    }
    return Solid(std::move(impl));
  });
}

namespace {

// Version 2 adds the size and a checksum of what follows the header line. `BRepTools::Read` does not stop on
// a text cut short: it can loop for ever. So a text is checked whole before OCCT reads any of it. Version 1,
// which linked geometry in older part files holds, is still read unchecked.
constexpr std::string_view checkedHeader = "monge3d-solid 2 ";

std::uint64_t checksumOf(std::string_view text) {
  // FNV-1a, 64 bits: what is guarded against is damage, not forgery.
  std::uint64_t hash = 14695981039346656037ULL;
  for (const char c : text) {
    hash = (hash ^ static_cast<unsigned char>(c)) * 1099511628211ULL;
  }
  return hash;
}

// One name on a line: names are made of the names of features and entities, never of a line break.
void writeNames(std::ostream& out, const std::vector<std::string>& names) {
  out << names.size() << '\n';
  for (const std::string& name : names) {
    out << name << '\n';
  }
}

std::vector<std::string> readNames(std::istream& in, const std::string& prefix) {
  std::size_t count = 0;
  in >> count;
  in.ignore(1);
  std::vector<std::string> names;
  for (std::size_t k = 0; k < count && in; ++k) {
    std::string name;
    std::getline(in, name);
    names.push_back(prefix + name);
  }
  if (!in) {
    throw std::runtime_error("the copy of the geometry kept in the part cannot be read");
  }
  return names;
}

}  // namespace

std::string Solid::toText() const {
  return guarded("write", [&] {
    std::ostringstream out;
    writeNames(out, impl_->faceNames);
    BRepTools::Write(impl_->shape, out, Standard_False, Standard_False, TopTools_FormatVersion_VERSION_1);
    const std::string body = out.str();
    return std::string(checkedHeader) + std::to_string(body.size()) + ' ' + std::to_string(checksumOf(body)) + '\n' + body;
  });
}

Solid Solid::fromText(const std::string& text, const std::string& namePrefix, bool checkedOnly) {
  return guarded("read", [&] {
    std::istringstream in(text);
    std::string header;
    std::getline(in, header);
    if (const std::optional<std::string_view> checked = markers::after(header, "solid 2 ")) {
      std::istringstream fields{std::string(*checked)};
      std::size_t size = 0;
      std::uint64_t checksum = 0;
      fields >> size >> checksum;
      const std::string_view body = std::string_view(text).substr(std::min(text.size(), header.size() + 1));
      if (!fields || body.size() != size || checksumOf(body) != checksum) {
        throw std::runtime_error("the copy of the geometry is damaged and cannot be read");
      }
    } else if (checkedOnly || !markers::is(header, "solid 1")) {
      throw std::runtime_error("the copy of the geometry kept in the part cannot be read");
    }
    auto impl = std::make_unique<Impl>();
    impl->faceNames = readNames(in, namePrefix);
    BRep_Builder builder;
    BRepTools::Read(impl->shape, in, builder);
    if (impl->shape.IsNull() || countSubshapes(impl->shape, TopAbs_FACE) != static_cast<int>(impl->faceNames.size())) {
      throw std::runtime_error("the copy of the geometry kept in the part cannot be read");
    }
    return Solid(std::move(impl));
  });
}

Solid Solid::facesAsSheet(std::span<const std::uint32_t> faceIds) const {
  return guarded("faces", [&] {
    if (faceIds.empty()) {
      throw std::invalid_argument("no face is given");
    }
    BRep_Builder builder;
    TopoDS_Shell shell;
    builder.MakeShell(shell);
    auto impl = std::make_unique<Impl>();
    std::set<std::uint32_t> seen;
    for (const std::uint32_t id : faceIds) {
      if (id == 0 || id > impl_->faceNames.size()) {
        throw std::invalid_argument("unknown face " + std::to_string(id));
      }
      if (seen.insert(id).second) {
        builder.Add(shell, faceById(impl_->shape, id));
        impl->faceNames.push_back(impl_->faceNames[id - 1]);
      }
    }
    impl->shape = shell;
    return Solid(std::move(impl));
  });
}

std::array<std::array<double, 3>, 2> Solid::box() const {
  return guarded("box", [&] {
    Bnd_Box box;
    BRepBndLib::AddOptimal(impl_->shape, box, false, false);
    return std::array{toArray(box.CornerMin().XYZ()), toArray(box.CornerMax().XYZ())};
  });
}

namespace {

// `sampled` lets a surface that is not elementary be compared, by projections that cost far more.
bool sameSurface(const TopoDS_Face& a, const TopoDS_Face& b, bool sampled) {
  const BRepAdaptor_Surface first(a, false);
  const BRepAdaptor_Surface second(b, false);
  if (first.GetType() != second.GetType()) {
    return false;
  }
  const double tolerance = std::max({Precision::Confusion(), BRep_Tool::Tolerance(a), BRep_Tool::Tolerance(b)});
  constexpr double angular = 1e-9;
  const auto sameAxis = [&](const gp_Ax1& u, const gp_Ax1& v) {
    return u.Direction().IsParallel(v.Direction(), angular) && gp_Lin(u).Distance(v.Location()) <= tolerance;
  };
  switch (first.GetType()) {
    case GeomAbs_Plane: {
      const gp_Pln p = first.Plane();
      return p.Axis().Direction().IsParallel(second.Plane().Axis().Direction(), angular) && p.Distance(second.Plane().Location()) <= tolerance;
    }
    case GeomAbs_Cylinder:
      return sameAxis(first.Cylinder().Axis(), second.Cylinder().Axis()) && std::abs(first.Cylinder().Radius() - second.Cylinder().Radius()) <= tolerance;
    case GeomAbs_Cone:
      return sameAxis(first.Cone().Axis(), second.Cone().Axis()) && first.Cone().Apex().Distance(second.Cone().Apex()) <= tolerance &&
             std::abs(first.Cone().SemiAngle() - second.Cone().SemiAngle()) <= angular;
    case GeomAbs_Sphere:
      return first.Sphere().Location().Distance(second.Sphere().Location()) <= tolerance && std::abs(first.Sphere().Radius() - second.Sphere().Radius()) <= tolerance;
    case GeomAbs_Torus:
      return sameAxis(first.Torus().Axis(), second.Torus().Axis()) && first.Torus().Location().Distance(second.Torus().Location()) <= tolerance &&
             std::abs(first.Torus().MajorRadius() - second.Torus().MajorRadius()) <= tolerance &&
             std::abs(first.Torus().MinorRadius() - second.Torus().MinorRadius()) <= tolerance;
    default:
      if (!sampled) {
        return false;
      }
      break;
  }
  // Any other surface: points spread over the bounds of each face lie on the other's surface.
  const auto onOther = [&](const TopoDS_Face& from, const TopoDS_Face& onto) {
    const Handle(Geom_Surface) surface = BRep_Tool::Surface(onto);
    double u0 = 0;
    double u1 = 0;
    double v0 = 0;
    double v1 = 0;
    BRepTools::UVBounds(from, u0, u1, v0, v1);
    const BRepAdaptor_Surface along(from);
    for (const double s : {0.1, 0.5, 0.9}) {
      for (const double t : {0.1, 0.5, 0.9}) {
        GeomAPI_ProjectPointOnSurf projection(along.Value(u0 + s * (u1 - u0), v0 + t * (v1 - v0)), surface);
        if (projection.NbPoints() == 0 || projection.LowerDistance() > tolerance) {
          return false;
        }
      }
    }
    return true;
  };
  return onOther(a, b) && onOther(b, a);
}

}  // namespace

Solid::Unified Solid::unified() const {
  return guarded("unified", [&] {
    ShapeUpgrade_UnifySameDomain unifier(impl_->shape, true, true, false);
    unifier.Build();
    const TopoDS_Shape& shape = unifier.Shape();
    TopTools_IndexedDataMapOfShapeListOfShape faces;
    TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, faces);
    Unified out;
    out.edges = faces.Extent();
    TopTools_IndexedMapOfShape faceIds;
    TopExp::MapShapes(shape, TopAbs_FACE, faceIds);
    std::vector<int> sheetOf(static_cast<std::size_t>(faceIds.Extent()) + 1);
    std::iota(sheetOf.begin(), sheetOf.end(), 0);
    const std::function<int(int)> sheet = [&](int i) {
      return sheetOf[static_cast<std::size_t>(i)] == i ? i : sheetOf[static_cast<std::size_t>(i)] = sheet(sheetOf[static_cast<std::size_t>(i)]);
    };
    out.faces = faceIds.Extent();
    std::vector<bool> seams(static_cast<std::size_t>(faces.Extent()) + 1, false);
    for (int i = 1; i <= faces.Extent(); ++i) {
      const TopoDS_Edge& edge = TopoDS::Edge(faces.FindKey(i));
      const TopTools_ListOfShape& sides = faces.FindFromIndex(i);
      bool seam = BRep_Tool::Degenerated(edge);
      for (const TopoDS_Shape& face : sides) {
        seam = seam || BRep_Tool::IsClosed(edge, TopoDS::Face(face));
      }
      // The unifier leaves two faces of one periodic surface apart where joining them would carry the face
      // across the surface's own seam, the seam of one then bounding the other too. A kernel with no seams
      // has one face there, and no edge between them: the edge stays only where it bounds another face.
      std::vector<int> distinct;
      for (const TopoDS_Shape& face : sides) {
        const int id = faceIds.FindIndex(face);
        if (std::find(distinct.begin(), distinct.end(), id) == distinct.end()) {
          distinct.push_back(id);
        }
      }
      bool apart = false;
      for (std::size_t m = 0; m < distinct.size(); ++m) {
        for (std::size_t k = m + 1; k < distinct.size(); ++k) {
          if (!sameSurface(TopoDS::Face(faceIds(distinct[m])), TopoDS::Face(faceIds(distinct[k])), seam)) {
            apart = true;
            continue;
          }
          const int a = sheet(distinct[m]);
          const int b = sheet(distinct[k]);
          if (a != b) {
            sheetOf[static_cast<std::size_t>(a)] = b;
            --out.faces;
          }
        }
      }
      seam = seam || (distinct.size() > 1 && !apart);
      seams[static_cast<std::size_t>(i)] = seam;
      out.seams += seam ? 1 : 0;
    }
    // A seam ends on a vertex of the curve it meets, and a seam cut away by a boolean may leave its vertex
    // behind. Where a vertex joins only two pieces of one circle or line, or of one intersection of the same
    // two faces meeting tangent, one of them closed, besides seams, a kernel without seams has no vertex there,
    // and one edge.
    // Faces counted above as one are the same face here.
    const auto sameCurve = [](const TopoDS_Edge& a, const TopoDS_Edge& b) {
      const BRepAdaptor_Curve first(a);
      const BRepAdaptor_Curve second(b);
      const double tolerance = std::max({Precision::Confusion(), BRep_Tool::Tolerance(a), BRep_Tool::Tolerance(b)});
      if (first.GetType() == GeomAbs_Circle && second.GetType() == GeomAbs_Circle) {
        const gp_Circ c1 = first.Circle();
        const gp_Circ c2 = second.Circle();
        return c1.Location().Distance(c2.Location()) <= tolerance && std::abs(c1.Radius() - c2.Radius()) <= tolerance &&
               c1.Axis().Direction().IsParallel(c2.Axis().Direction(), 1e-9);
      }
      if (first.GetType() == GeomAbs_Line && second.GetType() == GeomAbs_Line) {
        const gp_Lin l1 = first.Line();
        return l1.Direction().IsParallel(second.Line().Direction(), 1e-9) && l1.Distance(second.Line().Location()) <= tolerance;
      }
      return false;
    };
    const auto sameFaces = [&](int a, int b, const TopoDS_Vertex& at) {
      const TopTools_ListOfShape& first = faces.FindFromIndex(a);
      const TopTools_ListOfShape& second = faces.FindFromIndex(b);
      if (first.Extent() != 2 || second.Extent() != 2 || first.First().IsSame(first.Last())) {
        return false;
      }
      const auto sheetsOf = [&](const TopTools_ListOfShape& sides) {
        std::array<int, 2> s{sheet(faceIds.FindIndex(sides.First())), sheet(faceIds.FindIndex(sides.Last()))};
        std::sort(s.begin(), s.end());
        return s;
      };
      if (sheetsOf(first) != sheetsOf(second)) {
        return false;
      }
      // A seam lies on a closed surface: between two open faces the vertex is one the source has too.
      const auto closed = [](const TopoDS_Shape& face) {
        const Handle(Geom_Surface) surface = BRep_Tool::Surface(TopoDS::Face(face));
        return surface->IsUClosed() || surface->IsVClosed();
      };
      if (!closed(first.First()) && !closed(first.Last())) {
        return false;
      }
      const auto tangentAt = [&](int i) {
        const TopoDS_Edge& edge = TopoDS::Edge(faces.FindKey(i));
        gp_Pnt point;
        gp_Vec tangent;
        BRepAdaptor_Curve(edge).D1(BRep_Tool::Parameter(at, edge), point, tangent);
        return tangent;
      };
      const gp_Vec u = tangentAt(a);
      const gp_Vec v = tangentAt(b);
      return u.Magnitude() > Precision::Confusion() && v.Magnitude() > Precision::Confusion() && u.IsParallel(v, 1e-3);
    };
    std::vector<int> joined(seams.size());
    std::iota(joined.begin(), joined.end(), 0);
    const std::function<int(int)> root = [&](int i) { return joined[static_cast<std::size_t>(i)] == i ? i : joined[static_cast<std::size_t>(i)] = root(joined[static_cast<std::size_t>(i)]); };
    TopTools_IndexedDataMapOfShapeListOfShape edgesAt;
    TopExp::MapShapesAndAncestors(shape, TopAbs_VERTEX, TopAbs_EDGE, edgesAt);
    for (int v = 1; v <= edgesAt.Extent(); ++v) {
      std::vector<int> others;
      for (const TopoDS_Shape& edge : edgesAt.FindFromIndex(v)) {
        const int i = faces.FindIndex(edge);
        if (i != 0 && !seams[static_cast<std::size_t>(i)] && std::find(others.begin(), others.end(), i) == others.end()) {
          others.push_back(i);
        }
      }
      if (others.size() == 2 && root(others[0]) != root(others[1]) &&
          (sameCurve(TopoDS::Edge(faces.FindKey(others[0])), TopoDS::Edge(faces.FindKey(others[1]))) ||
           sameFaces(others[0], others[1], TopoDS::Vertex(edgesAt.FindKey(v))))) {
        joined[static_cast<std::size_t>(root(others[0]))] = root(others[1]);
        --out.edges;
      }
    }
    return out;
  });
}

Curve Curve::placed(const Placement& placement) const {
  return guarded("place", [&] {
    const TopLoc_Location location = locationOf(placement);
    auto impl = std::make_shared<Impl>(*impl_);
    for (TopoDS_Edge& edge : impl->edges) {
      edge = TopoDS::Edge(edge.Moved(location, Standard_True));
    }
    for (TopoDS_Vertex& vertex : impl->vertices) {
      vertex = TopoDS::Vertex(vertex.Moved(location, Standard_True));
    }
    if (impl->support) {
      Frame& frame = *impl->support;
      frame = {movedPoint(placement, frame.origin), movedDirection(placement, frame.x), movedDirection(placement, frame.y),
               movedDirection(placement, frame.normal)};
    }
    return Curve(std::shared_ptr<const Impl>(std::move(impl)));
  });
}

Interference interferenceOf(const Solid& a, const Solid& b, double seconds, bool keepBody) {
  Interference result;
  if (a.sheet() || b.sheet()) {
    return result;
  }
  return guarded("interference", [&] {
    TopTools_ListOfShape arguments;
    TopTools_ListOfShape tools;
    arguments.Append(a.impl_->shape);
    tools.Append(b.impl_->shape);
    BRepAlgoAPI_Common maker;
    maker.SetArguments(arguments);
    maker.SetTools(tools);
    maker.SetRunParallel(false);
    const Handle(Budget) budget = new Budget(seconds);
    maker.Build(budget->Start());
    if (budget->expired()) {
      result.timedOut = true;
      return std::move(result);
    }
    if (!maker.IsDone() || maker.HasErrors()) {
      throw std::runtime_error("the bodies could not be compared");
    }
    const TopoDS_Shape common = maker.Shape();
    const double volume = common.IsNull() ? 0.0 : volumeOf(common);
    if (volume <= negligibleVolume(std::min(a.volume(), b.volume()))) {
      return std::move(result);
    }
    result.volume = volume;
    if (keepBody) {
      auto impl = std::make_unique<Solid::Impl>();
      impl->shape = common;
      const int faces = countSubshapes(common, TopAbs_FACE);
      for (int face = 1; face <= faces; ++face) {
        impl->faceNames.push_back("interference#" + std::to_string(face));
      }
      result.body = Solid(std::move(impl));
    }
    return std::move(result);
  });
}

Distance distanceBetween(std::span<const Solid* const> a, std::span<const Solid* const> b) {
  if (a.empty() || b.empty()) {
    throw std::runtime_error("there is no body to measure the distance to");
  }
  return guarded("distance", [&] {
    const auto together = [](std::span<const Solid* const> solids) {
      std::vector<TopoDS_Shape> shapes;
      for (const Solid* solid : solids) {
        shapes.push_back(solid->impl_->shape);
      }
      return shapes.size() == 1 ? shapes.front() : compoundOf(shapes);
    };
    BRepExtrema_DistShapeShape extrema(together(a), together(b));
    if (!extrema.IsDone() || extrema.NbSolution() < 1) {
      throw std::runtime_error("the distance between the bodies could not be measured");
    }
    Distance distance;
    distance.value = extrema.Value();
    distance.a = toArray(extrema.PointOnShape1(1).XYZ());
    distance.b = toArray(extrema.PointOnShape2(1).XYZ());
    return distance;
  });
}

}  // namespace kernel
