// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"
#include "markers.hpp"
#include "kernel/interruption.hpp"

#include <BRep_Tool.hxx>
#include <gp_Pnt2d.hxx>
#include <Geom_Surface.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <ShapeAnalysis_Surface.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <Quantity_Color.hxx>
#include <Quantity_ColorRGBA.hxx>
#include <DESTEP_Parameters.hxx>
#include <STEPCAFControl_Writer.hxx>
#include <StepBasic_Product.hxx>
#include <StepRepr_NextAssemblyUsageOccurrence.hxx>
#include <TCollection_HAsciiString.hxx>
#include <TDataStd_Name.hxx>
#include <TopLoc_Location.hxx>
#include <TopoDS_Compound.hxx>
#include <BRep_Builder.hxx>
#include <TColStd_Array1OfInteger.hxx>
#include <TColStd_HArray1OfReal.hxx>
#include <TDF_Label.hxx>
#include <TDocStd_Document.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopoDS.hxx>
#include <XCAFApp_Application.hxx>
#include <XCAFDoc_ColorTool.hxx>
#include <XCAFDoc_DocumentTool.hxx>
#include <XCAFDoc_ShapeTool.hxx>
#include "stage_timing.hpp"

#include <cstring>
#include <unistd.h>

#include <BRepBuilderAPI_Sewing.hxx>
#include <BRepTools.hxx>
#include <Interface_Static.hxx>
#include <BinTools.hxx>
#include <TopoDS_Iterator.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <BRepOffsetAPI_DraftAngle.hxx>
#include <Geom_Plane.hxx>
#include <BRepLib_FindSurface.hxx>
#include <BRepOffsetAPI_MakeOffsetShape.hxx>
#include <BRepOffsetAPI_MakeThickSolid.hxx>
#include <BRepOffset_MakeOffset.hxx>
#include <BRepPrimAPI_MakePrism.hxx>
#include <Message_ProgressIndicator.hxx>
#include <ShapeBuild_ReShape.hxx>
#include <ShapeExtend_Status.hxx>
#include <ShapeUpgrade_ShapeDivideContinuity.hxx>
#include <ShapeUpgrade_UnifySameDomain.hxx>
#include <TopTools_DataMapOfShapeListOfShape.hxx>
#include <chrono>
#include <Precision.hxx>
#include <Geom2d_Curve.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <BRepLProp_SLProps.hxx>
#include <BRepAlgoAPI_Check.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepClass_FaceClassifier.hxx>
#include <BRepExtrema_DistShapeShape.hxx>
#include <gp_Cylinder.hxx>
#include <gp_Lin.hxx>
#include <map>
#include <BRepPrimAPI_MakeHalfSpace.hxx>
#include <IGESControl_Controller.hxx>
#include <IGESControl_Writer.hxx>
#include <ShapeFix_Shape.hxx>
#include <ShapeFix_Solid.hxx>
#include <Standard_Version.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <Poly_Triangulation.hxx>
#include <ElSLib.hxx>
#include <gp_Ax1.hxx>
#include <gp_Sphere.hxx>

#include <algorithm>
#include <charconv>
#include <cstdint>
#include <bit>
#include <cmath>
#include <cstdio>
#include <mutex>
#include <numbers>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <string_view>
#include <tuple>

namespace kernel {

using namespace detail;

namespace {

// The offset builders work to this tolerance.
constexpr double offsetTolerance = 1e-6;

// Loose faces of an imported file closer than this, in millimetres, are
// joined: exporters write edges to about a micrometre.
constexpr double sewingTolerance = 1e-3;
constexpr std::size_t sewnBesideSolids = 500;

TopoDS_Shape onePiece(const TopoDS_Shape& shape, const char* operation) {
  return soleSolid(shape, std::string("only a body in one piece can be ") + operation);
}

std::filesystem::path scratchFile(const char* extension) {
  static std::atomic<unsigned> counter{0};
  return std::filesystem::temp_directory_path() /
         ("kernel-" + std::to_string(::getpid()) + "-x" + std::to_string(counter++) + extension);
}

std::string contentOf(const std::filesystem::path& file) {
  std::ostringstream content;
  content << std::ifstream(file, std::ios::binary).rdbuf();
  return content.str();
}

}  // namespace

Combined detail::draftedFaces(const Combined& input, const std::vector<TopoDS_Shape>& faces, const gp_Dir& direction,
                              double angle, const gp_Pln& stationary) {
  return draftedFaces(input, faces, direction, std::vector<double>(faces.size(), angle), stationary);
}

Combined detail::draftedFaces(const Combined& input, const std::vector<TopoDS_Shape>& faces, const gp_Dir& direction,
                              const std::vector<double>& angles, const gp_Pln& stationary) {
  return draftedFaces(input, faces, direction, angles, std::vector<gp_Pln>(faces.size(), stationary));
}

Combined detail::draftedFaces(const Combined& input, const std::vector<TopoDS_Shape>& faces, const gp_Dir& direction,
                              const std::vector<double>& angles, const std::vector<gp_Pln>& planes) {
  TopTools_IndexedMapOfShape all;
  TopExp::MapShapes(input.shape, TopAbs_FACE, all);
  const auto nameOf = [&](const TopoDS_Shape& face) {
    const int index = all.FindIndex(face);
    return index > 0 && static_cast<std::size_t>(index) <= input.names.size() ? "the face " + input.names[static_cast<std::size_t>(index) - 1] : std::string("a face");
  };
  // The faces of the body around the shape the library could not recompute, the face itself when it is one.
  const auto around = [&](const TopoDS_Shape& shape) {
    std::vector<std::string> names;
    if (shape.IsNull()) {
      return names;
    }
    if (shape.ShapeType() == TopAbs_FACE) {
      names.push_back(nameOf(shape));
      return names;
    }
    TopTools_IndexedDataMapOfShapeListOfShape owners;
    TopExp::MapShapesAndAncestors(input.shape, shape.ShapeType(), TopAbs_FACE, owners);
    const int index = owners.FindIndex(shape);
    if (index > 0) {
      TopTools_MapOfShape seen;
      for (const TopoDS_Shape& face : owners(index)) {
        if (seen.Add(face)) {
          names.push_back(nameOf(face));
        }
      }
    }
    return names;
  };
  const auto listed = [](const std::vector<std::string>& names) {
    std::string text;
    for (std::size_t k = 0; k < names.size(); ++k) {
      text += (k == 0 ? "" : k + 1 == names.size() ? " and " : ", ") + names[k];
    }
    return text;
  };
  BRepOffsetAPI_DraftAngle maker(input.shape);
  for (std::size_t k = 0; k < faces.size(); ++k) {
    const BRepAdaptor_Surface surface(TopoDS::Face(faces[k]));
    if (surface.GetType() == GeomAbs_Plane && surface.Plane().Axis().Direction().IsParallel(direction, Precision::Angular())) {
      throw std::runtime_error(nameOf(faces[k]) + " is square to the draw direction: only a face along it can be drafted");
    }
    maker.Add(TopoDS::Face(faces[k]), direction, angles[k] * std::numbers::pi / 180.0, planes[k]);
    if (!maker.AddDone()) {
      throw std::runtime_error(nameOf(faces[k]) + " cannot be drafted by this angle from this plane; only planar, cylindrical and conical faces can be drafted");
    }
  }
  maker.Build();
  if (!maker.IsDone()) {
    const Draft_ErrorStatus status = maker.Status();
    const std::vector<std::string> names = around(maker.ProblematicShape());
    if (status == Draft_FaceRecomputation && names.size() == 1) {
      throw std::runtime_error("the draft could not be built with this angle: " + listed(names) +
                               " cannot be tilted so far and still meet its neighbours");
    }
    if (status == Draft_EdgeRecomputation && !names.empty()) {
      throw std::runtime_error("the draft could not be built with this angle: " + listed(names) +
                               " would no longer meet along their edge");
    }
    if (status == Draft_VertexRecomputation && !names.empty()) {
      throw std::runtime_error("the draft could not be built with this angle: " + listed(names) +
                               " would no longer meet at their corner");
    }
    throw std::runtime_error("the draft could not be built with this angle");
  }
  // A draft replaces each face by one face: every face keeps its name.
  Combined output = carried(maker, input.shape, input.names, "");
  if (!BRepCheck_Analyzer(output.shape).IsValid()) {
    throw std::runtime_error("the draft produced an invalid solid");
  }
  return output;
}

Solid Solid::drafted(std::span<const std::uint32_t> faceIds, const Frame& stationaryPlane,
                     const std::array<double, 3>& direction, double angle) const {
  std::vector<std::pair<std::uint32_t, double>> each;
  for (const std::uint32_t id : faceIds) {
    each.emplace_back(id, angle);
  }
  return drafted(each, stationaryPlane, direction);
}

Solid Solid::drafted(std::span<const std::pair<std::uint32_t, double>> faceAngles, const Frame& stationaryPlane,
                     const std::array<double, 3>& direction) const {
  if (faceAngles.empty()) {
    throw std::invalid_argument("a draft needs at least one face");
  }
  for (const auto& [id, angle] : faceAngles) {
    if (!(std::abs(angle) > 1e-9 && std::abs(angle) < 89.0)) {
      throw std::invalid_argument("a draft angle is not zero and lies strictly between -89 and 89 degrees");
    }
  }
  return guarded("draft", [&] {
    requireSolid(impl_->shape, "drafted");
    std::vector<TopoDS_Shape> faces;
    std::vector<double> angles;
    for (const auto& [id, angle] : faceAngles) {
      faces.push_back(faceById(impl_->shape, id));
      angles.push_back(angle);
    }
    auto drafted = draftedFaces({impl_->shape, impl_->faceNames}, faces, toDir(direction), angles, toPln(stationaryPlane));
    auto impl = std::make_unique<Impl>();
    impl->shape = std::move(drafted.shape);
    impl->faceNames = std::move(drafted.names);
    return Solid(std::move(impl));
  });
}

namespace {

// The plane a draft from an edge hinges about: through a straight edge and square to its face, or
// the plane of a curved one; facing along the draw direction, as a stationary plane does.
gp_Pln hingeOf(const TopoDS_Edge& edge, const TopoDS_Face& face, const gp_Dir& pull, const std::string& name) {
  const BRepAdaptor_Curve curve(edge);
  const double middle = (curve.FirstParameter() + curve.LastParameter()) / 2.0;
  gp_Pln plane;
  if (curve.GetType() == GeomAbs_Line) {
    const gp_Pnt2d uv = BRepAdaptor_Curve2d(edge, face).Value(middle);
    gp_Pnt point;
    gp_Vec du;
    gp_Vec dv;
    BRepAdaptor_Surface(face).D1(uv.X(), uv.Y(), point, du, dv);
    const gp_Vec across = gp_Vec(curve.Line().Direction()).Crossed(du.Crossed(dv));
    if (across.Magnitude() < 1e-9) {
      throw std::runtime_error("edge " + name + " has no plane to hinge about");
    }
    plane = gp_Pln(curve.Value(middle), gp_Dir(across));
  } else {
    BRepLib_FindSurface found(edge, 1e-6, Standard_True);
    if (!found.Found()) {
      throw std::runtime_error("edge " + name + " is not planar: a draft from edges hinges about planar edges");
    }
    plane = Handle(Geom_Plane)::DownCast(found.Surface())->Pln().Transformed(found.Location().Transformation());
  }
  if (plane.Axis().Direction().Dot(pull) < 0.0) {
    plane = gp_Pln(plane.Location(), plane.Axis().Direction().Reversed());
  }
  return plane;
}

}  // namespace

Solid Solid::draftedFromEdges(std::span<const std::pair<std::uint32_t, double>> edgeAngles,
                              const std::array<double, 3>& direction) const {
  if (edgeAngles.empty()) {
    throw std::invalid_argument("a draft needs at least one edge");
  }
  for (const auto& [id, angle] : edgeAngles) {
    if (!(std::abs(angle) > 1e-9 && std::abs(angle) < 89.0)) {
      throw std::invalid_argument("a draft angle is not zero and lies strictly between -89 and 89 degrees");
    }
  }
  return guarded("draft", [&] {
    requireSolid(impl_->shape, "drafted");
    const gp_Dir pull = toDir(direction);
    const auto names = edgeNames();
    TopTools_IndexedDataMapOfShapeListOfShape facesOfEdges;
    TopExp::MapShapesAndAncestors(impl_->shape, TopAbs_EDGE, TopAbs_FACE, facesOfEdges);
    Bnd_Box box;
    BRepBndLib::Add(impl_->shape, box);
    const double small = std::sqrt(box.SquareExtent()) * 1e-6;
    std::vector<TopoDS_Shape> faces;
    std::vector<double> angles;
    std::vector<gp_Pln> planes;
    for (const auto& [id, angle] : edgeAngles) {
      const TopoDS_Edge edge = edgeById(impl_->shape, id);
      const std::string& name = names[id - 1];
      const BRepAdaptor_Curve curve(edge);
      const gp_Pnt middle = curve.Value((curve.FirstParameter() + curve.LastParameter()) / 2.0);
      // The face drafted is the one that rises from the edge along the draw direction.
      std::optional<TopoDS_Face> chosen;
      for (const TopoDS_Shape& face : facesOfEdges.FindFromKey(edge)) {
        if (chosen && chosen->IsSame(face)) {
          continue;
        }
        GProp_GProps props;
        BRepGProp::SurfaceProperties(face, props);
        if ((props.CentreOfMass().XYZ() - middle.XYZ()).Dot(pull.XYZ()) > small) {
          if (chosen) {
            throw std::runtime_error("both faces of edge " + name + " rise from it along the draw direction: choose an edge below the face to draft");
          }
          chosen = TopoDS::Face(face);
        }
      }
      if (!chosen) {
        throw std::runtime_error("no face rises from edge " + name + " along the draw direction");
      }
      const gp_Pln plane = hingeOf(edge, *chosen, pull, name);
      const auto known = std::find_if(faces.begin(), faces.end(), [&](const TopoDS_Shape& face) { return face.IsSame(*chosen); });
      if (known != faces.end()) {
        const std::size_t k = static_cast<std::size_t>(known - faces.begin());
        // Edges of one face hinge it together only in one plane and by one angle.
        if (std::abs(angles[k] - angle) > 1e-9 || planes[k].Distance(middle) > 1e-6 ||
            !planes[k].Axis().Direction().IsParallel(plane.Axis().Direction(), 1e-9)) {
          throw std::runtime_error("edge " + name + " hinges a face that another edge hinges in another plane or by another angle");
        }
        continue;
      }
      faces.push_back(*chosen);
      angles.push_back(angle);
      planes.push_back(plane);
    }
    auto drafted = draftedFaces({impl_->shape, impl_->faceNames}, faces, pull, angles, planes);
    auto impl = std::make_unique<Impl>();
    impl->shape = std::move(drafted.shape);
    impl->faceNames = std::move(drafted.names);
    return Solid(std::move(impl));
  });
}

namespace {

// Every way of one shell tried within the limit of an edit, together: on some imported bodies the offset of
// the library ran past a minute and still failed. A request to stop the edit stops it too.
class ShellClock : public Message_ProgressIndicator {
 public:
  ShellClock()
      : end_(std::chrono::steady_clock::now() +
             std::chrono::duration_cast<std::chrono::steady_clock::duration>(std::chrono::duration<double>(editTimeLimitNow()))) {}
  Standard_Boolean UserBreak() override { return interruption::requested() || std::chrono::steady_clock::now() > end_; }

 protected:
  void Show(const Message_ProgressScope&, const Standard_Boolean) override {}

 private:
  std::chrono::steady_clock::time_point end_;
};

// A body a shell starts from, and the faces in it of each face of the body given (none bound: the face itself).
struct ShellBody {
  Combined body;
  TopTools_DataMapOfShapeListOfShape images;

  std::vector<TopoDS_Shape> imagesOf(const TopoDS_Shape& face) const {
    if (!images.IsBound(face)) {
      return {face};
    }
    std::vector<TopoDS_Shape> faces;
    for (const TopoDS_Shape& image : images(face)) {
      faces.push_back(image);
    }
    return faces;
  }
};

// The body with the faces of one surface merged, as an export often leaves a plane cut in pieces, then
// its faces split where their surface is only C0, which the offset refuses outright. The edges of the
// `kept` faces stay, so that a face removed or given its own thickness is not merged into another.
// Nothing when healing changes nothing or breaks the body.
std::optional<ShellBody> healedForShell(const Combined& input, const std::vector<TopoDS_Shape>& kept) {
  ShapeUpgrade_UnifySameDomain unifier(input.shape, true, true, false);
  TopTools_MapOfShape keep;
  for (const TopoDS_Shape& face : kept) {
    for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
      keep.Add(edge.Current());
    }
  }
  unifier.KeepShapes(keep);
  unifier.Build();
  const auto history = unifier.History();
  ShapeUpgrade_ShapeDivideContinuity divider(unifier.Shape());
  const bool divided = divider.Perform() && divider.Status(ShapeExtend_DONE);
  if (!divided && !history->HasModified() && !history->HasRemoved()) {
    return std::nullopt;
  }
  ShellBody healed;
  healed.body.shape = divided ? divider.Result() : unifier.Shape();
  if (solidsOf(healed.body.shape).size() != 1 || !BRepCheck_Analyzer(healed.body.shape).IsValid()) {
    return std::nullopt;
  }
  TopTools_IndexedMapOfShape before;
  TopExp::MapShapes(input.shape, TopAbs_FACE, before);
  TopTools_IndexedMapOfShape after;
  TopExp::MapShapes(healed.body.shape, TopAbs_FACE, after);
  healed.body.names.assign(static_cast<std::size_t>(after.Extent()), std::string());
  for (int id = 1; id <= before.Extent(); ++id) {
    if (history->IsRemoved(before(id))) {
      continue;
    }
    const TopTools_ListOfShape& merged = history->Modified(before(id));
    TopTools_ListOfShape images;
    TopTools_ListOfShape sources = merged;
    if (sources.IsEmpty()) {
      sources.Append(before(id));
    }
    for (const TopoDS_Shape& face : sources) {
      const TopoDS_Shape split = divided ? divider.GetContext()->Value(face) : face;
      for (TopExp_Explorer piece(split, TopAbs_FACE); piece.More(); piece.Next()) {
        const int target = after.FindIndex(piece.Current());
        if (target > 0) {
          images.Append(after(target));
          // Of the faces merged into one, the first in the body's order names it.
          auto& name = healed.body.names[static_cast<std::size_t>(target) - 1];
          if (name.empty()) {
            name = input.names[static_cast<std::size_t>(id) - 1];
          }
        }
      }
    }
    healed.images.Bind(before(id), images);
  }
  // A face rebuilt twice (split, then cut again by the split of a neighbour) is not followed to its last
  // pieces: a face left without a name, or a face removed or given its own thickness whose pieces do not
  // cover it, and the healed body is not used.
  if (std::any_of(healed.body.names.begin(), healed.body.names.end(), [](const std::string& name) { return name.empty(); })) {
    return std::nullopt;
  }
  const auto areaOf = [](const TopoDS_Shape& face) {
    GProp_GProps props;
    BRepGProp::SurfaceProperties(face, props);
    return props.Mass();
  };
  for (const TopoDS_Shape& face : kept) {
    double covered = 0.0;
    for (const TopoDS_Shape& piece : healed.imagesOf(face)) {
      covered += areaOf(piece);
    }
    if (std::abs(covered - areaOf(face)) > 1e-6 * std::max(areaOf(face), 1.0)) {
      return std::nullopt;
    }
  }
  return healed;
}

// The normal of a face pointing out of its body at a fraction of one of its edges, the middle by default.
bool normalAlong(const TopoDS_Edge& edge, const TopoDS_Face& face, gp_Dir& normal, double at = 0.5) {
  double first = 0;
  double last = 0;
  const Handle(Geom2d_Curve) curve = BRep_Tool::CurveOnSurface(edge, face, first, last);
  if (curve.IsNull()) {
    return false;
  }
  const gp_Pnt2d uv = curve->Value(first + (last - first) * at);
  BRepLProp_SLProps props(BRepAdaptor_Surface(face), uv.X(), uv.Y(), 1, Precision::Confusion());
  if (!props.IsNormalDefined()) {
    return false;
  }
  normal = face.Orientation() == TopAbs_REVERSED ? props.Normal().Reversed() : props.Normal();
  return true;
}

// Whether every face around these planar faces meets them square, and none of them meets another:
// then an opening cut straight through the face from the inner skin is the wall the offset would give.
bool openedSquare(const TopoDS_Shape& body, const std::vector<TopoDS_Shape>& removed) {
  TopTools_IndexedDataMapOfShapeListOfShape owners;
  TopExp::MapShapesAndAncestors(body, TopAbs_EDGE, TopAbs_FACE, owners);
  TopTools_MapOfShape opened;
  for (const TopoDS_Shape& face : removed) {
    if (BRepAdaptor_Surface(TopoDS::Face(face)).GetType() != GeomAbs_Plane) {
      return false;
    }
    opened.Add(face);
  }
  for (const TopoDS_Shape& face : removed) {
    for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
      if (BRep_Tool::Degenerated(TopoDS::Edge(edge.Current())) || !owners.Contains(edge.Current())) {
        continue;
      }
      for (const TopoDS_Shape& other : owners.FindFromKey(edge.Current())) {
        if (other.IsSame(face)) {
          continue;
        }
        if (opened.Contains(other)) {
          return false;
        }
        // At stations along the edge: a twisted or variably drafted neighbour can be square at its middle only.
        for (const double at : {0.05, 0.25, 0.5, 0.75, 0.95}) {
          gp_Dir a;
          gp_Dir b;
          if (!normalAlong(TopoDS::Edge(edge.Current()), TopoDS::Face(face), a, at) ||
              !normalAlong(TopoDS::Edge(edge.Current()), TopoDS::Face(other), b, at) || std::abs(a.Dot(b)) > 1e-3) {
            return false;
          }
        }
      }
    }
  }
  return true;
}

// Whether every edge between two faces of `shape` joins them tangentially, within a degree, at its middle.
bool tangentEverywhere(const TopoDS_Shape& shape) {
  TopTools_IndexedDataMapOfShapeListOfShape owners;
  TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, owners);
  for (int k = 1; k <= owners.Extent(); ++k) {
    const TopoDS_Edge& edge = TopoDS::Edge(owners.FindKey(k));
    const TopTools_ListOfShape& faces = owners(k);
    if (faces.Extent() != 2 || faces.First().IsSame(faces.Last()) || BRep_Tool::Degenerated(edge)) {
      continue;
    }
    gp_Dir a;
    gp_Dir b;
    if (!normalAlong(edge, TopoDS::Face(faces.First()), a) || !normalAlong(edge, TopoDS::Face(faces.Last()), b) || a.Angle(b) > std::numbers::pi / 180) {
      return false;
    }
  }
  return true;
}

// A point inside a face for each of the stations of a grid of `n` by `n` over its parameters that falls inside it.
std::vector<gp_Pnt> pointsInside(const TopoDS_Face& face, int n) {
  double u0 = 0;
  double u1 = 0;
  double v0 = 0;
  double v1 = 0;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  const BRepAdaptor_Surface surface(face);
  std::vector<gp_Pnt> points;
  for (int i = 0; i < n; ++i) {
    for (int j = 0; j < n; ++j) {
      const gp_Pnt2d uv(u0 + (u1 - u0) * (2 * i + 1) / (2.0 * n), v0 + (v1 - v0) * (2 * j + 1) / (2.0 * n));
      if (BRepClass_FaceClassifier(face, uv, 1e-7).State() == TopAbs_IN) {
        points.push_back(surface.Value(uv.X(), uv.Y()));
      }
    }
  }
  return points;
}

// Whether a point lies within 1e-5 of the surface of a face, unbounded, when it is a plane or a cylinder: the
// sides of the prisms of a skin. A projection would bring in a destructor the analyser reads as a double free.
bool onSurfaceOf(const gp_Pnt& point, const TopoDS_Face& face) {
  const BRepAdaptor_Surface surface(face, false);
  if (surface.GetType() == GeomAbs_Plane) {
    return surface.Plane().Distance(point) < 1e-5;
  }
  if (surface.GetType() == GeomAbs_Cylinder) {
    const gp_Cylinder cylinder = surface.Cylinder();
    return std::abs(gp_Lin(cylinder.Axis()).Distance(point) - cylinder.Radius()) < 1e-5;
  }
  return false;
}

// A face kept whose offset would turn inside out: on the side the offset goes, it curves with a radius no
// larger than its thickness, sampled on a grid of its parameters. Planes never do.
struct Collapse {
  TopoDS_Shape face;
  double radius = 0.0;
  double thickness = 0.0;
};

std::optional<Collapse> collapsing(const TopoDS_Shape& body, const TopTools_MapOfShape& removed, double thickness,
                                   const std::vector<std::pair<TopoDS_Shape, double>>& thicker, bool outward) {
  std::optional<Collapse> worst;
  for (TopExp_Explorer explorer(body, TopAbs_FACE); explorer.More(); explorer.Next()) {
    const TopoDS_Face& face = TopoDS::Face(explorer.Current());
    if (removed.Contains(face)) {
      continue;
    }
    const BRepAdaptor_Surface surface(face);
    if (surface.GetType() == GeomAbs_Plane) {
      continue;
    }
    double own = thickness;
    for (const auto& [other, value] : thicker) {
      if (other.IsSame(face)) {
        own = std::abs(value);
      }
    }
    double u0 = 0;
    double u1 = 0;
    double v0 = 0;
    double v1 = 0;
    BRepTools::UVBounds(face, u0, u1, v0, v1);
    // The curvatures of the library are signed against the normal of the surface; a reversed face points
    // out of the body the other way. Negative against the outward normal: convex, its centre inside.
    const double sense = face.Orientation() == TopAbs_REVERSED ? -1.0 : 1.0;
    constexpr int n = 5;
    for (int i = 0; i < n; ++i) {
      for (int j = 0; j < n; ++j) {
        const gp_Pnt2d uv(u0 + (u1 - u0) * (2 * i + 1) / (2.0 * n), v0 + (v1 - v0) * (2 * j + 1) / (2.0 * n));
        if (BRepClass_FaceClassifier(face, uv, 1e-7).State() != TopAbs_IN) {
          continue;
        }
        BRepLProp_SLProps props(surface, uv.X(), uv.Y(), 2, Precision::Confusion());
        if (!props.IsNormalDefined() || !props.IsCurvatureDefined()) {
          continue;
        }
        const double low = std::min(sense * props.MinCurvature(), sense * props.MaxCurvature());
        const double high = std::max(sense * props.MinCurvature(), sense * props.MaxCurvature());
        const double bend = outward ? high : -low;
        if (!(bend > 0.0)) {
          continue;
        }
        const double radius = 1.0 / bend;
        if (radius <= own * (1.0 + 1e-9) && (!worst || radius / own < worst->radius / worst->thickness)) {
          worst = Collapse{face, radius, own};
        }
      }
    }
  }
  return worst;
}

}  // namespace

namespace detail {

bool squareOpening(const TopoDS_Shape& body, const std::vector<TopoDS_Shape>& removed) { return openedSquare(body, removed); }

bool wallAsAsked(const TopoDS_Shape& body, const std::vector<std::pair<TopoDS_Shape, double>>& kept, const TopoDS_Shape& result) {
  if (kept.empty()) {
    return true;
  }
  double thinnest = Precision::Infinite();
  for (const auto& [face, thickness] : kept) {
    thinnest = std::min(thinnest, thickness);
  }
  BRep_Builder builder;
  TopoDS_Compound skin;
  builder.MakeCompound(skin);
  // Faces, not solids: the distance from a point inside a solid to it is nought.
  const auto facesIn = [&builder](const TopoDS_Shape& shape) {
    TopoDS_Compound faces;
    builder.MakeCompound(faces);
    for (TopExp_Explorer face(shape, TopAbs_FACE); face.More(); face.Next()) {
      builder.Add(faces, face.Current());
    }
    return faces;
  };
  const TopoDS_Compound outside = facesIn(body);
  const TopoDS_Compound boundary = facesIn(result);
  const auto distance = [](const TopoDS_Shape& from, const TopoDS_Shape& to) {
    BRepExtrema_DistShapeShape measure(from, to);
    return measure.IsDone() ? measure.Value() : Precision::Infinite();
  };
  bool any = false;
  // The skin: the faces of the result off every surface of the body, the rims lying in the faces removed.
  for (TopExp_Explorer face(result, TopAbs_FACE); face.More(); face.Next()) {
    const auto points = pointsInside(TopoDS::Face(face.Current()), 3);
    if (points.empty()) {
      continue;
    }
    if (distance(BRepBuilderAPI_MakeVertex(points.front()).Vertex(), outside) > 0.25 * thinnest) {
      builder.Add(skin, face.Current());
      any = true;
    }
  }
  if (!any) {
    return false;
  }
  for (const auto& [face, thickness] : kept) {
    double nearest = Precision::Infinite();
    for (const gp_Pnt& point : pointsInside(TopoDS::Face(face), 3)) {
      const TopoDS_Vertex vertex = BRepBuilderAPI_MakeVertex(point).Vertex();
      // A face kept that the result lost there, a wall gone.
      if (distance(vertex, boundary) > 0.1 * thickness) {
        return false;
      }
      nearest = std::min(nearest, distance(vertex, skin));
    }
    // The nearest point: near a convex edge the skin is farther than the thickness, inside the face never.
    if (nearest < Precision::Infinite() && std::abs(nearest - thickness) > 0.05 * thickness) {
      return false;
    }
  }
  return true;
}

}  // namespace detail

namespace {

// The two faces kept that face each other on the side the walls go, nearer than twice their thickness: their
// walls would cross there. Faces sharing a vertex touch by construction and are not compared. The pairs are
// all measured, so a body of many faces is not searched.
std::optional<std::pair<TopoDS_Shape, TopoDS_Shape>> crossingFaces(const TopoDS_Shape& solid, const TopTools_MapOfShape& removed,
                                                                    double thickness, bool outward) {
  constexpr int searched = 120;
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(solid, TopAbs_FACE, faces);
  if (faces.Extent() > searched) {
    return std::nullopt;
  }
  std::vector<TopTools_IndexedMapOfShape> corners(static_cast<std::size_t>(faces.Extent()));
  for (int id = 1; id <= faces.Extent(); ++id) {
    TopExp::MapShapes(faces(id), TopAbs_VERTEX, corners[static_cast<std::size_t>(id) - 1]);
  }
  const auto touching = [&](int one, int other) {
    const auto& mine = corners[static_cast<std::size_t>(one) - 1];
    const auto& theirs = corners[static_cast<std::size_t>(other) - 1];
    for (int k = 1; k <= mine.Extent(); ++k) {
      if (theirs.Contains(mine(k))) {
        return true;
      }
    }
    return false;
  };
  // The other point lies on the side of `face` the wall goes to; the extrema may sit on an edge or a vertex,
  // so the normal is read where the point projects on the surface.
  const auto towardWall = [&](const TopoDS_Face& face, const gp_Pnt& here, const gp_Pnt& there) {
    const Handle(ShapeAnalysis_Surface) analysis = new ShapeAnalysis_Surface(BRep_Tool::Surface(face));
    const gp_Pnt2d uv = analysis->ValueOfUV(here, Precision::Confusion());
    BRepLProp_SLProps props(BRepAdaptor_Surface(face), uv.X(), uv.Y(), 1, Precision::Confusion());
    if (!props.IsNormalDefined()) {
      return true;
    }
    gp_Dir normal = props.Normal();
    if (face.Orientation() == TopAbs_REVERSED) {
      normal.Reverse();
    }
    const double along = gp_Vec(here, there).Dot(gp_Vec(normal));
    return outward ? along > 0.0 : along < 0.0;
  };
  std::optional<std::pair<TopoDS_Shape, TopoDS_Shape>> found;
  double nearest = 2.0 * thickness - Precision::Confusion();
  for (int one = 1; one <= faces.Extent(); ++one) {
    for (int other = one + 1; other <= faces.Extent(); ++other) {
      if (removed.Contains(faces(one)) || removed.Contains(faces(other)) || touching(one, other)) {
        continue;
      }
      BRepExtrema_DistShapeShape distance(faces(one), faces(other));
      if (!distance.IsDone() || distance.NbSolution() == 0 || distance.Value() >= nearest) {
        continue;
      }
      bool facing = distance.Value() <= Precision::Confusion();
      for (int k = 1; k <= distance.NbSolution() && !facing; ++k) {
        const gp_Pnt p1 = distance.PointOnShape1(k);
        const gp_Pnt p2 = distance.PointOnShape2(k);
        facing = towardWall(TopoDS::Face(faces(one)), p1, p2) && towardWall(TopoDS::Face(faces(other)), p2, p1);
      }
      if (facing) {
        nearest = distance.Value();
        found = std::pair{faces(one), faces(other)};
      }
    }
  }
  return found;
}

}  // namespace

Solid Solid::shelled(std::span<const std::uint32_t> removedFaceIds, double thickness, bool outward,
                     const std::string& namePrefix,
                     std::span<const std::pair<std::uint32_t, double>> alternate) const {
  if (!(thickness > 0.0)) {
    throw std::invalid_argument("the thickness of a shell must be strictly positive");
  }
  for (const auto& [id, value] : alternate) {
    if (!(value > 0.0)) {
      throw std::invalid_argument("an alternate thickness of a shell must be strictly positive");
    }
    if (std::find(removedFaceIds.begin(), removedFaceIds.end(), id) != removedFaceIds.end()) {
      throw std::invalid_argument("a face removed by the shell cannot have an alternate thickness");
    }
  }
  const auto setAlternates = [&](BRepOffset_MakeOffset& maker) {
    for (const auto& [id, value] : alternate) {
      maker.SetOffsetOnFace(faceById(impl_->shape, id), outward ? value : -value);
    }
  };
  if (sheet()) {
    throw std::runtime_error("a sheet body cannot be shelled: it encloses no volume");
  }
  const double offset = outward ? thickness : -thickness;
  if (removedFaceIds.empty()) {
    // Closed: the offset of the whole body is one of the two skins of the wall.
    auto skin = guarded("shell", [&] {
      const TopoDS_Shape solid = onePiece(impl_->shape, "shelled");
      BRepOffset_MakeOffset maker;
      maker.Initialize(solid, offset, offsetTolerance, BRepOffset_Skin, false, false, GeomAbs_Intersection);
      setAlternates(maker);
      maker.MakeOffsetShape();
      if (!maker.IsDone() || maker.Shape().IsNull() || solidsOf(maker.Shape()).empty()) {
        throw std::runtime_error("the body could not be shelled with this thickness");
      }
      auto impl = std::make_unique<Impl>();
      impl->shape = maker.Shape();
      FaceNaming naming;
      TopTools_IndexedMapOfShape faces;
      TopExp::MapShapes(solid, TopAbs_FACE, faces);
      TopTools_IndexedMapOfShape all;
      TopExp::MapShapes(impl_->shape, TopAbs_FACE, all);
      for (int id = 1; id <= faces.Extent(); ++id) {
        naming.bind(facesOf(maker.Generated(faces(id))),
                    namePrefix + ":offset:" + impl_->faceNames[static_cast<std::size_t>(all.FindIndex(faces(id))) - 1]);
      }
      impl->faceNames = naming.inOrder(impl->shape, namePrefix + ":");
      return Solid(std::move(impl));
    });
    try {
      return outward ? skin.subtracted(*this) : subtracted(skin);
    } catch (const std::runtime_error&) {
      throw std::runtime_error("the body could not be shelled with this thickness");
    }
  }
  return guarded("shell", [&] {
    const TopoDS_Shape solid = onePiece(impl_->shape, "shelled");
    TopTools_IndexedMapOfShape all;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, all);
    std::vector<TopoDS_Shape> closing;
    TopTools_MapOfShape removed;
    for (const std::uint32_t id : removedFaceIds) {
      const TopoDS_Face face = faceById(impl_->shape, id);
      if (removed.Add(face)) {
        closing.push_back(face);
      }
    }
    if (removed.Extent() == all.Extent()) {
      throw std::invalid_argument("removing every face leaves nothing to shell");
    }
    std::vector<std::pair<TopoDS_Shape, double>> thicker;
    std::vector<TopoDS_Shape> kept = closing;
    for (const auto& [id, value] : alternate) {
      thicker.emplace_back(faceById(impl_->shape, id), outward ? value : -value);
      kept.push_back(thicker.back().first);
    }
    ShellBody given;
    given.body.shape = solid;
    {
      TopTools_IndexedMapOfShape faces;
      TopExp::MapShapes(solid, TopAbs_FACE, faces);
      for (int id = 1; id <= faces.Extent(); ++id) {
        given.body.names.push_back(impl_->faceNames[static_cast<std::size_t>(all.FindIndex(faces(id))) - 1]);
      }
    }
    const double before = volumeOf(solid);
    const Handle(ShellClock) clock = new ShellClock;
    const bool smooth = tangentEverywhere(solid);
    bool crossed = false;
    const std::string rim = namePrefix + ":rim:";
    const std::string wall = namePrefix + ":offset:";
    const std::string band = namePrefix + ":band:";
    // The thick solid can hand back the body as given, valid, its volume off by rounding: a wall moves
    // more than a ten-thousandth of it.
    const auto plausible = [&](const TopoDS_Shape& shape) {
      const double after = volumeOf(shape);
      return !solidsOf(shape).empty() && after > negligibleVolume(before) && (outward || after < before) &&
             std::abs(after - before) > 1e-4 * before && BRepCheck_Analyzer(shape).IsValid();
    };
    const auto nameIn = [](const ShellBody& start) {
      return [&start](const TopoDS_Shape& face) {
        TopTools_IndexedMapOfShape faces;
        TopExp::MapShapes(start.body.shape, TopAbs_FACE, faces);
        return start.body.names[static_cast<std::size_t>(faces.FindIndex(face)) - 1];
      };
    };

    // The thick solid of the library: walls computed against the neighbours of each face, or against
    // every face (`intersection`), joined sharp or by arcs.
    const auto thick = [&](const ShellBody& start, int number, bool intersection, GeomAbs_JoinType join) -> std::optional<Combined> {
      if (clock->UserBreak()) {
        return std::nullopt;
      }
      BRepOffset_MakeOffset maker;
      maker.Initialize(start.body.shape, offset, offsetTolerance, BRepOffset_Skin, intersection, false, join);
      TopTools_MapOfShape opened;
      for (const TopoDS_Shape& face : closing) {
        for (const TopoDS_Shape& image : start.imagesOf(face)) {
          if (opened.Add(image)) {
            maker.AddFace(TopoDS::Face(image));
          }
        }
      }
      if (opened.IsEmpty()) {
        return std::nullopt;
      }
      for (const auto& [face, value] : thicker) {
        for (const TopoDS_Shape& image : start.imagesOf(face)) {
          maker.SetOffsetOnFace(TopoDS::Face(image), value);
        }
      }
      try {
        maker.MakeThickSolid(clock->Start());
      } catch (const Standard_Failure&) {
        return std::nullopt;
      }
      if (!maker.IsDone() || maker.Shape().IsNull()) {
        return std::nullopt;
      }
      if (!plausible(maker.Shape())) {
        crossed = true;
        return std::nullopt;
      }
      FaceNaming naming;
      TopTools_IndexedMapOfShape faces;
      TopExp::MapShapes(start.body.shape, TopAbs_FACE, faces);
      for (int id = 1; id <= faces.Extent(); ++id) {
        const std::string& name = start.body.names[static_cast<std::size_t>(id) - 1];
        if (opened.Contains(faces(id))) {
          naming.bind(facesOf(maker.Modified(faces(id))), rim + name);
        } else {
          naming.bind({faces(id)}, name);
          naming.bind(facesOf(maker.Generated(faces(id))), wall + name);
        }
      }
      detail::lastShellWay = number;
      return Combined{maker.Shape(), naming.inOrder(maker.Shape(), namePrefix + ":")};
    };

    // Each face offset alone and the open edges walled: it fits a body whose faces all meet
    // tangentially, as a box blended on every edge, where the joins the other ways compute degenerate.
    const auto simple = [&](int number) -> std::optional<Combined> {
      if (clock->UserBreak()) {
        return std::nullopt;
      }
      BRepOffsetAPI_MakeThickSolid maker;
      BRep_Builder builder;
      TopoDS_Shell open;
      builder.MakeShell(open);
      for (TopExp_Explorer face(solid, TopAbs_FACE); face.More(); face.Next()) {
        if (!removed.Contains(face.Current())) {
          builder.Add(open, face.Current());
        }
      }
      try {
        maker.MakeThickSolidBySimple(open, offset);
      } catch (const Standard_Failure&) {
        return std::nullopt;
      }
      if (!maker.IsDone() || maker.Shape().IsNull()) {
        return std::nullopt;
      }
      // Each face moved alone: nothing but this check stops two walls from passing through each other.
      if (solidsOf(maker.Shape()).size() != 1 || !plausible(maker.Shape()) || !BRepAlgoAPI_Check(maker.Shape()).IsValid()) {
        crossed = true;
        return std::nullopt;
      }
      FaceNaming naming;
      for (int id = 1; id <= all.Extent(); ++id) {
        const std::string& name = impl_->faceNames[static_cast<std::size_t>(id) - 1];
        if (removed.Contains(all(id))) {
          for (TopExp_Explorer edge(all(id), TopAbs_EDGE); edge.More(); edge.Next()) {
            naming.bind(facesOf(maker.Generated(edge.Current())), rim + name);
          }
        } else {
          const auto stays = facesOf(maker.Modified(all(id)));
          naming.bind(stays.empty() ? std::vector<TopoDS_Shape>{all(id)} : stays, name);
          naming.bind(facesOf(maker.Generated(all(id))), wall + name);
        }
      }
      detail::lastShellWay = number;
      return Combined{maker.Shape(), naming.inOrder(maker.Shape(), namePrefix + ":")};
    };

    // The closed inner skin taken out of the body, then the opening cut straight through each removed
    // face from the skin: two booleans in place of the thick solid of the library, which fails on many
    // imported bodies whose closed offset it computes. Inward only, through planar faces met square.
    // `inPlace`: the faces removed stay where they are in the skin, which then reaches them as the walls of the
    // thick solid do, at any angle and on any surface, and one boolean opens the body; `complete` computes
    // that skin by intersecting every face, which lets a face whose offset vanishes drop out.
    const auto hollowed = [&](const ShellBody& start, int number, GeomAbs_JoinType join, bool inPlace = false,
                              bool complete = false) -> std::optional<Combined> {
      std::vector<TopoDS_Shape> opened;
      for (const TopoDS_Shape& face : closing) {
        for (const TopoDS_Shape& image : start.imagesOf(face)) {
          opened.push_back(image);
        }
      }
      if (opened.empty() || outward || clock->UserBreak() || (!inPlace && (!thicker.empty() || !openedSquare(start.body.shape, opened)))) {
        return std::nullopt;
      }
      const auto named = nameIn(start);
      BRepOffset_MakeOffset maker;
      maker.Initialize(start.body.shape, offset, offsetTolerance, BRepOffset_Skin, complete, false, join);
      if (inPlace) {
        for (const TopoDS_Shape& face : opened) {
          maker.SetOffsetOnFace(TopoDS::Face(face), 0.0);
        }
        for (const auto& [face, value] : thicker) {
          for (const TopoDS_Shape& image : start.imagesOf(face)) {
            maker.SetOffsetOnFace(TopoDS::Face(image), value);
          }
        }
      }
      try {
        maker.MakeOffsetShape(clock->Start());
      } catch (const Standard_Failure&) {
        return std::nullopt;
      }
      if (!maker.IsDone() || maker.Shape().IsNull()) {
        return std::nullopt;
      }
      const auto skins = solidsOf(maker.Shape());
      const double whole = volumeOf(start.body.shape);
      const double inner = skins.size() == 1 ? volumeOf(skins.front()) : 0.0;
      if (!(inner > negligibleVolume(whole)) || inner >= whole || !BRepCheck_Analyzer(skins.front()).IsValid()) {
        crossed = true;
        return std::nullopt;
      }
      auto skin = std::make_unique<Impl>();
      skin->shape = skins.front();
      {
        FaceNaming naming;
        TopTools_IndexedMapOfShape faces;
        TopExp::MapShapes(start.body.shape, TopAbs_FACE, faces);
        for (int id = 1; id <= faces.Extent(); ++id) {
          naming.bind(facesOf(maker.Generated(faces(id))), wall + start.body.names[static_cast<std::size_t>(id) - 1]);
        }
        skin->faceNames = naming.inOrder(skin->shape, namePrefix + ":");
      }
      std::vector<Solid> cutters;
      std::set<std::string> openedNames;
      for (const TopoDS_Shape& face : inPlace ? std::vector<TopoDS_Shape>{} : opened) {
        openedNames.insert(named(face));
        const auto inside = facesOf(maker.Generated(face));
        gp_Dir normal;
        const TopExp_Explorer edge(face, TopAbs_EDGE);
        if (inside.size() != 1 || !edge.More() || !normalAlong(TopoDS::Edge(edge.Current()), TopoDS::Face(face), normal)) {
          return std::nullopt;
        }
        // Exactly to the plane of the face: past it, the cut would notch the neighbours that go on beyond its edges.
        BRepPrimAPI_MakePrism prism(inside.front(), gp_Vec(normal) * thickness);
        auto cutter = std::make_unique<Impl>();
        cutter->shape = prism.Shape();
        if (volumeOf(cutter->shape) < 0.0) {
          cutter->shape.Reverse();
        }
        cutter->faceNames.assign(static_cast<std::size_t>(countSubshapes(cutter->shape, TopAbs_FACE)), band + named(face));
        cutters.push_back(Solid(std::move(cutter)));
      }
      std::optional<Solid> result;
      if (clock->UserBreak()) {
        return std::nullopt;
      }
      try {
        auto body = std::make_unique<Impl>();
        body->shape = start.body.shape;
        body->faceNames = start.body.names;
        result = Solid(std::move(body)).subtracted(Solid(std::move(skin)));
        // The skin wholly inside the body, or a wall would cross another. In place, the skin reaches the
        // faces removed and the wall is measured once made.
        if (!inPlace && std::abs(volumeOf(result->impl_->shape) - (whole - inner)) > 1e-5 * whole) {
          crossed = true;
          return std::nullopt;
        }
        for (const Solid& cutter : cutters) {
          result = result->subtracted(cutter);
        }
      } catch (const GeometryFault&) {
        // A fault leaves the library's state unknown: the shell is refused as any operation after one.
        throw;
      } catch (const std::runtime_error&) {
        return std::nullopt;
      }
      if (clock->UserBreak()) {
        return std::nullopt;
      }
      Combined out{result->impl_->shape, result->impl_->faceNames};
      if (solidsOf(out.shape).size() != 1 || !plausible(out.shape)) {
        crossed = true;
        return std::nullopt;
      }
      if (inPlace) {
        // A skin that did not break through a face removed left a closed void behind it.
        if (countSubshapes(out.shape, TopAbs_SHELL) != 1) {
          return std::nullopt;
        }
        for (const TopoDS_Shape& face : opened) {
          openedNames.insert(named(face));
        }
      }
      // Each band of a cut continues a wall of the skin, mostly in its surface: merged into it, the wall
      // reaches the opening in one face as the thick solid gives it. Faces away from the bands stay as they are.
      TopTools_IndexedMapOfShape faces;
      TopExp::MapShapes(out.shape, TopAbs_FACE, faces);
      TopTools_IndexedDataMapOfShapeListOfShape owners;
      TopExp::MapShapesAndAncestors(out.shape, TopAbs_EDGE, TopAbs_FACE, owners);
      TopTools_MapOfShape free;
      for (int id = 1; id <= faces.Extent() && !cutters.empty(); ++id) {
        if (!out.names[static_cast<std::size_t>(id) - 1].starts_with(band)) {
          continue;
        }
        for (TopExp_Explorer edge(faces(id), TopAbs_EDGE); edge.More(); edge.Next()) {
          for (const TopoDS_Shape& next : owners.FindFromKey(edge.Current())) {
            for (TopExp_Explorer near(next, TopAbs_EDGE); near.More(); near.Next()) {
              free.Add(near.Current());
            }
          }
        }
      }
      TopTools_MapOfShape keep;
      for (int id = 1; id <= owners.Extent(); ++id) {
        if (!free.Contains(owners.FindKey(id))) {
          keep.Add(owners.FindKey(id));
        }
      }
      ShapeUpgrade_UnifySameDomain unifier(out.shape, true, true, false);
      unifier.KeepShapes(keep);
      if (!cutters.empty()) {
        unifier.Build();
      }
      if (!cutters.empty() && BRepCheck_Analyzer(unifier.Shape()).IsValid() && solidsOf(unifier.Shape()).size() == 1) {
        const auto history = unifier.History();
        TopTools_IndexedMapOfShape after;
        TopExp::MapShapes(unifier.Shape(), TopAbs_FACE, after);
        std::vector<std::string> names(static_cast<std::size_t>(after.Extent()));
        for (int id = 1; id <= faces.Extent(); ++id) {
          const TopTools_ListOfShape& modified = history->Modified(faces(id));
          const int target = after.FindIndex(modified.IsEmpty() ? faces(id) : modified.First());
          const std::string& name = out.names[static_cast<std::size_t>(id) - 1];
          if (target > 0) {
            std::string& chosen = names[static_cast<std::size_t>(target) - 1];
            if (chosen.empty() || (chosen.starts_with(band) && !name.starts_with(band))) {
              chosen = name;
            }
          }
        }
        out = Combined{unifier.Shape(), std::move(names)};
      }
      for (std::string& name : out.names) {
        if (openedNames.contains(name)) {
          name.insert(0, rim);
        }
      }
      // A band left apart lies on the surface of the wall it continues, which the thick solid gives as one
      // face up to the opening, or of the face removed: named after either, a reference to it does not depend
      // on the way taken.
      {
        TopTools_IndexedMapOfShape now;
        TopExp::MapShapes(out.shape, TopAbs_FACE, now);
        TopTools_IndexedDataMapOfShapeListOfShape around;
        TopExp::MapShapesAndAncestors(out.shape, TopAbs_EDGE, TopAbs_FACE, around);
        std::map<std::string, std::vector<TopoDS_Shape>> continued;
        FaceNaming naming;
        for (int id = 1; id <= now.Extent(); ++id) {
          const std::string& name = out.names[static_cast<std::size_t>(id) - 1];
          const auto points = name.starts_with(band) ? pointsInside(TopoDS::Face(now(id)), 3) : std::vector<gp_Pnt>{};
          std::optional<std::string> along;
          for (TopExp_Explorer edge(now(id), TopAbs_EDGE); edge.More() && !points.empty() && !along; edge.Next()) {
            for (const TopoDS_Shape& next : around.FindFromKey(edge.Current())) {
              const std::string& other = out.names[static_cast<std::size_t>(now.FindIndex(next)) - 1];
              if (other.starts_with(wall) && onSurfaceOf(points.front(), TopoDS::Face(next))) {
                along = other;
                break;
              }
            }
          }
          // A cap of a prism in the plane of its face, where a neighbour goes on past the opening: rim, as the
          // thick solid names what it keeps of a face removed.
          for (const TopoDS_Shape& face : opened) {
            if (!points.empty() && !along && onSurfaceOf(points.front(), TopoDS::Face(face))) {
              along = rim + named(face);
            }
          }
          if (along) {
            continued[*along].push_back(now(id));
          }
        }
        for (int id = 1; id <= now.Extent(); ++id) {
          const auto group = continued.find(out.names[static_cast<std::size_t>(id) - 1]);
          if (group != continued.end()) {
            group->second.push_back(now(id));
          }
        }
        // The pieces of a wall first: a face bound keeps its first name.
        for (const auto& [name, pieces] : continued) {
          naming.bind(pieces, name);
        }
        for (int id = 1; id <= now.Extent(); ++id) {
          naming.bind({now(id)}, out.names[static_cast<std::size_t>(id) - 1]);
        }
        if (!continued.empty()) {
          out.names = naming.inOrder(out.shape, namePrefix + ":");
        }
      }
      detail::lastShellWay = number;
      return out;
    };

    // A fallback that the library throws out of is one more way that failed, not a refusal of the shell.
    const auto safely = [](auto&& way) -> std::optional<Combined> {
      try {
        return way();
      } catch (const Standard_Failure&) {
        return std::nullopt;
      }
    };
    // An arc fallback is taken only with the wall as thick as asked behind every face kept: on a machined
    // block shelled by 1 the arcs came out valid with a third of the wall missing.
    const auto walled = [&](std::optional<Combined> made) -> std::optional<Combined> {
      if (!made) {
        return made;
      }
      std::vector<std::pair<TopoDS_Shape, double>> asked;
      for (TopExp_Explorer face(solid, TopAbs_FACE); face.More(); face.Next()) {
        if (removed.Contains(face.Current())) {
          continue;
        }
        double own = thickness;
        for (const auto& [other, value] : thicker) {
          if (other.IsSame(face.Current())) {
            own = std::abs(value);
          }
        }
        asked.emplace_back(face.Current(), own);
      }
      if (!detail::wallAsAsked(solid, asked, made->shape)) {
        crossed = true;
        detail::lastShellWay = -1;
        return std::nullopt;
      }
      return made;
    };
    // A face kept that the offset turns inside out: only the library's own ways can let it drop out, every
    // other way builds its skin from it or measures the wall behind it. Those tried, the shell is refused
    // naming the face, instead of running the fallbacks into the time limit.
    const std::optional<Collapse> collapse = collapsing(solid, removed, thickness, thicker, outward);
    const auto tried = [&](int number, auto&& way) -> std::optional<Combined> {
      return number < detail::firstShellWay ? std::nullopt : safely(way);
    };
    // Sharp joins first, on the body as given then healed; arcs only where the body has no sharp edge
    // to round, then as a last resort, where the walls at its concave edges come out rounded.
    std::optional<Combined> made = tried(0, [&] { return thick(given, 0, false, GeomAbs_Intersection); });
    made = made ? made : tried(1, [&] { return thick(given, 1, true, GeomAbs_Intersection); });
    if (smooth) {
      made = made ? made : tried(2, [&] { return thick(given, 2, false, GeomAbs_Arc); });
      made = made ? made : tried(3, [&] { return thick(given, 3, true, GeomAbs_Arc); });
      made = made || !thicker.empty() || collapse ? made : tried(4, [&] { return simple(4); });
    }
    if (!made && collapse) {
      interruption::check();
      throw std::runtime_error("the body could not be shelled with this thickness: the face " + nameIn(given)(collapse->face) +
                               " curves with a radius of " + lengthText(collapse->radius) + ", no more than the thickness of " +
                               lengthText(collapse->thickness));
    }
    std::optional<ShellBody> healed;
    if (!made && !clock->UserBreak()) {
      // Healing polls no clock: it is bounded by the size of the body, not by what the offset finds there.
      try {
        healed = healedForShell(given.body, kept);
      } catch (const Standard_Failure&) {
        healed.reset();
      }
    }
    const ShellBody& start = healed ? *healed : given;
    if (healed) {
      made = made ? made : tried(5, [&] { return thick(start, 5, false, GeomAbs_Intersection); });
      made = made ? made : tried(6, [&] { return thick(start, 6, true, GeomAbs_Intersection); });
    }
    made = made ? made : tried(7, [&] { return hollowed(start, 7, GeomAbs_Intersection); });
    // The skin reaching the faces removed in place, before any arc: it keeps the joins sharp.
    made = made ? made : walled(tried(11, [&] { return hollowed(start, 11, GeomAbs_Intersection, true); }));
    made = made ? made : walled(tried(12, [&] { return hollowed(start, 12, GeomAbs_Intersection, true, true); }));
    if (!smooth) {
      made = made ? made : walled(tried(8, [&] { return thick(start, 8, false, GeomAbs_Arc); }));
      made = made ? made : walled(tried(9, [&] { return thick(start, 9, true, GeomAbs_Arc); }));
      made = made ? made : walled(tried(10, [&] { return hollowed(start, 10, GeomAbs_Arc); }));
    }
    if (!made && !clock->UserBreak()) {
      if (const auto pair = crossingFaces(solid, removed, thickness, outward)) {
        interruption::check();
        BRepExtrema_DistShapeShape distance(pair->first, pair->second);
        throw std::runtime_error("the body could not be shelled with this thickness: the face " + nameIn(given)(pair->first) + " and the face " +
                                 nameIn(given)(pair->second) + " are " + lengthText(distance.Value()) +
                                 " apart, less than twice the thickness, and their walls would cross");
      }
    }
    if (!made) {
      interruption::check();
      throw std::runtime_error(clock->UserBreak() ? "the body could not be shelled with this thickness in the time an edit is given"
                               : crossed          ? "the body could not be shelled with this thickness: a wall would cross another"
                                                  : "the body could not be shelled with this thickness");
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = std::move(made->shape);
    impl->faceNames = std::move(made->names);
    return Solid(std::move(impl));
  });
}

namespace {

Combined moved(const TopoDS_Shape& shape, const std::vector<std::string>& names, const gp_Trsf& transform,
               const std::string& prefix) {
  BRepBuilderAPI_Transform mover(shape, transform, true);
  return carried(mover, shape, names, prefix);
}

}  // namespace

Solid Solid::translated(const std::array<double, 3>& vector, const std::string& namePrefix) const {
  return guarded("translate", [&] {
    gp_Trsf transform;
    transform.SetTranslation(toVec(vector));
    auto result = moved(impl_->shape, impl_->faceNames, transform, namePrefix);
    auto impl = std::make_unique<Impl>();
    impl->shape = std::move(result.shape);
    impl->faceNames = std::move(result.names);
    return Solid(std::move(impl));
  });
}

Solid Solid::rotated(const Axis& axis, double angle, const std::string& namePrefix) const {
  return guarded("rotate", [&] {
    gp_Trsf transform;
    transform.SetRotation(gp_Ax1(toPnt(axis.point), toDir(axis.direction)), angle * std::numbers::pi / 180.0);
    auto result = moved(impl_->shape, impl_->faceNames, transform, namePrefix);
    auto impl = std::make_unique<Impl>();
    impl->shape = std::move(result.shape);
    impl->faceNames = std::move(result.names);
    return Solid(std::move(impl));
  });
}

Solid Solid::mirrored(const Frame& plane, const std::string& namePrefix) const {
  return guarded("mirror", [&] {
    gp_Trsf transform;
    transform.SetMirror(gp_Ax2(toPnt(plane.origin), toDir(plane.normal)));
    auto result = moved(impl_->shape, impl_->faceNames, transform, namePrefix);
    auto impl = std::make_unique<Impl>();
    impl->shape = std::move(result.shape);
    impl->faceNames = std::move(result.names);
    if (!BRepCheck_Analyzer(impl->shape).IsValid() || (!sheet() && !(volumeOf(impl->shape) > 0.0))) {
      throw std::runtime_error("mirroring the body produced an invalid solid");
    }
    return Solid(std::move(impl));
  });
}

Solid Solid::scaled(const std::array<double, 3>& centre, double factor) const {
  if (!(factor > 0.0)) {
    throw std::invalid_argument("a scale factor must be strictly positive");
  }
  if (std::abs(factor - 1.0) < 1e-12) {
    throw std::invalid_argument("a scale factor of 1 changes nothing");
  }
  return guarded("scale", [&] {
    gp_Trsf transform;
    transform.SetScale(toPnt(centre), factor);
    auto result = moved(impl_->shape, impl_->faceNames, transform, "");
    auto impl = std::make_unique<Impl>();
    impl->shape = std::move(result.shape);
    impl->faceNames = std::move(result.names);
    return Solid(std::move(impl));
  });
}

Solid Solid::trimmed(const Frame& plane, const std::string& cutName) const {
  return guarded("trim", [&] {
    requireSolid(impl_->shape, "trimmed");
    const TopoDS_Face sheet = BRepBuilderAPI_MakeFace(toPln(plane)).Face();
    const gp_Pnt removedSide = toPnt(plane.origin).Translated(toVec(plane.normal));
    // A half-space has no bounds: it is only ever a tool, never measured or displayed.
    BRepPrimAPI_MakeHalfSpace half(sheet, removedSide);
    BRepAlgoAPI_Cut maker(impl_->shape, half.Solid());
    maker.Build();
    if (!maker.IsDone()) {
      throw std::runtime_error("the body could not be cut by this plane");
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = maker.Shape();
    const double before = volumeOf(impl_->shape);
    const double after = volumeOf(impl->shape);
    if (solidsOf(impl->shape).empty() || after <= negligibleVolume(before)) {
      throw std::runtime_error("nothing would remain of the body: it lies entirely on the side removed");
    }
    if (before - after <= negligibleVolume(before)) {
      throw std::runtime_error("the plane does not cut the body: nothing would be removed");
    }
    if (!BRepCheck_Analyzer(impl->shape).IsValid()) {
      throw std::runtime_error("cutting the body by this plane produced an invalid solid");
    }
    FaceNaming naming;
    inheritNames(maker, impl_->shape, impl_->faceNames, naming);
    bindRemaining(impl->shape, cutName, naming);
    impl->faceNames = naming.inOrder(impl->shape, cutName);
    return Solid(std::move(impl));
  });
}

namespace {

TopoDS_Shape boundedShape(const Pick& pick) {
  if (pick.curve != nullptr) {
    const Curve::Impl& curve = pick.curve->impl();
    if (pick.kind == EntityKind::Vertex) {
      return curve.vertices.at(pick.id - 1);
    }
    if (pick.id != 0) {
      return curve.edges.at(pick.id - 1);
    }
    return compoundOf({curve.edges.begin(), curve.edges.end()});
  }
  return BRepBuilderAPI_MakeVertex(toPnt(pick.point)).Vertex();
}

// The least distance between two planes or lines without bounds, with a point of each where it is reached.
Distance betweenUnbounded(const Pick& a, const Pick& b) {
  Distance distance;
  if (a.plane && b.plane) {
    const gp_Vec n1 = toVec(a.plane->normal);
    const gp_Vec n2 = toVec(b.plane->normal);
    const gp_Pnt o1 = toPnt(a.plane->origin);
    if (n1.Crossed(n2).Magnitude() < 1e-9) {
      const double off = gp_Vec(o1, toPnt(b.plane->origin)).Dot(n1);
      distance.value = std::abs(off);
      distance.a = toArray(o1.XYZ());
      distance.b = toArray(o1.Translated(n1 * off).XYZ());
    } else {
      const double k = n1.Dot(n2);
      const double d1 = n1.Dot(gp_Vec(toPnt(a.plane->origin).XYZ()));
      const double d2 = n2.Dot(gp_Vec(toPnt(b.plane->origin).XYZ()));
      const gp_Vec common = n1 * ((d1 - k * d2) / (1.0 - k * k)) + n2 * ((d2 - k * d1) / (1.0 - k * k));
      distance.a = distance.b = toArray(common.XYZ());
    }
    return distance;
  }
  if (a.plane || b.plane) {
    const Frame plane = a.plane.value_or(b.plane.value_or(Frame{}));
    const Axis axis = (a.plane ? b.axis : a.axis).value_or(Axis{});
    const gp_Vec normal = toVec(plane.normal);
    const gp_Vec along = toVec(axis.direction);
    const gp_Pnt on = toPnt(axis.point);
    const double off = gp_Vec(toPnt(plane.origin), on).Dot(normal);
    gp_Pnt onAxis = on;
    gp_Pnt onPlane = on.Translated(normal * -off);
    if (std::abs(along.Dot(normal)) > 1e-9) {
      onAxis = onPlane = on.Translated(along * (-off / along.Dot(normal)));
    } else {
      distance.value = std::abs(off);
    }
    distance.a = toArray((a.plane ? onPlane : onAxis).XYZ());
    distance.b = toArray((a.plane ? onAxis : onPlane).XYZ());
    return distance;
  }
  const Axis first = a.axis.value_or(Axis{});
  const Axis second = b.axis.value_or(Axis{});
  const gp_Pnt p1 = toPnt(first.point);
  const gp_Pnt p2 = toPnt(second.point);
  const gp_Vec u = toVec(first.direction);
  const gp_Vec v = toVec(second.direction);
  const gp_Vec w(p2, p1);
  const double uv = u.Dot(v);
  const double determinant = 1.0 - uv * uv;
  const double s = determinant < 1e-12 ? 0.0 : (uv * v.Dot(w) - u.Dot(w)) / determinant;
  const double t = determinant < 1e-12 ? v.Dot(w) : (v.Dot(w) - uv * u.Dot(w)) / determinant;
  const gp_Pnt onFirst = p1.Translated(u * s);
  const gp_Pnt onSecond = p2.Translated(v * t);
  distance.value = onFirst.Distance(onSecond);
  distance.a = toArray(onFirst.XYZ());
  distance.b = toArray(onSecond.XYZ());
  return distance;
}

}  // namespace

struct MeasureAccess {
  static const TopoDS_Shape& shape(const Solid& solid) { return solid.impl_->shape; }
};

namespace {

// One object as measured: a shape with bounds, or a plane or a line without, `shape` then null.
struct Operand {
  TopoDS_Shape shape;
  std::optional<Frame> plane;
  std::optional<Axis> axis;
  bool unbounded() const { return plane.has_value() || axis.has_value(); }
};

TopoDS_Shape shapeOfPick(const Pick& pick) {
  if (pick.solid == nullptr) {
    return boundedShape(pick);
  }
  const TopoDS_Shape& shape = MeasureAccess::shape(*pick.solid);
  switch (pick.kind) {
    case EntityKind::Face:
      return faceById(shape, pick.id);
    case EntityKind::Edge:
      return edgeById(shape, pick.id);
    case EntityKind::Vertex:
      return vertexById(shape, pick.id);
  }
  throw std::invalid_argument("unknown kind of entity");
}

std::optional<EdgeGeometry> edgeOfPick(const Pick& pick) {
  if (pick.kind != EntityKind::Edge || pick.plane || pick.axis) {
    return std::nullopt;
  }
  if (pick.solid != nullptr) {
    return pick.solid->edgeGeometry(pick.id);
  }
  if (pick.curve != nullptr && (pick.id != 0 || pick.curve->edgeNames().size() == 1)) {
    return pick.curve->edgeGeometry(pick.id != 0 ? pick.id : 1);
  }
  return std::nullopt;
}

std::optional<FaceGeometry> faceOfPick(const Pick& pick) {
  if (pick.solid != nullptr && pick.kind == EntityKind::Face && !pick.plane && !pick.axis) {
    return pick.solid->faceGeometry(pick.id, false);
  }
  return std::nullopt;
}

bool hasAxis(const FaceGeometry& face) {
  return face.kind == FaceGeometry::Kind::Cylinder || face.kind == FaceGeometry::Kind::Cone || face.kind == FaceGeometry::Kind::Torus ||
         (face.kind == FaceGeometry::Kind::Other && face.revolved);
}

Operand operandOf(const Pick& pick, bool underlying) {
  Operand operand;
  operand.plane = pick.plane;
  operand.axis = pick.axis;
  if (operand.unbounded()) {
    return operand;
  }
  if (underlying) {
    if (const auto face = faceOfPick(pick)) {
      if (face->kind == FaceGeometry::Kind::Plane) {
        operand.plane = planeFrame(face->point, face->direction);
        return operand;
      }
      if (hasAxis(*face)) {
        operand.axis = Axis{face->point, face->direction};
        return operand;
      }
    }
    if (const auto edge = edgeOfPick(pick)) {
      if (edge->kind == EdgeGeometry::Kind::Line) {
        operand.axis = Axis{edge->point, edge->direction};
        return operand;
      }
      if (edge->kind == EdgeGeometry::Kind::Circle) {
        operand.shape = BRepBuilderAPI_MakeEdge(gp_Circ(gp_Ax2(toPnt(edge->point), toDir(edge->direction)), edge->radius)).Edge();
        return operand;
      }
    }
  }
  operand.shape = shapeOfPick(pick);
  return operand;
}

Pick unboundedPick(const Operand& operand) {
  Pick pick;
  pick.plane = operand.plane;
  pick.axis = operand.axis;
  return pick;
}

// A plane or a line without bounds, cut to what lies in a box.
TopoDS_Shape cutTo(const Operand& operand, const Bnd_Box& box) {
  if (operand.plane) {
    return planeAround(*operand.plane, box);
  }
  if (!operand.axis) {
    throw std::logic_error("an unbounded operand is a plane or a line");
  }
  const gp_Pnt centre((box.CornerMin().XYZ() + box.CornerMax().XYZ()) / 2.0);
  const gp_Pnt on = toPnt(operand.axis->point);
  const gp_Vec along = toVec(operand.axis->direction);
  const double middle = gp_Vec(on, centre).Dot(along);
  const double half = box.CornerMin().Distance(box.CornerMax()) + centre.Distance(on.Translated(along * middle)) + 1.0;
  return BRepBuilderAPI_MakeEdge(on.Translated(along * (middle - half)), on.Translated(along * (middle + half))).Edge();
}

TopoDS_Shape oneShape(const std::vector<TopoDS_Shape>& shapes) { return shapes.size() == 1 ? shapes.front() : compoundOf(shapes); }

std::vector<TopoDS_Shape> boundedOf(const std::vector<Operand>& side) {
  std::vector<TopoDS_Shape> shapes;
  for (const Operand& operand : side) {
    if (!operand.unbounded()) {
      shapes.push_back(operand.shape);
    }
  }
  return shapes;
}

Bnd_Box boxOf(const std::vector<TopoDS_Shape>& shapes) {
  Bnd_Box box;
  for (const TopoDS_Shape& shape : shapes) {
    BRepBndLib::Add(shape, box);
  }
  return box;
}

// The least distance between two sides, each taken as one: a plane or a line is cut to what
// the other side reaches, and two without bounds are measured as such.
Distance minimumBetween(const std::vector<Operand>& a, const std::vector<Operand>& b) {
  std::optional<Distance> best;
  const auto keep = [&](const Distance& found) {
    if (!best || found.value < best->value) {
      best = found;
    }
  };
  for (const Operand& x : a) {
    for (const Operand& y : b) {
      if (x.unbounded() && y.unbounded()) {
        keep(betweenUnbounded(unboundedPick(x), unboundedPick(y)));
      }
    }
  }
  std::vector<TopoDS_Shape> first = boundedOf(a);
  std::vector<TopoDS_Shape> second = boundedOf(b);
  if (first.empty() && second.empty()) {
    if (!best) {
      throw std::runtime_error("the distance could not be measured");
    }
    return *best;
  }
  std::vector<TopoDS_Shape> all = first;
  all.insert(all.end(), second.begin(), second.end());
  const Bnd_Box reachOfA = boxOf(second.empty() ? all : second);
  const Bnd_Box reachOfB = boxOf(first.empty() ? all : first);
  const auto cutSide = [](const std::vector<Operand>& side, const Bnd_Box& reach, std::vector<TopoDS_Shape>& into) {
    for (const Operand& operand : side) {
      if (operand.unbounded()) {
        into.push_back(cutTo(operand, reach));
      }
    }
  };
  cutSide(a, reachOfA, first);
  cutSide(b, reachOfB, second);
  BRepExtrema_DistShapeShape extrema(oneShape(first), oneShape(second));
  if (!extrema.IsDone() || extrema.NbSolution() < 1) {
    throw std::runtime_error("the distance could not be measured");
  }
  const Distance found{extrema.Value(), toArray(extrema.PointOnShape1(1).XYZ()), toArray(extrema.PointOnShape2(1).XYZ())};
  return best && best->value <= found.value ? *best : found;
}

// A point of a shape, with where it lies: on a face at (u, v), on an edge at u, or a vertex.
struct Sample {
  gp_Pnt point;
  TopoDS_Face face;
  TopoDS_Edge edge;
  double u = 0.0;
  double v = 0.0;
};

// Points of a shape among which its farthest from anything lies, or nearly: its vertices, points
// along its curved edges, and inside its faces that are neither planar nor ruled (on those the
// farthest point lies on the boundary).
std::vector<Sample> samplesOf(const TopoDS_Shape& shape) {
  constexpr int alongEdge = 64;
  constexpr int acrossFace = 8;
  std::vector<Sample> samples;
  for (TopExp_Explorer vertex(shape, TopAbs_VERTEX); vertex.More(); vertex.Next()) {
    samples.push_back(Sample{BRep_Tool::Pnt(TopoDS::Vertex(vertex.Current())), {}, {}, 0.0, 0.0});
  }
  for (TopExp_Explorer explorer(shape, TopAbs_EDGE); explorer.More(); explorer.Next()) {
    const TopoDS_Edge& edge = TopoDS::Edge(explorer.Current());
    if (BRep_Tool::Degenerated(edge)) {
      continue;
    }
    const BRepAdaptor_Curve curve(edge);
    if (curve.GetType() == GeomAbs_Line) {
      continue;
    }
    for (int k = 0; k <= alongEdge; ++k) {
      const double t = curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * k / alongEdge;
      samples.push_back(Sample{curve.Value(t), {}, edge, t, 0.0});
    }
  }
  for (TopExp_Explorer explorer(shape, TopAbs_FACE); explorer.More(); explorer.Next()) {
    const TopoDS_Face& face = TopoDS::Face(explorer.Current());
    const BRepAdaptor_Surface surface(face);
    if (surface.GetType() == GeomAbs_Plane || surface.GetType() == GeomAbs_Cylinder || surface.GetType() == GeomAbs_Cone) {
      continue;
    }
    double u0 = 0.0, u1 = 0.0, v0 = 0.0, v1 = 0.0;
    BRepTools::UVBounds(face, u0, u1, v0, v1);
    for (int i = 0; i <= acrossFace; ++i) {
      for (int j = 0; j <= acrossFace; ++j) {
        const gp_Pnt2d uv(u0 + (u1 - u0) * i / acrossFace, v0 + (v1 - v0) * j / acrossFace);
        if (BRepClass_FaceClassifier(face, uv, 1e-7).State() != TopAbs_OUT) {
          samples.push_back(Sample{surface.Value(uv.X(), uv.Y()), face, {}, uv.X(), uv.Y()});
        }
      }
    }
  }
  return samples;
}

// Of many samples, the indices of those farthest along each of a few hundred directions: the
// farthest pair between two sets lies near them.
std::vector<std::size_t> outermost(const std::vector<Sample>& samples) {
  constexpr std::size_t directions = 400;
  std::vector<std::size_t> kept;
  if (samples.size() <= directions) {
    for (std::size_t k = 0; k < samples.size(); ++k) {
      kept.push_back(k);
    }
    return kept;
  }
  const double golden = std::numbers::pi * (3.0 - std::sqrt(5.0));
  for (std::size_t k = 0; k < directions; ++k) {
    const double z = 1.0 - 2.0 * (static_cast<double>(k) + 0.5) / directions;
    const double r = std::sqrt(1.0 - z * z);
    const double turn = golden * static_cast<double>(k);
    const gp_XYZ d(r * std::cos(turn), r * std::sin(turn), z);
    const auto at = std::max_element(samples.begin(), samples.end(), [&](const Sample& p, const Sample& q) { return p.point.XYZ().Dot(d) < q.point.XYZ().Dot(d); });
    kept.push_back(static_cast<std::size_t>(at - samples.begin()));
  }
  return kept;
}

// Climbs from `at` to the farthest point from `target` near it, over the parameters of a face or
// an edge, by steps halved until they move less than the parameter range times 1e-10. Along a
// parameter whose range closes on itself (`closed`), a step goes round past the seam: the
// farthest point of a torus or a circle often lies just across it.
template <int Dimensions, typename Value, typename Inside>
std::array<double, 2> climb(std::array<double, 2> at, const std::array<double, 2>& low, const std::array<double, 2>& high, const std::array<bool, 2>& closed,
                            const gp_Pnt& target, Value&& value, Inside&& inside) {
  std::array<double, 2> step{};
  for (int k = 0; k < Dimensions; ++k) {
    step[k] = (high[k] - low[k]) / 16.0;
  }
  const auto moved = [&](double from, double by, int k) {
    if (!closed[k]) {
      return std::clamp(from + by, low[k], high[k]);
    }
    const double period = high[k] - low[k];
    return low[k] + std::fmod(std::fmod(from + by - low[k], period) + period, period);
  };
  double best = value(at).Distance(target);
  for (int round = 0; round < 4000 && step[0] > (high[0] - low[0]) * 1e-10; ++round) {
    bool moves = false;
    std::array<double, 2> better{};
    for (int du = -1; du <= 1; ++du) {
      for (int dv = (Dimensions == 2 ? -1 : 0); dv <= (Dimensions == 2 ? 1 : 0); ++dv) {
        if (du == 0 && dv == 0) {
          continue;
        }
        const std::array<double, 2> next{moved(at[0], du * step[0], 0), Dimensions == 2 ? moved(at[1], dv * step[1], 1) : at[1]};
        if (const double d = value(next).Distance(target); d > best && inside(next)) {
          best = d;
          better = next;
          moves = true;
        }
      }
    }
    if (moves) {
      at = better;
    } else {
      step[0] /= 2.0;
      step[1] /= 2.0;
    }
  }
  return at;
}

// The farthest point from `target` near a sample: on a sphere, the point opposite the target
// through the centre where the face holds it; elsewhere the end of a climb.
Sample farthestNear(const Sample& start, const gp_Pnt& target) {
  if (!start.face.IsNull()) {
    const BRepAdaptor_Surface surface(start.face);
    const auto inside = [&](const std::array<double, 2>& uv) { return BRepClass_FaceClassifier(start.face, gp_Pnt2d(uv[0], uv[1]), 1e-7).State() != TopAbs_OUT; };
    if (surface.GetType() == GeomAbs_Sphere) {
      const gp_Sphere sphere = surface.Sphere();
      const gp_Vec away(target, sphere.Location());
      if (away.Magnitude() > 1e-12) {
        const gp_Pnt opposite = sphere.Location().Translated(away.Normalized() * sphere.Radius());
        double u = 0.0, v = 0.0;
        ElSLib::Parameters(sphere, opposite, u, v);
        if (inside({u, v})) {
          return Sample{opposite, start.face, {}, u, v};
        }
      }
    }
    double u0 = 0.0, u1 = 0.0, v0 = 0.0, v1 = 0.0;
    BRepTools::UVBounds(start.face, u0, u1, v0, v1);
    const auto whole = [](double from, double to, double first, double last) { return to - from >= last - first - 1e-9; };
    const std::array<bool, 2> closed{surface.IsUClosed() && whole(u0, u1, surface.FirstUParameter(), surface.LastUParameter()),
                                     surface.IsVClosed() && whole(v0, v1, surface.FirstVParameter(), surface.LastVParameter())};
    const auto uv = climb<2>({start.u, start.v}, {u0, v0}, {u1, v1}, closed, target, [&](const std::array<double, 2>& p) { return surface.Value(p[0], p[1]); }, inside);
    return Sample{surface.Value(uv[0], uv[1]), start.face, {}, uv[0], uv[1]};
  }
  if (!start.edge.IsNull()) {
    const BRepAdaptor_Curve curve(start.edge);
    const auto t = climb<1>({start.u, 0.0}, {curve.FirstParameter(), 0.0}, {curve.LastParameter(), 0.0}, {curve.IsClosed(), false}, target,
                            [&](const std::array<double, 2>& p) { return curve.Value(p[0]); }, [](const std::array<double, 2>&) { return true; });
    return Sample{curve.Value(t[0]), {}, start.edge, t[0], 0.0};
  }
  return start;
}

// The farthest point of a side from `target`: the farthest of the climbs from the point found so
// far, the farthest sample and the farthest sample inside a face. A climb from an edge sample
// stays on its edge, and the edge may be a seam passing near the face's farthest point without
// holding it, as the equator of a torus seen from above its plane.
Sample farthestFrom(const std::vector<Sample>& samples, const Sample& found, const gp_Pnt& target) {
  const auto nearer = [&](const Sample& p, const Sample& q) { return p.point.Distance(target) < q.point.Distance(target); };
  Sample best = farthestNear(std::max(found, *std::max_element(samples.begin(), samples.end(), nearer), nearer), target);
  const Sample* inFace = nullptr;
  for (const Sample& sample : samples) {
    if (!sample.face.IsNull() && (inFace == nullptr || nearer(*inFace, sample))) {
      inFace = &sample;
    }
  }
  if (inFace != nullptr) {
    best = std::max(best, farthestNear(*inFace, target), nearer);
  }
  return best;
}

// The farthest pair of the sampled ones, then each end in turn moved to the farthest point of
// its side from the other until the distance no longer grows.
Distance maximumBetween(const std::vector<TopoDS_Shape>& a, const std::vector<TopoDS_Shape>& b) {
  const auto samplesOfSide = [](const std::vector<TopoDS_Shape>& side) {
    std::vector<Sample> samples;
    for (const TopoDS_Shape& shape : side) {
      const auto more = samplesOf(shape);
      samples.insert(samples.end(), more.begin(), more.end());
    }
    return samples;
  };
  const auto first = samplesOfSide(a);
  const auto second = samplesOfSide(b);
  if (first.empty() || second.empty()) {
    throw std::runtime_error("the maximum distance could not be measured");
  }
  std::size_t i = 0;
  std::size_t j = 0;
  double farthest = -1.0;
  const auto outerSecond = outermost(second);
  for (const std::size_t p : outermost(first)) {
    for (const std::size_t q : outerSecond) {
      if (const double d = first[p].point.Distance(second[q].point); d > farthest) {
        farthest = d;
        i = p;
        j = q;
      }
    }
  }
  Sample p = first[i];
  Sample q = second[j];
  for (int round = 0; round < 32; ++round) {
    p = farthestFrom(first, p, q.point);
    q = farthestFrom(second, q, p.point);
    const double d = p.point.Distance(q.point);
    if (d <= farthest) {
      break;
    }
    farthest = d;
  }
  return Distance{p.point.Distance(q.point), toArray(p.point.XYZ()), toArray(q.point.XYZ())};
}

// The lowest and highest a side reaches along a direction, with a point of it at each; none
// where a plane or a line runs on without end along it.
struct Extent {
  double low = 0.0;
  double high = 0.0;
  gp_Pnt atLow;
  gp_Pnt atHigh;
};

std::optional<Extent> extentOf(const std::vector<Operand>& side, const gp_Dir& along) {
  std::optional<Extent> extent;
  const auto take = [&](double value, const gp_Pnt& at) {
    if (!extent) {
      extent = Extent{value, value, at, at};
    } else if (value < extent->low) {
      extent->low = value;
      extent->atLow = at;
    } else if (value > extent->high) {
      extent->high = value;
      extent->atHigh = at;
    }
  };
  const gp_Vec d(along);
  for (const Operand& operand : side) {
    if (operand.plane) {
      if (std::abs(toVec(operand.plane->normal).Dot(d)) < 1.0 - 1e-9) {
        return std::nullopt;
      }
      take(gp_Vec(toPnt(operand.plane->origin).XYZ()).Dot(d), toPnt(operand.plane->origin));
      continue;
    }
    if (operand.axis) {
      if (std::abs(toVec(operand.axis->direction).Dot(d)) > 1e-9) {
        return std::nullopt;
      }
      take(gp_Vec(toPnt(operand.axis->point).XYZ()).Dot(d), toPnt(operand.axis->point));
      continue;
    }
    Bnd_Box box;
    BRepBndLib::Add(operand.shape, box);
    const gp_Pnt centre((box.CornerMin().XYZ() + box.CornerMax().XYZ()) / 2.0);
    const double size = box.CornerMin().Distance(box.CornerMax()) + 1.0;
    // The point nearest a wall past the shape is the farthest the shape reaches towards it.
    for (const double sign : {-1.0, 1.0}) {
      const gp_Pnt beyond = centre.Translated(d * (sign * size));
      const TopoDS_Face wall = BRepBuilderAPI_MakeFace(gp_Pln(beyond, along), -size, size, -size, size).Face();
      BRepExtrema_DistShapeShape extrema(operand.shape, wall);
      if (!extrema.IsDone() || extrema.NbSolution() < 1) {
        throw std::runtime_error("the projected distance could not be measured");
      }
      const gp_Pnt at = extrema.PointOnShape1(1);
      take(gp_Vec(at.XYZ()).Dot(d), at);
    }
  }
  return extent;
}

// The centre of a circular edge or a sphere, or the axis of a cylindrical or conical face.
std::optional<Operand> centreOf(const Pick& pick) {
  Operand operand;
  if (const auto edge = edgeOfPick(pick); edge && edge->kind == EdgeGeometry::Kind::Circle) {
    operand.shape = BRepBuilderAPI_MakeVertex(toPnt(edge->point)).Vertex();
    return operand;
  }
  if (const auto face = faceOfPick(pick)) {
    if (face->kind == FaceGeometry::Kind::Sphere) {
      operand.shape = BRepBuilderAPI_MakeVertex(toPnt(face->point)).Vertex();
      return operand;
    }
    if (hasAxis(*face)) {
      operand.axis = Axis{face->point, face->direction};
      return operand;
    }
  }
  return std::nullopt;
}

// A pick that stands for its plane or its line, where it has one, for an angle or a direction.
Pick promoted(const Pick& pick, bool underlying) {
  if (!underlying) {
    return pick;
  }
  const Operand operand = operandOf(pick, true);
  return operand.unbounded() ? unboundedPick(operand) : pick;
}

// `lineToPlane`: a line and a plane make the angle between the line and the plane itself, 90
// degrees less the one between the line and the normal.
double angleBetween(const Pick& a, const Pick& b, bool lineToPlane) {
  int lines = 0;
  const auto directionOf = [&](const Pick& pick) {
    if (pick.plane) {
      return pick.plane->normal;
    }
    if (pick.axis) {
      ++lines;
      return pick.axis->direction;
    }
    if (pick.curve != nullptr && pick.kind == EntityKind::Edge) {
      const auto names = pick.curve->edgeNames();
      if (pick.id != 0 || names.size() == 1) {
        const auto edge = pick.curve->edgeGeometry(pick.id != 0 ? pick.id : 1);
        if (edge.kind == EdgeGeometry::Kind::Line) {
          ++lines;
          return edge.direction;
        }
      }
    } else if (pick.solid != nullptr && pick.kind == EntityKind::Face) {
      const auto face = pick.solid->faceGeometry(pick.id);
      if (face.kind == FaceGeometry::Kind::Plane) {
        return face.direction;
      }
    } else if (pick.solid != nullptr && pick.kind == EntityKind::Edge) {
      const auto edge = pick.solid->edgeGeometry(pick.id);
      if (edge.kind == EdgeGeometry::Kind::Line) {
        ++lines;
        return edge.direction;
      }
    }
    throw std::invalid_argument("an angle is measured between planar faces and straight edges, or planes, axes and straight lines");
  };
  const auto u = directionOf(a);
  const auto v = directionOf(b);
  double cosine = std::clamp(u[0] * v[0] + u[1] * v[1] + u[2] * v[2], -1.0, 1.0);
  // A line has no sense of its own: of the two angles two lines make, the smaller is given.
  if (lines > 0) {
    cosine = std::abs(cosine);
  }
  const double degrees = std::acos(cosine) * 180.0 / std::numbers::pi;
  return lineToPlane && lines == 1 ? 90.0 - degrees : degrees;
}

}  // namespace

Distance measureDistance(const Pick& a, const Pick& b) {
  return guarded("measure", [&] { return minimumBetween({operandOf(a, false)}, {operandOf(b, false)}); });
}

Between measureBetween(std::span<const Pick> a, std::span<const Pick> b, const BetweenOptions& options) {
  return guarded("measure", [&] {
    if (a.empty() || b.empty()) {
      throw std::invalid_argument("a measure between two sides needs an object on each");
    }
    std::vector<Operand> first;
    std::vector<Operand> second;
    for (const Pick& pick : a) {
      first.push_back(operandOf(pick, options.underlying));
    }
    for (const Pick& pick : b) {
      second.push_back(operandOf(pick, options.underlying));
    }
    Between between;
    between.minimum = minimumBetween(first, second);
    // The least distance is the measure; one of the others that fails is left out, with a note.
    const auto attempt = [&](const char* note, const auto& measure) {
      try {
        guarded("measure", measure);
      } catch (const std::runtime_error&) {
        between.notes.emplace_back(note);
      }
    };
    const auto bounded = [](const std::vector<Operand>& side) { return std::none_of(side.begin(), side.end(), [](const Operand& o) { return o.unbounded(); }); };
    if (bounded(first) && bounded(second)) {
      attempt("The maximum distance could not be measured", [&] { between.maximum = maximumBetween(boundedOf(first), boundedOf(second)); });
    }
    std::optional<std::array<double, 3>> along = options.along;
    if (options.alongPick != nullptr) {
      const Pick direction = promoted(*options.alongPick, true);
      const auto circle = edgeOfPick(*options.alongPick);
      if (direction.plane) {
        along = direction.plane->normal;
      } else if (direction.axis) {
        along = direction.axis->direction;
      } else if (circle && circle->kind == EdgeGeometry::Kind::Circle) {
        along = circle->direction;
      } else {
        throw std::invalid_argument("a direction is given by a straight or circular edge, a planar or cylindrical face, a plane or an axis");
      }
    }
    if (along) {
      const gp_Vec vector = toVec(*along);
      if (vector.Magnitude() < 1e-12) {
        throw std::invalid_argument("a direction of no length projects nothing");
      }
      const gp_Dir d(vector);
      between.direction = toArray(d.XYZ());
      attempt("The projected distance could not be measured", [&] {
        const auto one = extentOf(first, d);
        const auto two = extentOf(second, d);
        if (one && two) {
          Distance projected{0.0, between.minimum.a, between.minimum.b};
          if (one->high < two->low) {
            projected = Distance{two->low - one->high, toArray(one->atHigh.XYZ()), toArray(two->atLow.XYZ())};
          } else if (two->high < one->low) {
            projected = Distance{one->low - two->high, toArray(one->atLow.XYZ()), toArray(two->atHigh.XYZ())};
          }
          between.projected = projected;
        }
      });
    }
    if (a.size() == 1 && b.size() == 1) {
      const auto c1 = centreOf(a.front());
      const auto c2 = centreOf(b.front());
      if (c1 && c2) {
        between.centre = minimumBetween({*c1}, {*c2});
      }
      try {
        // A face with an axis has no normal of its own: its angle is that of its axis.
        const auto forAngle = [&](const Pick& pick) {
          const auto face = faceOfPick(pick);
          return promoted(pick, options.underlying || (face && hasAxis(*face)));
        };
        between.angle = angleBetween(forAngle(a.front()), forAngle(b.front()), true);
      } catch (const std::invalid_argument&) {
        between.angle.reset();
      }
    }
    return between;
  });
}

double measureAngle(const Pick& a, const Pick& b) { return angleBetween(a, b, false); }

namespace {

TopoDS_Shape together(std::span<const TopoDS_Shape> shapes) {
  if (shapes.empty()) {
    throw std::runtime_error("there is no solid to export");
  }
  return compoundOf({shapes.begin(), shapes.end()});
}

}  // namespace

namespace {

Quantity_ColorRGBA rgbaOf(const std::array<double, 4>& look) {
  return {Quantity_Color(look[0], look[1], look[2], Quantity_TOC_RGB), static_cast<float>(look[3])};
}

// The solid as the writer is given it, healed, with the faces written of each of its
// faces: the ranks of a look count the faces of the solid as it is, and a face cut in two for the writer
// gives its colour to both halves.
StepWrittenSolid writtenOf(const TopoDS_Shape& given, const std::string& units) {
  StepWrittenSolid one;
  one.given = given;
  one.written = stepWritable(given, &one.faces);
  one.values = stepValueScale(units);
  return one;
}

// `label` is the solid's own label; its faces are sub-shapes of `holder`.
void colourWritten(const Handle(XCAFDoc_ShapeTool) & tool, const Handle(XCAFDoc_ColorTool) & colours, const TDF_Label& holder, const TDF_Label& label,
                   const StepWrittenSolid& one, const StepBodyLook& look) {
  if (look.body) {
    colours->SetColor(label, rgbaOf(*look.body), XCAFDoc_ColorSurf);
  }
  for (const auto& [rank, colour] : look.faces) {
    if (rank >= 1 && rank <= one.faces.size()) {
      for (const TopoDS_Shape& face : one.faces[rank - 1]) {
        colours->SetColor(tool->AddSubShape(holder, face), rgbaOf(colour), XCAFDoc_ColorSurf);
      }
    }
  }
}

TCollection_ExtendedString extendedOf(const std::string& text) { return {text.c_str(), Standard_True}; }

// `named`: the names given to sub-shapes of a part's label are written on their items.
// `solids`: every shape is a solid, which a representation of several items then says (ADVANCED_BREP) as
// it does for one; written as they are, several items make a plain SHAPE_REPRESENTATION.
std::string writeXcaf(const Handle(TDocStd_Document) & document, const std::string& units, bool ap242, const std::string& product, bool named = false,
                      bool solids = false) {
  const auto file = scratchFile(".step");
  bool done = false;
  {
    StepWriteUnit unit(units, ap242);
    STEPCAFControl_Writer writer;
    unit.setSchema();
    // The header names its schema from the setting when the model is made, which the writer did already.
    if (ap242) {
      writer.ChangeWriter().Model(Standard_True);
    }
    unit.setLength();
    DESTEP_Parameters parameters;
    parameters.InitFromStatic();
    parameters.WriteSubshapeNames = named;
    done = writer.Transfer(document, parameters, solids ? STEPControl_ManifoldSolidBrep : STEPControl_AsIs);
    if (done) {
      nameStepProducts(writer.ChangeWriter().Model(), product);
      done = writer.Write(file.string().c_str()) == IFSelect_RetDone;
    }
  }
  closeXcaf(document);
  if (!done) {
    std::filesystem::remove(file);
    throw std::runtime_error("the part could not be translated to STEP");
  }
  std::string content = contentOf(file);
  std::filesystem::remove(file);
  return content;
}

}  // namespace

void detail::nameStepProducts(const Handle(StepData_StepModel) & model, const std::string& name) {
  if (model.IsNull()) {
    return;
  }
  // What the library names a product it was given no name for, then its version and a counter.
  static constexpr std::string_view libraryName = "Open CASCADE STEP translator ";
  const Handle(TCollection_HAsciiString) given = new TCollection_HAsciiString(name.c_str());
  int occurrences = 0;
  for (Standard_Integer k = 1; k <= model->NbEntities(); ++k) {
    // The library numbers occurrences on from the last file it wrote: here from 1 in each file.
    if (const Handle(StepRepr_NextAssemblyUsageOccurrence) occurrence = Handle(StepRepr_NextAssemblyUsageOccurrence)::DownCast(model->Value(k)); !occurrence.IsNull()) {
      occurrence->SetId(new TCollection_HAsciiString(++occurrences));
      continue;
    }
    const Handle(StepBasic_Product) product = Handle(StepBasic_Product)::DownCast(model->Value(k));
    if (name.empty() || product.IsNull() || product->Name().IsNull() || !std::string_view(product->Name()->ToCString()).starts_with(libraryName)) {
      continue;
    }
    product->SetName(given);
    product->SetId(given);
  }
}

std::string exportStep(std::span<const Solid* const> solids, const std::string& units, std::span<const StepBodyLook> looks, bool ap242, std::span<const StepPmi> pmi,
                       const std::string& product) {
  return guarded("exportStep", [&] {
    std::vector<TopoDS_Shape> shapes;
    for (const Solid* solid : solids) {
      shapes.push_back(solid->impl_->shape);
    }
    const bool coloured = std::any_of(looks.begin(), looks.end(), [](const StepBodyLook& look) { return look.body || !look.faces.empty(); });
    if (shapes.empty()) {
      throw std::runtime_error("there is no solid to export");
    }
    if (shapes.size() == 1 && !coloured && !ap242) {
      return stepText(stepWritable(together(shapes)), units, product);
    }
    // Through the XCAF writer, which writes the styles, the names of the solids and the PMI. Several solids
    // are one label of a compound that is no assembly: the plain writer would make each a product placed
    // by a NEXT_ASSEMBLY_USAGE_OCCURRENCE, which reads back as an assembly.
    Handle(TDocStd_Document) document;
    XCAFApp_Application::GetApplication()->NewDocument("BinXCAF", document);
    const Handle(XCAFDoc_ShapeTool) tool = XCAFDoc_DocumentTool::ShapeTool(document->Main());
    const Handle(XCAFDoc_ColorTool) colours = XCAFDoc_DocumentTool::ColorTool(document->Main());
    std::vector<StepWrittenSolid> written;
    std::set<const TopoDS_TShape*> added;
    for (TopoDS_Shape given : shapes) {
      // A compound holding one shape twice would give both bodies one sub-shape label.
      if (!added.insert(given.TShape().get()).second) {
        given = BRepBuilderAPI_Copy(given, Standard_True, Standard_False).Shape();
      }
      written.push_back(writtenOf(given, units));
    }
    TDF_Label label;
    if (written.size() == 1) {
      label = tool->AddShape(written.front().written, Standard_False);
    } else {
      TopoDS_Compound all;
      BRep_Builder builder;
      builder.MakeCompound(all);
      for (const StepWrittenSolid& one : written) {
        builder.Add(all, one.written);
      }
      label = tool->AddShape(all, Standard_False);
    }
    // The document names a shape after its type ("SOLID"), which the writer would give the product.
    if (!product.empty()) {
      TDataStd_Name::Set(label, extendedOf(product));
    }
    bool named = false;
    for (std::size_t k = 0; k < written.size(); ++k) {
      written[k].label = label;
      const TDF_Label own = written.size() == 1 ? label : tool->AddSubShape(label, written[k].written);
      if (own.IsNull() || k >= looks.size()) {
        continue;
      }
      colourWritten(tool, colours, label, own, written[k], looks[k]);
      if (written.size() > 1 && !looks[k].name.empty()) {
        TDataStd_Name::Set(own, extendedOf(looks[k].name));
        named = true;
      }
    }
    if (ap242 && !pmi.empty()) {
      addStepPmi(document, written, pmi);
    }
    // A body's shape may be a compound around its solid: what counts is that nothing lies outside a solid.
    const auto solidOnly = [](const TopoDS_Shape& shape) {
      return TopExp_Explorer(shape, TopAbs_SOLID).More() && !TopExp_Explorer(shape, TopAbs_SHELL, TopAbs_SOLID).More() &&
             !TopExp_Explorer(shape, TopAbs_FACE, TopAbs_SHELL).More() && !TopExp_Explorer(shape, TopAbs_EDGE, TopAbs_FACE).More() &&
             !TopExp_Explorer(shape, TopAbs_VERTEX, TopAbs_EDGE).More();
    };
    const bool allSolids = written.size() > 1 && std::all_of(written.begin(), written.end(), [&](const StepWrittenSolid& one) { return solidOnly(one.written); });
    return writeXcaf(document, units, ap242, product, named, allSolids);
  });
}

std::string exportStepAssembly(std::span<const StepProductWrite> products, const std::string& units, bool ap242) {
  return guarded("exportStep", [&] {
    if (products.empty()) {
      throw std::runtime_error("there is no solid to export");
    }
    Handle(TDocStd_Document) document;
    XCAFApp_Application::GetApplication()->NewDocument("BinXCAF", document);
    const Handle(XCAFDoc_ShapeTool) tool = XCAFDoc_DocumentTool::ShapeTool(document->Main());
    const Handle(XCAFDoc_ColorTool) colours = XCAFDoc_DocumentTool::ColorTool(document->Main());
    std::vector<std::optional<TDF_Label>> labels(products.size());
    std::vector<bool> open(products.size(), false);
    std::set<char> letters;
    std::set<const TopoDS_TShape*> added;
    const std::function<TDF_Label(std::size_t)> make = [&](std::size_t k) -> TDF_Label {
      if (k >= products.size()) {
        throw std::invalid_argument("a component places a product the assembly does not hold");
      }
      if (labels[k]) {
        return *labels[k];
      }
      if (open[k]) {
        throw std::invalid_argument("a product of the assembly holds itself");
      }
      open[k] = true;
      const StepProductWrite& product = products[k];
      TDF_Label label;
      if (product.assembly) {
        label = tool->NewShape();
        for (const StepProductWrite::Component& component : product.components) {
          const TDF_Label child = make(component.product);
          const auto& m = component.matrix;
          gp_Trsf placed;
          placed.SetValues(m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]);
          const TDF_Label occurrence = tool->AddComponent(label, child, TopLoc_Location(placed));
          if (!component.name.empty()) {
            TDataStd_Name::Set(occurrence, extendedOf(component.name));
          }
          if (component.colour) {
            colours->SetColor(occurrence, rgbaOf(*component.colour), XCAFDoc_ColorSurf);
          }
        }
      } else {
        std::vector<StepWrittenSolid> written;
        for (const Solid* solid : product.solids) {
          // The document keeps a shape once: a solid two parts share would make them one product.
          TopoDS_Shape given = solid->impl_->shape;
          if (!added.insert(given.TShape().get()).second) {
            given = BRepBuilderAPI_Copy(given, Standard_True, Standard_False).Shape();
          }
          written.push_back(writtenOf(given, units));
        }
        if (written.size() == 1) {
          label = tool->AddShape(written.front().written, Standard_False);
        } else {
          TopoDS_Compound all;
          BRep_Builder builder;
          builder.MakeCompound(all);
          for (const StepWrittenSolid& one : written) {
            builder.Add(all, one.written);
          }
          label = tool->AddShape(all, Standard_False);
        }
        for (std::size_t n = 0; n < written.size(); ++n) {
          written[n].label = label;
          const TDF_Label own = written.size() == 1 ? label : tool->AddSubShape(label, written[n].written);
          if (own.IsNull()) {
            continue;
          }
          if (n < product.looks.size()) {
            colourWritten(tool, colours, label, own, written[n], product.looks[n]);
          }
        }
        // The writer finds the datums of a tolerance by their letter in the whole file.
        std::set<char> own;
        for (const StepPmi& one : product.pmi) {
          if (one.kind == StepPmi::Kind::Datum && !one.letter.empty()) {
            own.insert(one.letter.front());
          }
        }
        if (ap242 && !product.pmi.empty() && std::none_of(own.begin(), own.end(), [&](char letter) { return letters.contains(letter); })) {
          letters.insert(own.begin(), own.end());
          addStepPmi(document, written, product.pmi);
        }
      }
      TDataStd_Name::Set(label, extendedOf(product.name));
      open[k] = false;
      labels[k] = label;
      return label;
    };
    make(0);
    for (std::size_t k = 1; k < products.size(); ++k) {
      if (!labels[k]) {
        throw std::invalid_argument("a product of the assembly is placed by none of its components");
      }
    }
    tool->UpdateAssemblies();
    // Every product is named already: a part may well be named as the library names its own.
    return writeXcaf(document, units, ap242, {});
  });
}

std::vector<std::byte> exportStl(std::span<const Solid* const> solids, double linearDeflection, bool binary) {
  return exportStl(solids, linearDeflection, binary, 1.0);
}

namespace {

using StlTriangle = std::array<std::array<float, 3>, 3>;

// Every face a plane bounded by three edges: its triangles are written as they are, not meshed again.
bool ofTriangles(const TopoDS_Shape& shape) {
  for (TopExp_Explorer face(shape, TopAbs_FACE); face.More(); face.Next()) {
    const TopoDS_Face& given = TopoDS::Face(face.Current());
    if (Handle(Geom_Plane)::DownCast(BRep_Tool::Surface(given)).IsNull()) {
      return false;
    }
    int wires = 0;
    for (TopoDS_Iterator wire(given); wire.More(); wire.Next()) {
      ++wires;
    }
    TopTools_IndexedMapOfShape edges;
    TopExp::MapShapes(given, TopAbs_EDGE, edges);
    if (wires != 1 || edges.Extent() != 3) {
      return false;
    }
  }
  return true;
}

// The triangles of every meshed face, each point of an edge's polygon and each vertex written with the
// same numbers for all the faces along it: the library meshes the faces on one polygon per edge, but its
// nodes may come out of each face a rounding apart, and a closed solid would read back open.
void appendFaceTriangles(const TopoDS_Shape& shape, std::vector<StlTriangle>& out) {
  using Corner = std::array<float, 3>;
  TopTools_IndexedMapOfShape vertices;
  TopTools_IndexedMapOfShape edges;
  TopExp::MapShapes(shape, TopAbs_VERTEX, vertices);
  TopExp::MapShapes(shape, TopAbs_EDGE, edges);
  std::vector<std::optional<Corner>> atVertex(static_cast<std::size_t>(vertices.Extent()) + 1);
  std::vector<std::vector<Corner>> alongEdge(static_cast<std::size_t>(edges.Extent()) + 1);
  std::vector<Corner> nodes;
  for (TopExp_Explorer faces(shape, TopAbs_FACE); faces.More(); faces.Next()) {
    const TopoDS_Face& face = TopoDS::Face(faces.Current());
    TopLoc_Location location;
    const Handle(Poly_Triangulation) mesh = BRep_Tool::Triangulation(face, location);
    if (mesh.IsNull()) {
      continue;
    }
    const gp_Trsf place = location.Transformation();
    nodes.resize(static_cast<std::size_t>(mesh->NbNodes()));
    for (int k = 1; k <= mesh->NbNodes(); ++k) {
      const gp_Pnt p = mesh->Node(k).Transformed(place);
      nodes[static_cast<std::size_t>(k - 1)] = {static_cast<float>(p.X()), static_cast<float>(p.Y()), static_cast<float>(p.Z())};
    }
    const auto share = [&](std::optional<Corner>& kept, int node) {
      Corner& corner = nodes[static_cast<std::size_t>(node - 1)];
      if (kept) {
        corner = *kept;
      } else {
        kept = corner;
      }
    };
    for (TopExp_Explorer around(face, TopAbs_EDGE); around.More(); around.Next()) {
      const TopoDS_Edge& edge = TopoDS::Edge(around.Current());
      const Handle(Poly_PolygonOnTriangulation) polygon = BRep_Tool::PolygonOnTriangulation(edge, mesh, location);
      if (polygon.IsNull() || polygon->NbNodes() < 2) {
        continue;
      }
      const TColStd_Array1OfInteger& ids = polygon->Nodes();
      const Handle(TColStd_HArray1OfReal)& parameters = polygon->Parameters();
      // A polygon runs along its curve, from the edge's first vertex, unless its parameters say otherwise.
      const bool reversed = !parameters.IsNull() && parameters->Value(parameters->Lower()) > parameters->Value(parameters->Upper());
      const auto at = [&](int k) { return ids(reversed ? ids.Upper() - k : ids.Lower() + k); };
      const int count = ids.Length();
      TopoDS_Vertex first;
      TopoDS_Vertex last;
      TopExp::Vertices(edge, first, last);
      if (first.IsNull() || last.IsNull()) {
        continue;
      }
      std::optional<Corner>& start = atVertex[static_cast<std::size_t>(vertices.FindIndex(first))];
      if (BRep_Tool::Degenerated(edge)) {
        for (int k = 0; k < count; ++k) {
          share(start, at(k));
        }
        continue;
      }
      share(start, at(0));
      share(atVertex[static_cast<std::size_t>(vertices.FindIndex(last))], at(count - 1));
      std::vector<Corner>& inner = alongEdge[static_cast<std::size_t>(edges.FindIndex(edge))];
      if (inner.empty()) {
        for (int k = 1; k + 1 < count; ++k) {
          inner.push_back(nodes[static_cast<std::size_t>(at(k) - 1)]);
        }
      } else if (inner.size() == static_cast<std::size_t>(count - 2)) {
        for (int k = 1; k + 1 < count; ++k) {
          nodes[static_cast<std::size_t>(at(k) - 1)] = inner[static_cast<std::size_t>(k - 1)];
        }
      }
    }
    const bool turned = face.Orientation() == TopAbs_REVERSED;
    for (int t = 1; t <= mesh->NbTriangles(); ++t) {
      int a = 0;
      int b = 0;
      int c = 0;
      mesh->Triangle(t).Get(a, b, c);
      if (turned) {
        std::swap(b, c);
      }
      out.push_back({nodes[static_cast<std::size_t>(a - 1)], nodes[static_cast<std::size_t>(b - 1)], nodes[static_cast<std::size_t>(c - 1)]});
    }
  }
}

}  // namespace

std::vector<std::byte> exportStl(std::span<const Solid* const> solids, double linearDeflection, bool binary, double unitLength) {
  return exportStl(solids, linearDeflection, binary, unitLength, 0.5);
}

std::vector<std::byte> exportStl(std::span<const Solid* const> solids, double linearDeflection, bool binary, double unitLength,
                                 double angularDeflection) {
  return exportStl(solids, linearDeflection, binary, unitLength, StlWriteOptions{angularDeflection, 0.0, true});
}

std::vector<std::byte> exportStl(std::span<const Solid* const> solids, double linearDeflection, bool binary, double unitLength,
                                 const StlWriteOptions& options) {
  const double angularDeflection = options.angular;
  if (!(options.adjacency >= 0.0) || !std::isfinite(options.adjacency)) {
    throw std::invalid_argument("the adjacency tolerance of an STL export cannot be negative");
  }
  if (!(angularDeflection > 0.0) || angularDeflection > std::numbers::pi / 2.0) {
    throw std::invalid_argument("the angular tolerance of an STL export runs above 0 up to 90 degrees");
  }
  if (!(unitLength > 0.0)) {
    throw std::invalid_argument("the unit of an STL export must be a positive length");
  }
  if (!(linearDeflection > 0.0)) {
    throw std::invalid_argument("the tolerance of an STL export must be strictly positive");
  }
  return guarded("exportStl", [&] {
    std::vector<StlTriangle> triangles;
    std::vector<TopoDS_Shape> shapes;
    for (const Solid* solid : solids) {
      if (!ofTriangles(solid->impl_->shape)) {
        shapes.push_back(solid->impl_->shape);
        continue;
      }
      // Meshing a body of a million triangle faces again takes gigabytes and gives the same triangles.
      const FacetMesh mesh = solid->facetMesh();
      for (const auto& triangle : mesh.triangles) {
        StlTriangle& written = triangles.emplace_back();
        for (std::size_t k = 0; k < 3; ++k) {
          for (std::size_t axis = 0; axis < 3; ++axis) {
            written[k][axis] = static_cast<float>(mesh.points[triangle[k]][axis] / unitLength);
          }
        }
      }
    }
    if (!shapes.empty()) {
      // Meshed on a copy: the faces are shared with the bodies on screen, and with every placement of an
      // imported part, whose triangulation would otherwise become the export's.
      TopoDS_Shape all = BRepBuilderAPI_Copy(together(shapes), Standard_False, Standard_False).Shape();
      // A location cannot carry a scale: the geometry is scaled, and the tolerance with it.
      if (std::abs(unitLength - 1.0) > 1e-12) {
        gp_Trsf scale;
        scale.SetScale(gp_Pnt(0.0, 0.0, 0.0), 1.0 / unitLength);
        all = BRepBuilderAPI_Transform(all, scale, Standard_True).Shape();
      }
      BRepMesh_IncrementalMesh mesher(all, linearDeflection / unitLength, Standard_False, angularDeflection);
      if (const int bare = triangulateBare(all, linearDeflection / unitLength, angularDeflection); bare > 0) {
        throw std::runtime_error("the file would have holes: faces could not be triangulated (" + std::to_string(bare) + ")");
      }
      appendFaceTriangles(all, triangles);
    }
    // Written as the import will read it, corners that floats merge and flat slivers folded already: a
    // second generation is then the same file.
    const FacetMesh written = stlMeshOf(triangles, options.adjacency / unitLength);
    triangles.clear();
    for (const auto& triangle : written.triangles) {
      StlTriangle& corners = triangles.emplace_back();
      for (std::size_t k = 0; k < 3; ++k) {
        for (std::size_t axis = 0; axis < 3; ++axis) {
          corners[k][axis] = static_cast<float>(written.points[triangle[k]][axis]);
        }
      }
    }
    std::string out;
    const auto normalOf = [&options](const StlTriangle& t) {
      const gp_Vec a(t[1][0] - t[0][0], t[1][1] - t[0][1], t[1][2] - t[0][2]);
      const gp_Vec b(t[2][0] - t[0][0], t[2][1] - t[0][1], t[2][2] - t[0][2]);
      const gp_Vec n = a.Crossed(b);
      return options.normals && n.Magnitude() > 0.0 ? n.Normalized() : gp_Vec(0.0, 0.0, 0.0);
    };
    if (binary) {
      out.assign(80, ' ');
      const auto count = static_cast<std::uint32_t>(triangles.size());
      out.append(reinterpret_cast<const char*>(&count), 4);
      for (const StlTriangle& triangle : triangles) {
        const gp_Vec n = normalOf(triangle);
        const std::array<float, 3> normal{static_cast<float>(n.X()), static_cast<float>(n.Y()), static_cast<float>(n.Z())};
        out.append(reinterpret_cast<const char*>(normal.data()), 12);
        out.append(reinterpret_cast<const char*>(triangle.data()), 36);
        out.append(2, '\0');
      }
    } else {
      out = "solid\n";
      std::array<char, 160> line{};
      for (const StlTriangle& triangle : triangles) {
        const gp_Vec n = normalOf(triangle);
        std::snprintf(line.data(), line.size(), " facet normal %e %e %e\n  outer loop\n", n.X(), n.Y(), n.Z());
        out += line.data();
        for (const auto& corner : triangle) {
          // Nine significant digits read back as the same float, so the text and binary files agree.
          std::snprintf(line.data(), line.size(), "   vertex %.8e %.8e %.8e\n", corner[0], corner[1], corner[2]);
          out += line.data();
        }
        out += "  endloop\n endfacet\n";
      }
      out += "endsolid\n";
    }
    std::vector<std::byte> bytes(out.size());
    std::memcpy(bytes.data(), out.data(), out.size());
    return bytes;
  });
}

std::string exportIges(std::span<const Solid* const> solids) {
  return guarded("exportIges", [&] {
    std::vector<TopoDS_Shape> shapes;
    for (const Solid* solid : solids) {
      shapes.push_back(solid->impl_->shape);
    }
    IGESControl_Controller::Init();
    // Mode 1 writes solids as boundary representations, not as loose trimmed surfaces.
    IGESControl_Writer writer("MM", 1);
    if (!writer.AddShape(together(shapes))) {
      throw std::runtime_error("the part could not be translated to IGES");
    }
    writer.ComputeModel();
    const auto file = scratchFile(".igs");
    if (!writer.Write(file.string().c_str())) {
      throw std::runtime_error("the part could not be written as IGES");
    }
    std::string content = contentOf(file);
    std::filesystem::remove(file);
    return content;
  });
}

namespace {

// A closed shell made a solid with its faces turned outwards, or nothing when
// it does not enclose a valid volume.
std::optional<TopoDS_Shape> solidFromShell(const TopoDS_Shape& shell) {
  ShapeFix_Solid fixer;
  const TopoDS_Shape made = fixer.SolidFromShell(TopoDS::Shell(shell));
  const auto solids = solidsOf(made);
  if (solids.size() != 1) {
    return std::nullopt;
  }
  TopoDS_Solid solid = outwardSolid(solids.front());
  if (!BRepCheck_Analyzer(solid).IsValid() || !(volumeOf(solid) > 0.0)) {
    return std::nullopt;
  }
  return solid;
}

// An invalid solid of a file repaired as importers do: tolerances, wires and orientations fixed, else its
// faces sewn again, every closed shell of them one solid (outside and voids); what is left open, a sliver
// the healing gave, is let go only within the area check.
// Either must give one valid solid with a volume and the area of the faces read within 1 %; nothing otherwise.
std::optional<TopoDS_Shape> healedSolid(const TopoDS_Shape& piece) {
  const auto areaOf = [](const TopoDS_Shape& shape) {
    GProp_GProps props;
    BRepGProp::SurfaceProperties(shape, props);
    return props.Mass();
  };
  const double area = areaOf(piece);
  const auto valid = [&](const TopoDS_Shape& shape) -> std::optional<TopoDS_Shape> {
    const auto solids = solidsOf(shape);
    if (solids.size() != 1) {
      return std::nullopt;
    }
    // A solid of one shell is turned outwards by its signed volume; one with voids is left as oriented.
    TopoDS_Shape solid = countSubshapes(solids.front(), TopAbs_SHELL) == 1 ? TopoDS_Shape(outwardSolid(solids.front())) : solids.front();
    if (!BRepCheck_Analyzer(solid).IsValid() || !(volumeOf(solid) > 0.0) || std::abs(areaOf(solid) - area) > 1e-2 * area) {
      return std::nullopt;
    }
    return solid;
  };
  try {
    ShapeFix_Shape fix(piece);
    fix.Perform();
    if (auto fixed = valid(fix.Shape())) {
      return fixed;
    }
    BRepBuilderAPI_Sewing sewing(sewingTolerance);
    for (TopExp_Explorer face(fix.Shape(), TopAbs_FACE); face.More(); face.Next()) {
      sewing.Add(face.Current());
    }
    sewing.Perform();
    BRep_Builder builder;
    TopoDS_Solid joined;
    builder.MakeSolid(joined);
    bool closed = false;
    for (TopExp_Explorer shell(sewing.SewedShape(), TopAbs_SHELL); shell.More(); shell.Next()) {
      if (BRep_Tool::IsClosed(shell.Current())) {
        builder.Add(joined, shell.Current());
        closed = true;
      }
    }
    if (!closed) {
      return std::nullopt;
    }
    ShapeFix_Solid oriented;
    oriented.Init(joined);
    oriented.Perform();
    if (auto made = valid(oriented.Solid())) {
      return made;
    }
  } catch (const Standard_Failure&) {
    return std::nullopt;
  }
  return std::nullopt;
}

// A placement that only turns and moves: one repair of the shape serves each such placement.
bool rigid(const TopLoc_Location& location) {
  const gp_Trsf trsf = location.Transformation();
  return std::abs(trsf.ScaleFactor() - 1.0) <= 1e-12 && !trsf.IsNegative();
}

// A solid made from a shell that only repeats one already kept: a file may
// write the shell of a solid again apart from it, and the reader then gives
// new faces, which `IsSame` cannot tell from the first. Same faces counted,
// same volume and same centre of mass are taken as the same piece.
bool repeats(const std::vector<TopoDS_Shape>& kept, const TopoDS_Shape& solid) {
  GProp_GProps made;
  volumeProperties(solid, made, Integrated::Centre);
  const double scale = std::cbrt(std::abs(made.Mass()));
  return std::any_of(kept.begin(), kept.end(), [&](const TopoDS_Shape& piece) {
    if (countSubshapes(piece, TopAbs_FACE) != countSubshapes(solid, TopAbs_FACE)) {
      return false;
    }
    GProp_GProps props;
    volumeProperties(piece, props, Integrated::Centre);
    return std::abs(props.Mass() - made.Mass()) <= 1e-7 * std::abs(made.Mass()) &&
           props.CentreOfMass().Distance(made.CentreOfMass()) <= 1e-7 * scale;
  });
}

// The solids of a STEP file, checked, before any name is given to their faces.
struct ReadStep {
  std::string content;
  std::vector<TopoDS_Shape> pieces;
  // One for each piece, the same for the pieces that place one shape.
  std::vector<std::shared_ptr<SharedMeasures>> stats;
  std::size_t madeSolid = 0;
  std::size_t leftOpen = 0;
  std::size_t healed = 0;
  // One for each shape repaired, by the rank of its first piece.
  std::vector<StepRepair> repairs;
  // What `importedShapes` wrote of the pieces, once, empty when it could not, and its `textKey`.
  // Written under `heldGuard`.
  mutable std::shared_ptr<const std::string> shapes;
  mutable std::string shapesKey;
  // `content` is the stored form of the pieces itself (`ownShapesKey`): there is no other to write.
  bool own = false;
};

// `check`: each distinct piece goes through the checker, which refuses the text when one fails; else
// the validity is left to the first measure, as for a stored form.
ReadStep piecesOf(const TopoDS_Shape& read, bool check = true) {
  ReadStep result;
  std::vector<TopoDS_Shape>& pieces = result.pieces;
  // The same solid placed once may be reached twice through the product
  // structure: it is one piece.
  for (const TopoDS_Shape& solid : solidsOf(read)) {
    if (std::none_of(pieces.begin(), pieces.end(), [&](const TopoDS_Shape& kept) { return kept.IsSame(solid); })) {
      pieces.push_back(solid);
    }
  }
  // What is already kept, by `IsSame`: a shell or a face written both
  // inside a solid and on its own, or reached twice, is not a second piece.
  TopTools_IndexedMapOfShape seenShells;
  TopTools_IndexedMapOfShape seenFaces;
  const auto see = [&](const TopoDS_Shape& shape) {
    TopExp::MapShapes(shape, TopAbs_SHELL, seenShells);
    TopExp::MapShapes(shape, TopAbs_FACE, seenFaces);
  };
  for (const TopoDS_Shape& piece : pieces) {
    see(piece);
  }
  // Shells and faces outside any solid: a closed shell encloses a volume
  // the file did not call a solid; loose faces may sew into one.
  std::vector<TopoDS_Shape> loose;
  for (TopExp_Explorer shell(read, TopAbs_SHELL, TopAbs_SOLID); shell.More(); shell.Next()) {
    // A shell of a solid written again on its own may be a new shell of the same faces.
    bool known = seenShells.Contains(shell.Current());
    for (TopExp_Explorer face(shell.Current(), TopAbs_FACE); face.More() && !known; face.Next()) {
      known = seenFaces.Contains(face.Current());
    }
    if (known) {
      for (TopExp_Explorer face(shell.Current(), TopAbs_FACE); face.More(); face.Next()) {
        if (!seenFaces.Contains(face.Current())) {
          seenFaces.Add(face.Current());
          loose.push_back(face.Current());
        }
      }
      seenShells.Add(shell.Current());
      continue;
    }
    if (BRep_Tool::IsClosed(shell.Current())) {
      if (const auto solid = solidFromShell(shell.Current())) {
        if (!repeats(pieces, *solid)) {
          pieces.push_back(*solid);
          ++result.madeSolid;
        }
        see(shell.Current());
        continue;
      }
    }
    seenShells.Add(shell.Current());
    for (TopExp_Explorer face(shell.Current(), TopAbs_FACE); face.More(); face.Next()) {
      if (!seenFaces.Contains(face.Current())) {
        seenFaces.Add(face.Current());
        loose.push_back(face.Current());
      }
    }
  }
  for (TopExp_Explorer face(read, TopAbs_FACE, TopAbs_SHELL); face.More(); face.Next()) {
    if (!seenFaces.Contains(face.Current())) {
      seenFaces.Add(face.Current());
      loose.push_back(face.Current());
    }
  }
  // Sewing compares every free edge with every other: beside a solid already
  // found, a cloud of loose faces, as a file of surfaces for reference
  // carries, is left out unsewn rather than holding the import for minutes.
  if (!loose.empty() && !pieces.empty() && loose.size() > sewnBesideSolids) {
    result.leftOpen = loose.size();
  } else if (!loose.empty()) {
    BRepBuilderAPI_Sewing sewing(sewingTolerance);
    for (const TopoDS_Shape& face : loose) {
      sewing.Add(face);
    }
    sewing.Perform();
    const TopoDS_Shape sewn = sewing.SewedShape();
    std::size_t open = 0;
    for (TopExp_Explorer shell(sewn, TopAbs_SHELL); shell.More(); shell.Next()) {
      const auto solid = BRep_Tool::IsClosed(shell.Current()) ? solidFromShell(shell.Current()) : std::nullopt;
      if (solid) {
        if (!repeats(pieces, *solid)) {
          pieces.push_back(*solid);
          ++result.madeSolid;
        }
      } else {
        ++open;
      }
    }
    for (TopExp_Explorer face(sewn, TopAbs_FACE, TopAbs_SHELL); face.More(); face.Next()) {
      ++open;
    }
    result.leftOpen = open;
  }
  if (pieces.empty()) {
    const bool curvesOnly = !TopExp_Explorer(read, TopAbs_FACE).More() && TopExp_Explorer(read, TopAbs_EDGE).More();
    throw std::runtime_error(result.leftOpen > 0 ? "the STEP file contains no solid: its faces do not close into a volume"
                             : curvesOnly        ? "the STEP file contains no solid: it holds only curves"
                                                 : "the STEP file contains no solid");
  }
  // A part placed hundreds of times is checked once, as its measures are worked out once.
  std::map<const TopoDS_TShape*, std::pair<TopoDS_Shape, std::shared_ptr<SharedMeasures>>> shared;
  // The repair of a shape read, placed nowhere, for its rigid placements; a mirrored or scaled one is
  // repaired as placed.
  std::map<const TopoDS_TShape*, TopoDS_Shape> repaired;
  const auto refused = [] { return std::runtime_error("a solid of the STEP file is not valid, and could not be repaired"); };
  for (std::size_t k = 0; k < pieces.size(); ++k) {
    TopoDS_Shape& piece = pieces[k];
    const bool turned = rigid(piece.Location());
    if (const auto done = repaired.find(piece.TShape().get()); turned && done != repaired.end()) {
      piece = done->second.Moved(piece.Location());
      if (check && !BRepCheck_Analyzer(piece).IsValid()) {
        throw refused();
      }
    }
    auto [found, added] = shared.try_emplace(piece.TShape().get(), piece, std::make_shared<SharedMeasures>());
    if (check && (added || !reusableFor(StatsMemo{found->second.first, {}}, piece)) && !BRepCheck_Analyzer(piece).IsValid()) {
      const TopoDS_Shape read = piece;
      auto fixed = healedSolid(turned ? read.Located(TopLoc_Location()) : read);
      if (!fixed) {
        throw refused();
      }
      piece = turned ? fixed->Moved(read.Location()) : *fixed;
      if (!BRepCheck_Analyzer(piece).IsValid()) {
        throw refused();
      }
      if (turned) {
        repaired.emplace(read.TShape().get(), *fixed);
      }
      result.repairs.push_back({k, std::abs(volumeOf(read)), volumeOf(piece)});
      ++result.healed;
      shared.erase(found);
      std::tie(found, added) = shared.try_emplace(piece.TShape().get(), piece, std::make_shared<SharedMeasures>());
    }
    if (check && added) {
      ShapeStats checked;
      checked.valid = true;
      found->second.second->stats = StatsMemo{piece, checked, true, false, false};
    }
    result.stats.push_back(found->second.second);
  }
  return result;
}

// Tessellated geometry (AP242 triangulated faces) is read by the library as faces without a surface, which
// neither the checker nor the modelling operations can take: it is left out, and a file of nothing else
// says so.
ReadStep readStep(const std::string& content) {
  const auto file = scratchFile(".step");
  std::ofstream(file, std::ios::binary) << content;
  try {
    ReadStep imported = guarded("importStep", [&] {
      if (tessellatedOnly(content)) {
        throw std::runtime_error("the STEP file contains no solid: it holds only tessellated faces");
      }
      STEPControl_Reader reader;
      stepReaderSettings();
      {
        const timing::Stage parse("stepPart.read");
        if (reader.ReadFile(file.string().c_str()) != IFSelect_RetDone) {
          throw std::runtime_error("this is not a STEP file that can be read");
        }
      }
      TopoDS_Shape read;
      {
        const timing::Stage transfer("stepPart.transfer");
        reader.TransferRoots();
        read = reader.OneShape();
      }
      if ((read.IsNull() || !TopExp_Explorer(read, TopAbs_FACE).More()) && tessellatedGeometry(content)) {
        throw std::runtime_error("the STEP file contains no solid: it holds only tessellated faces");
      }
      if (read.IsNull()) {
        throw std::runtime_error("the STEP file contains no shape");
      }
      const timing::Stage pieces("stepPart.pieces");
      return piecesOf(read);
    });
    std::filesystem::remove(file);
    imported.content = content;
    return imported;
  } catch (...) {
    std::filesystem::remove(file);
    throw;
  }
}

// The part is replayed from its first feature at every change: a file of thousands of faces would
// be read again each time. A file read stays while something holds it, a `StepImport::source` or
// `HeldImport::held`, and is shared by every import of the same text, as `Solid::copy` shares shapes.
std::mutex heldGuard;
std::vector<std::weak_ptr<const ReadStep>> heldReads;

std::shared_ptr<const ReadStep> heldRead(const std::string& content) {
  std::erase_if(heldReads, [](const auto& kept) { return kept.expired(); });
  for (const auto& kept : heldReads) {
    if (auto read = kept.lock(); read && read->content == content) {
      return read;
    }
  }
  return nullptr;
}

}  // namespace

detail::HeldImport detail::holdImport(const TopoDS_Shape& shape, std::string content) {
  const std::scoped_lock lock(heldGuard);
  std::shared_ptr<const ReadStep> found = heldRead(content);
  if (!found) {
    ReadStep read = guarded("importStep", [&] { return piecesOf(shape); });
    read.content = std::move(content);
    found = std::make_shared<const ReadStep>(std::move(read));
    heldReads.push_back(found);
  }
  return {found->pieces, found, found->repairs.size()};
}


namespace {
std::shared_mutex stepUnitHeld;
}

detail::StepWriteUnit::StepWriteUnit(const std::string& units, bool ap242) : inches_(units == "in"), ap242_(ap242) {
  if (inches_ || ap242_) {
    exclusive_ = std::unique_lock<std::shared_mutex>(stepUnitHeld);
  } else {
    shared_ = std::shared_lock<std::shared_mutex>(stepUnitHeld);
  }
}

void detail::StepWriteUnit::set() {
  setLength();
  setSchema();
}

void detail::StepWriteUnit::setLength() {
  if (inches_) {
    Interface_Static::SetCVal("write.step.unit", "INCH");
  }
}

void detail::StepWriteUnit::setSchema() {
  if (ap242_ && !schema_) {
    schema_ = Interface_Static::IVal("write.step.schema");
    Interface_Static::SetIVal("write.step.schema", 5);
  }
}

detail::StepWriteUnit::~StepWriteUnit() {
  if (inches_) {
    Interface_Static::SetCVal("write.step.unit", "MM");
  }
  if (schema_) {
    Interface_Static::SetIVal("write.step.schema", *schema_);
  }
}

double detail::stepValueScale(const std::string& units) { return units == "in" ? 1.0 / 25.4 : 1.0; }

std::string detail::stepText(const TopoDS_Shape& shape, const std::string& units, const std::string& product) {
  const auto file = scratchFile(".step");
  StepWriteUnit unit(units);
  STEPControl_Writer writer;
  unit.set();
  const bool transferred = writer.Transfer(shape, STEPControl_AsIs) == IFSelect_RetDone;
  if (transferred) {
    nameStepProducts(writer.Model(), product);
  }
  if (!transferred || writer.Write(file.string().c_str()) != IFSelect_RetDone) {
    std::filesystem::remove(file);
    throw std::runtime_error("the part could not be translated to STEP");
  }
  std::string content = contentOf(file);
  std::filesystem::remove(file);
  return content;
}

namespace {

// Raised when what `writeShapes` writes changes, and with `measuresFormat` when the pieces `piecesOf`
// makes change: a stored form of other pieces gives way to its STEP text, which is read again as an import
// of it would be. The library's version is left out: `BinTools` reads the formats it wrote before, and
// pieces read again after an upgrade keep their order and faces, which features name by rank.
constexpr int shapesFormat = 2;

std::string binaryEngine() { return "BinTools " + std::to_string(static_cast<int>(BinTools_FormatVersion_VERSION_4)); }

std::string shapesEngine() { return binaryEngine() + ", shapes " + std::to_string(shapesFormat); }

// The text key line of a stored form that is the content of its part, read from no other text.
const std::string ownShapesKey = "own";

bool isOwnShapes(std::string_view content) {
  const std::size_t first = content.find('\n');
  return first != std::string_view::npos && markers::after(content.substr(0, first), "shapes ").has_value() &&
         content.substr(first + 1).starts_with(ownShapesKey + "\n");
}

std::uint64_t fnv1a(std::string_view bytes, std::uint64_t hash = 14695981039346656037ULL) {
  for (const char byte : bytes) {
    hash = (hash ^ static_cast<unsigned char>(byte)) * 1099511628211ULL;
  }
  return hash;
}

std::string hex64(std::uint64_t value) {
  std::array<char, 17> hex{};
  std::snprintf(hex.data(), hex.size(), "%016llx", static_cast<unsigned long long>(value));
  return hex.data();
}

// Against a stored form altered after it was written, not against one made to deceive: FNV-1a is no
// cryptographic hash, and the rest of a part file is trusted as much.
std::string fingerprint(std::string_view key, std::string_view body) { return hex64(fnv1a(body, fnv1a(key))); }

constexpr std::string_view base64Digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

void appendBase64(std::string& out, std::string_view bytes) {
  out.reserve(out.size() + (bytes.size() + 2) / 3 * 4);
  std::size_t k = 0;
  for (; k + 2 < bytes.size(); k += 3) {
    const std::uint32_t word = (static_cast<std::uint32_t>(static_cast<unsigned char>(bytes[k])) << 16U) |
                               (static_cast<std::uint32_t>(static_cast<unsigned char>(bytes[k + 1])) << 8U) |
                               static_cast<std::uint32_t>(static_cast<unsigned char>(bytes[k + 2]));
    for (const unsigned shift : {18U, 12U, 6U, 0U}) {
      out.push_back(base64Digits[(word >> shift) & 63U]);
    }
  }
  if (const std::size_t left = bytes.size() - k; left > 0) {
    std::uint32_t word = static_cast<std::uint32_t>(static_cast<unsigned char>(bytes[k])) << 16U;
    if (left == 2) {
      word |= static_cast<std::uint32_t>(static_cast<unsigned char>(bytes[k + 1])) << 8U;
    }
    out.push_back(base64Digits[(word >> 18U) & 63U]);
    out.push_back(base64Digits[(word >> 12U) & 63U]);
    out.push_back(left == 2 ? base64Digits[(word >> 6U) & 63U] : '=');
    out.push_back('=');
  }
}

std::optional<std::string> fromBase64(std::string_view text) {
  std::array<int, 256> value{};
  value.fill(-1);
  for (std::size_t k = 0; k < base64Digits.size(); ++k) {
    value[static_cast<unsigned char>(base64Digits[k])] = static_cast<int>(k);
  }
  if (text.size() % 4 != 0) {
    return std::nullopt;
  }
  std::string bytes;
  bytes.reserve(text.size() / 4 * 3);
  for (std::size_t k = 0; k < text.size(); k += 4) {
    std::uint32_t word = 0;
    int padding = 0;
    for (std::size_t j = 0; j < 4; ++j) {
      const char c = text[k + j];
      if (c == '=' && k + 4 == text.size() && j >= 2) {
        ++padding;
        word <<= 6U;
        continue;
      }
      const int digit = value[static_cast<unsigned char>(c)];
      if (digit < 0 || padding > 0) {
        return std::nullopt;
      }
      word = (word << 6U) | static_cast<std::uint32_t>(digit);
    }
    bytes.push_back(static_cast<char>((word >> 16U) & 255U));
    if (padding < 2) {
      bytes.push_back(static_cast<char>((word >> 8U) & 255U));
    }
    if (padding < 1) {
      bytes.push_back(static_cast<char>(word & 255U));
    }
  }
  return bytes;
}

// The pieces in the library's binary form, after a header that names the format, the text the pieces
// were read from, what `piecesOf` counted, the face count of each piece, and the fingerprint of the body:
//   monge3d-shapes <format>\n<text key>\n<made solid> <left open>[ <repaired> <piece> <volume> <volume>...]\n<faces of each piece>\n<fingerprint>\n<base64>
// The repairs as the counts line ends with them, each volume by the bits of its double; nothing without one.
std::string repairsLine(const std::vector<StepRepair>& repairs) {
  if (repairs.empty()) {
    return {};
  }
  std::string line = " " + std::to_string(repairs.size());
  for (const StepRepair& repair : repairs) {
    for (const std::uint64_t value : {static_cast<std::uint64_t>(repair.solid), std::bit_cast<std::uint64_t>(repair.volumeBefore),
                                      std::bit_cast<std::uint64_t>(repair.volumeAfter)}) {
      line += ' ';
      line += std::to_string(value);
    }
  }
  return line;
}

std::string writeShapes(const ReadStep& read, const std::string& key) {
  TopoDS_Compound all;
  BRep_Builder builder;
  builder.MakeCompound(all);
  std::string header = "monge3d-shapes " + shapesEngine() + "\n" + key + "\n" + std::to_string(read.madeSolid) + " " +
                       std::to_string(read.leftOpen) + repairsLine(read.repairs) + "\n";
  for (std::size_t k = 0; k < read.pieces.size(); ++k) {
    builder.Add(all, read.pieces[k]);
    header += (k == 0 ? "" : " ") + std::to_string(countSubshapes(read.pieces[k], TopAbs_FACE));
  }
  // Without the meshes a display may have left on the faces: the stored form does not depend on what was shown.
  std::ostringstream binary(std::ios::binary);
  BinTools::Write(all, binary, Standard_False, Standard_False, BinTools_FormatVersion_VERSION_4);
  std::string body;
  appendBase64(body, binary.view());
  header += "\n" + fingerprint(key, body) + "\n";
  header.reserve(header.size() + body.size());
  header += body;
  return header;
}

// The numbers of a line, separated by single spaces; none when it holds anything else.
std::optional<std::vector<std::size_t>> numbersOf(std::string_view line) {
  std::vector<std::size_t> numbers;
  const char* at = line.data();
  const char* const end = at + line.size();
  while (at != end) {
    if (!numbers.empty() && *at++ != ' ') {
      return std::nullopt;
    }
    std::size_t value = 0;
    const auto [next, error] = std::from_chars(at, end, value);
    if (error != std::errc() || next == at) {
      return std::nullopt;
    }
    numbers.push_back(value);
    at = next;
  }
  return numbers;
}

// `key` is the line the header must give; `anyShapes` takes a form of any number after "shapes", which
// only a form that is a part's own content may: its pieces are not made again from a text, so a change of
// `piecesOf` leaves them as they were stored, and only the binary format must be one the reader knows.
std::optional<ReadStep> readShapes(std::string_view shapes, const std::string& key, bool anyShapes) {
  std::array<std::string_view, 5> lines;
  for (std::string_view& line : lines) {
    const std::size_t end = shapes.find('\n');
    if (end == std::string_view::npos) {
      return std::nullopt;
    }
    line = shapes.substr(0, end);
    shapes.remove_prefix(end + 1);
  }
  bool format = markers::is(lines[0], "shapes " + shapesEngine());
  if (anyShapes && !format) {
    const auto number = markers::after(lines[0], "shapes " + binaryEngine() + ", shapes ");
    format = number && !number->empty() && std::all_of(number->begin(), number->end(), [](char c) { return c >= '0' && c <= '9'; });
  }
  if (!format || lines[1] != key || lines[4] != fingerprint(key, shapes)) {
    return std::nullopt;
  }
  const auto counts = numbersOf(lines[2]);
  const auto faces = numbersOf(lines[3]);
  // The repairs only when there are some, so that an engine that knows none reads every other form.
  if (!counts || counts->size() < 2 || (counts->size() > 2 && ((*counts)[2] == 0 || counts->size() != 3 + 3 * (*counts)[2])) || !faces || faces->empty()) {
    return std::nullopt;
  }
  ReadStep read;
  read.madeSolid = (*counts)[0];
  read.leftOpen = (*counts)[1];
  for (std::size_t k = 3; k + 2 < counts->size(); k += 3) {
    read.repairs.push_back({(*counts)[k], std::bit_cast<double>(static_cast<std::uint64_t>((*counts)[k + 1])),
                            std::bit_cast<double>(static_cast<std::uint64_t>((*counts)[k + 2]))});
  }
  read.healed = read.repairs.size();
  const std::vector<std::size_t>& faceCounts = *faces;
  std::optional<std::string> bytes = fromBase64(shapes);
  if (!bytes) {
    return std::nullopt;
  }
  TopoDS_Shape all;
  {
    std::istringstream binary(std::move(*bytes), std::ios::binary);
    BinTools::Read(all, binary);
  }
  if (all.IsNull() || all.ShapeType() != TopAbs_COMPOUND) {
    return std::nullopt;
  }
  for (TopoDS_Iterator piece(all); piece.More(); piece.Next()) {
    read.pieces.push_back(piece.Value());
  }
  if (read.pieces.size() != faceCounts.size()) {
    return std::nullopt;
  }
  // Not checked here, which was most of the time of reading a text: `measureAll` checks them on its
  // threads at the first measure, which opening a part asks for.
  std::map<const TopoDS_TShape*, std::shared_ptr<SharedMeasures>> shared;
  for (std::size_t k = 0; k < read.pieces.size(); ++k) {
    const TopoDS_Shape& piece = read.pieces[k];
    if (piece.ShapeType() != TopAbs_SOLID || static_cast<std::size_t>(countSubshapes(piece, TopAbs_FACE)) != faceCounts[k]) {
      return std::nullopt;
    }
    read.stats.push_back(shared.try_emplace(piece.TShape().get(), std::make_shared<SharedMeasures>()).first->second);
  }
  return read;
}

}  // namespace

namespace {

// Each piece of `whole` alone, its content its stored form, sharing the measures of `whole`. Not yet held.
std::vector<std::shared_ptr<const ReadStep>> ownPieces(const ReadStep& whole) {
  std::vector<std::shared_ptr<const ReadStep>> made;
  for (std::size_t k = 0; k < whole.pieces.size(); ++k) {
    ReadStep one;
    one.pieces = {whole.pieces[k]};
    one.stats = {whole.stats[k]};
    if (k == 0) {
      one.madeSolid = whole.madeSolid;
      one.leftOpen = whole.leftOpen;
    }
    for (const StepRepair& repair : whole.repairs) {
      if (repair.solid == k) {
        one.repairs.push_back({0, repair.volumeBefore, repair.volumeAfter});
      }
    }
    one.healed = one.repairs.size();
    one.content = guarded("store shapes", [&] { return writeShapes(one, ownShapesKey); });
    one.own = true;
    made.push_back(std::make_shared<const ReadStep>(std::move(one)));
  }
  return made;
}

}  // namespace

detail::OwnImport detail::ownImport(const TopoDS_Shape& shape) {
  const ReadStep read = guarded("importStep", [&] { return piecesOf(shape, false); });
  auto pieces = std::make_shared<const std::vector<std::shared_ptr<const ReadStep>>>(ownPieces(read));
  OwnImport made{read.pieces, {}, pieces};
  for (const auto& piece : *pieces) {
    made.contents.push_back(piece->content);
  }
  const std::scoped_lock lock(heldGuard);
  heldReads.insert(heldReads.end(), pieces->begin(), pieces->end());
  return made;
}

bool isStoredShapes(std::string_view content) { return isOwnShapes(content); }

std::string textKey(std::string_view text) { return std::to_string(text.size()) + ":" + hex64(fnv1a(text)); }

std::string base64Of(std::string_view bytes) {
  std::string out;
  appendBase64(out, bytes);
  return out;
}

std::optional<std::string> bytesOfBase64(std::string_view text) { return fromBase64(text); }

std::string hashOf(std::string_view text) { return hex64(fnv1a(text)); }

namespace {

// Raised when `Solid::stats`, `volumeProperties`, `surfaceProperties` or the pieces `piecesOf` makes
// (then with `shapesFormat`) change what a text measures to, so that measures saved by another version
// are worked out anew.
constexpr int measuresFormat = 3;

std::string measuringEngine() { return std::string("Open CASCADE ") + OCC_VERSION_COMPLETE + ", measures " + std::to_string(measuresFormat); }

bool plausible(const ShapeStats& stats) {
  return std::isfinite(stats.volume) && std::isfinite(stats.area) && stats.volume >= 0.0 && stats.area >= 0.0;
}

}  // namespace

std::optional<ImportedMeasures> importedMeasures(const std::shared_ptr<const void>& source) {
  const auto read = std::static_pointer_cast<const ReadStep>(source);
  if (!read) {
    return std::nullopt;
  }
  ImportedMeasures measures{measuringEngine(), {}};
  for (std::size_t k = 0; k < read->pieces.size(); ++k) {
    const auto& memo = read->stats[k]->stats;
    if (!memo || !memo->hasMass || !memo->hasValidity || !reusableFor(*memo, read->pieces[k])) {
      return std::nullopt;
    }
    ShapeStats piece = memo->stats;
    piece.faces = countSubshapes(read->pieces[k], TopAbs_FACE);
    piece.edges = countSubshapes(read->pieces[k], TopAbs_EDGE);
    measures.pieces.push_back(piece);
  }
  return measures;
}

bool seedMeasures(const std::shared_ptr<const void>& source, const ImportedMeasures& measures) {
  const auto read = std::static_pointer_cast<const ReadStep>(source);
  if (!read || measures.engine != measuringEngine() || measures.pieces.size() != read->pieces.size()) {
    const timing::Stage refused(!read || measures.engine != measuringEngine() ? "measures.otherEngine" : "measures.otherPieceCount");
    return false;
  }
  // All or none: a piece that does not look like the one measured puts the order of the pieces in doubt.
  for (std::size_t k = 0; k < read->pieces.size(); ++k) {
    const ShapeStats& saved = measures.pieces[k];
    if (!plausible(saved) || saved.faces != countSubshapes(read->pieces[k], TopAbs_FACE) ||
        saved.edges != countSubshapes(read->pieces[k], TopAbs_EDGE)) {
      const timing::Stage refused("measures.otherPiece");
      return false;
    }
  }
  for (std::size_t k = 0; k < read->pieces.size(); ++k) {
    auto& memo = read->stats[k]->stats;
    if (memo && memo->hasMass && reusableFor(*memo, read->pieces[k])) {
      continue;
    }
    // The validity is the checker's, when it ran as the text was read, never the file's: pieces read from
    // their stored form are checked at their first measure.
    const bool checked = memo && memo->hasValidity && reusableFor(*memo, read->pieces[k]);
    ShapeStats stats = measures.pieces[k];
    stats.valid = checked && memo->stats.valid;
    memo = StatsMemo{read->pieces[k], stats, checked, true, false};
  }
  return true;
}

std::optional<StoredShapes> importedShapes(const std::shared_ptr<const void>& source) {
  const auto read = std::static_pointer_cast<const ReadStep>(source);
  if (!read || read->pieces.empty() || read->own) {
    return std::nullopt;
  }
  const std::scoped_lock lock(heldGuard);
  if (!read->shapes) {
    try {
      const timing::Stage writing("shapes.write");
      std::string text = guarded("store shapes", [&] { return writeShapes(*read, textKey(read->content)); });
      read->shapesKey = textKey(text);
      read->shapes = std::make_shared<const std::string>(std::move(text));
    } catch (const std::exception&) {
      // Remembered, so that every later snapshot does not fail again: the STEP text is enough to save.
      const timing::Stage failed("shapes.writeFailed");
      read->shapes = std::make_shared<const std::string>();
    }
  }
  if (read->shapes->empty()) {
    return std::nullopt;
  }
  return StoredShapes{read->shapes, read->shapesKey};
}

std::shared_ptr<const void> holdShapes(const std::string& content, const std::string& shapes) {
  const std::scoped_lock lock(heldGuard);
  if (std::shared_ptr<const ReadStep> found = heldRead(content)) {
    return found;
  }
  std::optional<ReadStep> read;
  try {
    const timing::Stage reading("shapes.read");
    read = guarded("read stored shapes", [&] { return readShapes(shapes, textKey(content), false); });
  } catch (const std::exception&) {
    read.reset();
  }
  if (read) {
    read->content = content;
  }
  if (!read) {
    // Left for the STEP text.
    const timing::Stage refused("shapes.refused");
    return nullptr;
  }
  // Kept as given, so that the part saved again names the same text.
  read->shapes = std::make_shared<const std::string>(shapes);
  read->shapesKey = textKey(shapes);
  auto held = std::make_shared<const ReadStep>(std::move(*read));
  heldReads.push_back(held);
  return held;
}

namespace {

// Under `heldGuard`.
std::shared_ptr<const ReadStep> heldOrRead(const std::string& content) {
  std::shared_ptr<const ReadStep> found = heldRead(content);
  if (!found && isOwnShapes(content)) {
    std::optional<ReadStep> read;
    {
      const timing::Stage reading("shapes.readOwn");
      read = guarded("read stored shapes", [&] { return readShapes(content, ownShapesKey, true); });
    }
    if (!read) {
      throw std::runtime_error("the shapes stored for this part cannot be read: written by another program, or altered");
    }
    read->content = content;
    read->own = true;
    found = std::make_shared<const ReadStep>(std::move(*read));
    heldReads.push_back(found);
  } else if (!found) {
    found = std::make_shared<const ReadStep>(readStep(content));
    heldReads.push_back(found);
  }
  return found;
}

}  // namespace

SplitImport splitImport(const std::string& content) {
  const std::scoped_lock lock(heldGuard);
  const std::shared_ptr<const ReadStep> found = heldOrRead(content);
  SplitImport result;
  for (const TopoDS_Shape& piece : found->pieces) {
    result.faces.push_back(static_cast<std::size_t>(countSubshapes(piece, TopAbs_FACE)));
  }
  if (found->pieces.size() < 2) {
    result.held = found;
    return result;
  }
  const timing::Stage writing("shapes.split");
  auto pieces = std::make_shared<std::vector<std::shared_ptr<const ReadStep>>>(ownPieces(*found));
  for (const auto& piece : *pieces) {
    result.contents.push_back(piece->content);
  }
  heldReads.insert(heldReads.end(), pieces->begin(), pieces->end());
  pieces->push_back(found);
  result.held = std::shared_ptr<const void>(std::move(pieces));
  return result;
}

StepImport importStep(const std::string& content, const std::string& namePrefix, std::size_t firstRank) {
  const std::scoped_lock lock(heldGuard);
  const std::shared_ptr<const ReadStep> found = heldOrRead(content);
  const ReadStep& read = *found;
  StepImport result;
  result.madeSolid = read.madeSolid;
  result.leftOpen = read.leftOpen;
  result.healed = read.healed;
  result.repairs = read.repairs;
  std::size_t rank = firstRank;
  for (std::size_t index = 0; index < read.pieces.size(); ++index) {
    const TopoDS_Shape& piece = read.pieces[index];
    auto impl = std::make_unique<Solid::Impl>();
    impl->shape = piece;
    impl->stats = read.stats[index];
    const int count = countSubshapes(piece, TopAbs_FACE);
    for (int id = 1; id <= count; ++id) {
      impl->faceNames.push_back(namePrefix + "#" + std::to_string(++rank));
    }
    result.solids.push_back(Solid(std::move(impl)));
  }
  result.source = found;
  return result;
}

namespace {

std::vector<TopoDS_Shape> bodiesOfStep(const std::string& content) {
  const auto file = scratchFile(".step");
  std::ofstream(file, std::ios::binary) << content;
  TopoDS_Shape read;
  try {
    STEPControl_Reader reader;
    stepReaderSettings();
    if (reader.ReadFile(file.string().c_str()) != IFSelect_RetDone) {
      throw std::runtime_error("this is not a STEP file that can be read");
    }
    reader.TransferRoots();
    read = reader.OneShape();
  } catch (...) {
    std::filesystem::remove(file);
    throw;
  }
  std::filesystem::remove(file);
  if (read.IsNull()) {
    throw std::runtime_error("the STEP file contains no shape");
  }
  std::vector<TopoDS_Shape> bodies;
  TopTools_IndexedMapOfShape seen;
  for (const TopoDS_Shape& solid : solidsOf(read)) {
    if (std::none_of(bodies.begin(), bodies.end(), [&](const TopoDS_Shape& kept) { return kept.IsSame(solid); })) {
      bodies.push_back(solid);
      TopExp::MapShapes(solid, TopAbs_FACE, seen);
    }
  }
  // Sheets of one file meet along their edges: each stays the body it was written as.
  for (TopExp_Explorer shell(read, TopAbs_SHELL, TopAbs_SOLID); shell.More(); shell.Next()) {
    bool known = false;
    for (TopExp_Explorer face(shell.Current(), TopAbs_FACE); face.More() && !known; face.Next()) {
      known = seen.Contains(face.Current());
    }
    if (!known) {
      TopExp::MapShapes(shell.Current(), TopAbs_FACE, seen);
      bodies.push_back(shell.Current());
    }
  }
  BRep_Builder builder;
  for (TopExp_Explorer face(read, TopAbs_FACE, TopAbs_SHELL); face.More(); face.Next()) {
    if (!seen.Contains(face.Current())) {
      seen.Add(face.Current());
      TopoDS_Shell shell;
      builder.MakeShell(shell);
      builder.Add(shell, face.Current());
      bodies.push_back(shell);
    }
  }
  if (bodies.empty()) {
    throw std::runtime_error("the STEP file contains no body");
  }
  for (TopoDS_Shape& body : bodies) {
    if (BRepCheck_Analyzer(body).IsValid()) {
      continue;
    }
    ShapeFix_Shape fix(body);
    fix.Perform();
    if (!BRepCheck_Analyzer(fix.Shape()).IsValid()) {
      throw std::runtime_error("a body of the STEP file is not valid, and could not be repaired");
    }
    body = fix.Shape();
  }
  return bodies;
}

// The part is replayed whole at each change: the files read last are kept, by their text.
std::mutex bodiesGuard;
std::vector<std::pair<std::string, std::vector<TopoDS_Shape>>> bodiesRead;
constexpr std::size_t bodiesKept = 64;

}  // namespace

std::vector<Solid> importStepBodies(const std::string& content, const std::string& namePrefix) {
  std::vector<TopoDS_Shape> shapes;
  {
    const std::scoped_lock lock(bodiesGuard);
    const auto found = std::find_if(bodiesRead.begin(), bodiesRead.end(), [&](const auto& kept) { return kept.first == content; });
    if (found != bodiesRead.end()) {
      shapes = found->second;
    }
  }
  if (shapes.empty()) {
    shapes = guarded("importStep", [&] { return bodiesOfStep(content); });
    const std::scoped_lock lock(bodiesGuard);
    if (bodiesRead.size() >= bodiesKept) {
      bodiesRead.erase(bodiesRead.begin());
    }
    bodiesRead.emplace_back(content, shapes);
  }
  std::vector<Solid> result;
  std::size_t rank = 0;
  for (const TopoDS_Shape& shape : shapes) {
    auto impl = std::make_unique<Solid::Impl>();
    impl->shape = shape;
    const int count = countSubshapes(shape, TopAbs_FACE);
    for (int id = 1; id <= count; ++id) {
      impl->faceNames.push_back(namePrefix + "#" + std::to_string(++rank));
    }
    result.push_back(Solid(std::move(impl)));
  }
  return result;
}


FaceDeviation measureDeviation(const Pick& target, std::span<const Pick> references, double deflection) {
  return guarded("deviation", [&] {
    if (target.solid == nullptr || target.kind != EntityKind::Face) throw std::invalid_argument("a deviation is measured from a face");
    if (references.empty()) throw std::invalid_argument("a deviation is measured to a reference");
    if (!(deflection > 0.0)) throw std::invalid_argument("the deflection of a deviation mesh must be positive");
    std::optional<Frame> plane;
    std::vector<TopoDS_Face> faces;
    bool others = false;
    TopoDS_Compound compound;
    BRep_Builder builder;
    builder.MakeCompound(compound);
    for (const Pick& reference : references) {
      if (reference.axis) throw std::invalid_argument("a deviation is measured to faces, edges, curves, points or a plane, not to an axis");
      if (reference.plane) {
        if (references.size() > 1) throw std::invalid_argument("a deviation is measured to one plane alone");
        plane = reference.plane;
        continue;
      }
      const TopoDS_Shape shape = shapeOfPick(reference);
      if (shape.ShapeType() == TopAbs_FACE) {
        faces.push_back(TopoDS::Face(shape));
      } else {
        others = true;
      }
      builder.Add(compound, shape);
    }
    if (!faces.empty() && others) throw std::invalid_argument("the references of a deviation are faces, or else edges, curves and points");
    // Meshed on a copy: the faces of the solid are shared with its copies and with the meshing threads.
    const TopoDS_Face face = TopoDS::Face(BRepBuilderAPI_Copy(faceById(MeasureAccess::shape(*target.solid), target.id), true, false).Shape());
    const BRepMesh_IncrementalMesh meshed(face, deflection, false, 0.3, false);
    TopLoc_Location location;
    const Handle(Poly_Triangulation) mesh = BRep_Tool::Triangulation(face, location);
    if (mesh.IsNull() || mesh->NbTriangles() == 0) throw std::runtime_error("the face could not be meshed for its deviation");
    FaceDeviation result;
    result.isSigned = plane.has_value() || !faces.empty();
    const auto normalOf = [](const TopoDS_Face& on, double pu, double pv) -> std::optional<gp_Dir> {
      const BRepAdaptor_Surface adaptor(on);
      BRepLProp_SLProps props(adaptor, pu, pv, 1, 1e-9);
      if (!props.IsNormalDefined()) return std::nullopt;
      return on.Orientation() == TopAbs_REVERSED ? props.Normal().Reversed() : props.Normal();
    };
    // Where the nearest point is on a boundary of the reference, the side is that of the node against
    // the surface of the nearest reference face, read where the node projects on it.
    const auto sideOnBoundary = [&](const gp_Pnt& node, const gp_Pnt& at) -> double {
      const TopoDS_Face* nearest = nullptr;
      double best = std::numeric_limits<double>::infinity();
      for (const TopoDS_Face& candidate : faces) {
        BRepExtrema_DistShapeShape probe(BRepBuilderAPI_MakeVertex(at).Vertex(), candidate);
        if (probe.IsDone() && probe.NbSolution() > 0 && probe.Value() < best) {
          best = probe.Value();
          nearest = &candidate;
        }
      }
      if (nearest == nullptr) return 0.0;
      TopLoc_Location placed;
      const Handle(Geom_Surface) surface = BRep_Tool::Surface(*nearest, placed);
      const gp_Pnt2d uv = ShapeAnalysis_Surface(surface).ValueOfUV(node.Transformed(placed.Transformation().Inverted()), 1e-7);
      const auto normal = normalOf(*nearest, uv.X(), uv.Y());
      if (!normal) return 0.0;
      const gp_Pnt foot = surface->Value(uv.X(), uv.Y()).Transformed(placed.Transformation());
      return gp_Vec(foot, node).Dot(gp_Vec(*normal));
    };
    BRepExtrema_DistShapeShape extrema;
    extrema.LoadS2(compound);
    std::vector<gp_Pnt> points;
    for (int index = 1; index <= mesh->NbNodes(); ++index) points.push_back(mesh->Node(index).Transformed(location.Transformation()));
    std::vector<std::array<std::uint32_t, 3>> triangles;
    const bool reversed = face.Orientation() == TopAbs_REVERSED;
    for (int index = 1; index <= mesh->NbTriangles(); ++index) {
      int a = 0, b = 0, c = 0;
      mesh->Triangle(index).Get(a, b, c);
      if (reversed) std::swap(b, c);
      triangles.push_back({static_cast<std::uint32_t>(a - 1), static_cast<std::uint32_t>(b - 1), static_cast<std::uint32_t>(c - 1)});
    }
    // A mesh within a deflection leaves a flat or ruled face with nodes on its boundary only, where the
    // deviation would be read and nowhere between: triangles are bisected on their longest side until no
    // side is longer than five deflections, the new nodes taken onto the face.
    {
      TopLoc_Location placed;
      const Handle(Geom_Surface) surface = BRep_Tool::Surface(face, placed);
      ShapeAnalysis_Surface onto(surface);
      const double spacing = 5.0 * deflection;
      std::map<std::pair<std::uint32_t, std::uint32_t>, std::uint32_t> middles;
      for (std::size_t index = 0; index < triangles.size() && points.size() < 200000; ++index) {
        auto& corners = triangles[index];
        int longest = -1;
        double most = spacing;
        for (int side = 0; side < 3; ++side) {
          const double run = points[corners[side]].Distance(points[corners[(side + 1) % 3]]);
          if (run > most) {
            most = run;
            longest = side;
          }
        }
        if (longest < 0) continue;
        const std::uint32_t from = corners[longest];
        const std::uint32_t to = corners[(longest + 1) % 3];
        const std::uint32_t across = corners[(longest + 2) % 3];
        const std::pair<std::uint32_t, std::uint32_t> key{std::min(from, to), std::max(from, to)};
        auto found = middles.find(key);
        if (found == middles.end()) {
          const gp_Pnt middle((points[from].XYZ() + points[to].XYZ()) / 2.0);
          const gp_Pnt local = middle.Transformed(placed.Transformation().Inverted());
          const gp_Pnt2d uv = onto.ValueOfUV(local, 1e-7);
          points.push_back(surface->Value(uv.X(), uv.Y()).Transformed(placed.Transformation()));
          found = middles.emplace(key, static_cast<std::uint32_t>(points.size() - 1)).first;
        }
        const std::uint32_t middle = found->second;
        corners = {from, middle, across};
        triangles.push_back({middle, to, across});
        --index;
      }
    }
    for (const gp_Pnt& node : points) {
      result.positions.insert(result.positions.end(), {node.X(), node.Y(), node.Z()});
      if (plane) {
        result.distances.push_back(gp_Vec(toPnt(plane->origin), node).Dot(gp_Vec(toDir(plane->normal))));
        continue;
      }
      extrema.LoadS1(BRepBuilderAPI_MakeVertex(node).Vertex());
      if (!extrema.Perform() || extrema.NbSolution() == 0) throw std::runtime_error("the deviation of a point of the face could not be measured");
      double distance = extrema.Value();
      if (!faces.empty() && distance > 1e-12) {
        const gp_Pnt at = extrema.PointOnShape2(1);
        double side = 0.0;
        if (extrema.SupportTypeShape2(1) == BRepExtrema_IsInFace) {
          double u = 0.0, v = 0.0;
          extrema.ParOnFaceS2(1, u, v);
          if (const auto normal = normalOf(TopoDS::Face(extrema.SupportOnShape2(1)), u, v)) side = gp_Vec(at, node).Dot(gp_Vec(*normal));
        } else {
          side = sideOnBoundary(node, at);
        }
        if (side < 0.0) distance = -distance;
      }
      result.distances.push_back(std::abs(distance) < 1e-9 ? 0.0 : distance);
    }
    for (const auto& corners : triangles) result.triangles.insert(result.triangles.end(), corners.begin(), corners.end());
    return result;
  });
}

}  // namespace kernel
