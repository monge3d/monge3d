// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <map>
#include <numbers>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

#include <unistd.h>

#include <BRepAlgoAPI_Common.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRep_Builder.hxx>
#include <Geom_Plane.hxx>
#include <TopLoc_Location.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepAlgoAPI_Cut.hxx>
#include <BRepBuilderAPI_MakePolygon.hxx>
#include <BRepGProp.hxx>
#include <BRepOffsetAPI_ThruSections.hxx>
#include <GProp_GProps.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepBuilderAPI_MakeSolid.hxx>
#include <BRepBuilderAPI_NurbsConvert.hxx>
#include <BRepBuilderAPI_Sewing.hxx>
#include <BRepAlgoAPI_Fuse.hxx>
#include <BRepFilletAPI_MakeChamfer.hxx>
#include <BRepFilletAPI_MakeFillet.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRepPrimAPI_MakePrism.hxx>
#include <BRepPrimAPI_MakeSphere.hxx>
#include <BRepPrimAPI_MakeTorus.hxx>
#include <BRep_Tool.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepLib.hxx>
#include <Geom2d_Line.hxx>
#include <Geom_BSplineSurface.hxx>
#include <Geom_CylindricalSurface.hxx>
#include <Geom_Curve.hxx>
#include <gp.hxx>
#include <gp_Ax3.hxx>
#include <Standard_Failure.hxx>
#include <IFSelect_ReturnStatus.hxx>
#include <STEPControl_Reader.hxx>
#include <STEPControl_Writer.hxx>
#include <ShapeFix_Solid.hxx>
#include <ShapeUpgrade_UnifySameDomain.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Shell.hxx>
#include <TopoDS_Vertex.hxx>
#include <gp_Pln.hxx>
#include <gp_Ax2.hxx>
#include <gp_Pnt.hxx>

#include "kernel/solid.hpp"
#include "kernel_internal.hpp"
#include "stage_timing.hpp"

// Inputs on which the library's offset and face removal misbehave on imported parts, rebuilt here from
// primitives and passed through STEP as an import would be.

namespace kernel {
struct MeasureAccess {
  static const TopoDS_Shape& shape(const Solid& solid) { return solid.impl_->shape; }
};
}  // namespace kernel

using Catch::Matchers::WithinAbs;
using Catch::Matchers::WithinRel;
using std::numbers::pi;

namespace {

kernel::Solid imported(const TopoDS_Shape& shape) {
  const auto file = std::filesystem::temp_directory_path() / ("offset-input-" + std::to_string(::getpid()) + ".step");
  STEPControl_Writer writer;
  REQUIRE(writer.Transfer(shape, STEPControl_AsIs) == IFSelect_RetDone);
  REQUIRE(writer.Write(file.string().c_str()) == IFSelect_RetDone);
  kernel::Solid read = kernel::Solid::readStep(file);
  std::filesystem::remove(file);
  return read;
}

double dot(const std::array<double, 3>& a, const std::array<double, 3>& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

std::uint32_t planeFacing(const kernel::Solid& solid, const std::array<double, 3>& at, const std::array<double, 3>& normal) {
  const auto nearest = solid.nearestFace(at);
  const kernel::FaceGeometry geometry = solid.faceGeometry(nearest.face);
  REQUIRE(geometry.kind == kernel::FaceGeometry::Kind::Plane);
  REQUIRE(dot(geometry.direction, normal) > 0.999);
  return nearest.face;
}

// The outward normal of every planar face, by name.
std::map<std::string, std::array<double, 3>> planeNormals(const kernel::Solid& solid) {
  std::map<std::string, std::array<double, 3>> normals;
  const std::vector<std::string> names = solid.faceNames();
  for (std::uint32_t id = 1; id <= names.size(); ++id) {
    const kernel::FaceGeometry geometry = solid.faceGeometry(id, false);
    if (geometry.kind == kernel::FaceGeometry::Kind::Plane) {
      normals[names[id - 1]] = geometry.direction;
    }
  }
  return normals;
}

// Every planar face of `before` still there faces the same way.
void sensesKept(const kernel::Solid& before, const kernel::Solid& after) {
  const auto was = planeNormals(before);
  const std::vector<std::string> names = after.faceNames();
  for (std::uint32_t id = 1; id <= names.size(); ++id) {
    const kernel::FaceGeometry geometry = after.faceGeometry(id, false);
    if (geometry.kind != kernel::FaceGeometry::Kind::Plane) {
      continue;
    }
    for (const auto& [name, normal] : was) {
      const std::string& known = names[id - 1];
      if (known == name || known.starts_with(name + ";(") || known.starts_with(name + "#")) {
        INFO(known);
        CHECK(dot(geometry.direction, normal) > 0.999);
      }
    }
  }
}

// Two blocks stacked with an overlap, so that the plane z = 0 carries the underside of the upper one
// (x 0 to 30, facing down) and the top of the lower one (x 60 to 90, facing up). The wall x = 60 of
// the upper block meets the lower top in a concave edge blended `radius`; its top edge is chamfered
// `chamfer`, so that the blend cannot ride along a move of the wall.
TopoDS_Shape stepped(double radius, double chamfer) {
  const TopoDS_Shape upper = BRepPrimAPI_MakeBox(gp_Pnt(0, 0, 0), gp_Pnt(60, 40, 10)).Shape();
  const TopoDS_Shape lower = BRepPrimAPI_MakeBox(gp_Pnt(30, 0, -10), gp_Pnt(90, 40, 0)).Shape();
  ShapeUpgrade_UnifySameDomain unify(BRepAlgoAPI_Fuse(upper, lower).Shape(), true, true, false);
  unify.Build();
  TopoDS_Shape body = unify.Shape();
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(body, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  const auto edgeAt = [&](double x, double z) {
    for (int id = 1; id <= edgeFaces.Extent(); ++id) {
      TopoDS_Vertex first;
      TopoDS_Vertex last;
      TopExp::Vertices(TopoDS::Edge(edgeFaces.FindKey(id)), first, last);
      const gp_Pnt a = BRep_Tool::Pnt(first);
      const gp_Pnt b = BRep_Tool::Pnt(last);
      if (std::abs(a.X() - x) < 1e-9 && std::abs(b.X() - x) < 1e-9 && std::abs(a.Z() - z) < 1e-9 && std::abs(b.Z() - z) < 1e-9) {
        return std::pair{TopoDS::Edge(edgeFaces.FindKey(id)), TopoDS::Face(edgeFaces(id).First())};
      }
    }
    FAIL("no edge along y at x " << x << ", z " << z);
    return std::pair{TopoDS_Edge(), TopoDS_Face()};
  };
  if (chamfer > 0.0) {
    const auto [edge, face] = edgeAt(60, 10);
    BRepFilletAPI_MakeChamfer chamfered(body);
    chamfered.Add(chamfer, chamfer, edge, face);
    body = chamfered.Shape();
    edgeFaces.Clear();
    TopExp::MapShapesAndAncestors(body, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  }
  BRepFilletAPI_MakeFillet blended(body);
  blended.Add(radius, edgeAt(60, 0).first);
  return blended.Shape();
}

}  // namespace

TEST_CASE("a blend deleted beside a face whose plane carries a face facing the other way keeps every name on its face", "[sync-offset-input]") {
  const double r = 2.0;
  const kernel::Solid body = imported(stepped(r, 0.0));
  REQUIRE(body.stats().valid);
  const double before = body.stats().volume;
  const double blendSection = (1.0 - pi / 4.0) * r * r;
  CHECK_THAT(before, WithinRel(2.0 * 60.0 * 40.0 * 10.0 + blendSection * 40.0, 1e-6));
  const auto blend = body.nearestFace({60.0 + r * (1.0 - std::sqrt(0.5)), 20.0, r * (1.0 - std::sqrt(0.5))});
  REQUIRE(body.faceGeometry(blend.face).kind == kernel::FaceGeometry::Kind::Cylinder);
  const std::array<std::uint32_t, 1> removed{blend.face};
  const kernel::Solid sharp = body.facesDeleted(removed);
  CHECK(sharp.stats().valid);
  CHECK_THAT(sharp.stats().volume, WithinRel(before - blendSection * 40.0, 1e-6));
  CHECK(sharp.stats().faces == body.stats().faces - 1);
  sensesKept(body, sharp);
  const std::string under = body.faceNames()[planeFacing(body, {10.0, 20.0, 0.0}, {0.0, 0.0, -1.0}) - 1];
  const std::string top = body.faceNames()[planeFacing(body, {80.0, 20.0, 0.0}, {0.0, 0.0, 1.0}) - 1];
  CHECK(sharp.faceNames()[planeFacing(sharp, {10.0, 20.0, 0.0}, {0.0, 0.0, -1.0}) - 1] == under);
  CHECK(sharp.faceNames()[planeFacing(sharp, {80.0, 20.0, 0.0}, {0.0, 0.0, 1.0}) - 1] == top);
}

TEST_CASE("a wall moved with its blend set aside leaves the face across its plane where it was", "[sync-offset-input]") {
  const double r = 2.0;
  const double c = 2.0;
  const kernel::Solid body = imported(stepped(r, c));
  REQUIRE(body.stats().valid);
  const double before = body.stats().volume;
  const std::uint32_t wall = planeFacing(body, {60.0, 20.0, 5.0}, {1.0, 0.0, 0.0});
  const std::string under = body.faceNames()[planeFacing(body, {10.0, 20.0, 0.0}, {0.0, 0.0, -1.0}) - 1];
  const std::array<std::uint32_t, 1> moved{wall};
  // The strip the wall sweeps, between the lower top and the chamfer, which keeps its plane; the blend
  // only translates.
  for (const auto& [distance, change] : {std::pair{1.0, 40.0 * (10.0 - c - 0.5)}, std::pair{-1.0, -40.0 * (10.0 - c + 0.5)}}) {
    INFO("distance " << distance);
    const std::uint64_t faults = kernel::geometryFaults();
    const kernel::Solid result = body.regionOffset(moved, distance);
    CHECK(kernel::geometryFaults() == faults);
    CHECK(result.stats().valid);
    CHECK_THAT(result.stats().volume, WithinRel(before + change, 1e-6));
    CHECK(result.stats().faces == body.stats().faces);
    CHECK(result.stats().edges == body.stats().edges);
    const auto onWall = result.nearestFace({60.0 + distance, 20.0, 5.0});
    CHECK(result.faceNames()[onWall.face - 1] == body.faceNames()[wall - 1]);
    CHECK(dot(result.faceGeometry(onWall.face, false).direction, {1.0, 0.0, 0.0}) > 0.999);
    CHECK_THAT(result.faceGeometry(onWall.face, false).point[0], WithinAbs(60.0 + distance, 1e-6));
    const std::uint32_t still = planeFacing(result, {10.0, 20.0, 0.0}, {0.0, 0.0, -1.0});
    CHECK(result.faceNames()[still - 1] == under);
    CHECK_THAT(result.faceGeometry(still).area, WithinRel(30.0 * 40.0, 1e-6));
    CHECK_THAT(result.faceGeometry(still).point[2], WithinAbs(0.0, 1e-9));
    sensesKept(body, result);
  }
}

TEST_CASE("a spherical corner whose surface has its pole just off the corner is offset or refused, never a fault", "[sync-offset-input]") {
  // The octant of a ball of radius 10 at the origin, its sphere tilted by a degree so that the pole lies
  // just outside the corner, as on a corner of three blends read from STEP.
  const double radius = 10.0;
  const double tilt = pi / 180.0;
  const gp_Dir axis(-std::sin(tilt) * std::sqrt(0.5), -std::sin(tilt) * std::sqrt(0.5), std::cos(tilt));
  const TopoDS_Shape ball = BRepPrimAPI_MakeSphere(gp_Ax2(gp_Pnt(0, 0, 0), axis), radius).Shape();
  const TopoDS_Shape octant = BRepAlgoAPI_Common(BRepPrimAPI_MakeBox(gp_Pnt(0, 0, 0), gp_Pnt(20, 20, 20)).Shape(), ball).Shape();
  const kernel::Solid body = imported(octant);
  REQUIRE(body.stats().valid);
  const double ballVolume = 4.0 / 3.0 * pi * radius * radius * radius;
  CHECK_THAT(body.stats().volume, WithinRel(ballVolume / 8.0, 1e-6));
  int spheres = 0;
  for (std::uint32_t id = 1; id <= body.faceNames().size(); ++id) {
    spheres += body.faceGeometry(id, false).kind == kernel::FaceGeometry::Kind::Sphere ? 1 : 0;
  }
  REQUIRE(spheres >= 1);
  const std::uint32_t side = planeFacing(body, {0.0, 3.0, 3.0}, {-1.0, 0.0, 0.0});
  const std::array<std::uint32_t, 1> moved{side};
  // A quarter of the slab of the ball between the planes x = 0 and x = -d or d.
  const double slab = pi * (radius * radius - 1.0 / 3.0) / 4.0;
  for (const auto& [distance, change] : {std::pair{1.0, slab}, std::pair{-1.0, -slab}}) {
    INFO("distance " << distance);
    const std::uint64_t faults = kernel::geometryFaults();
    // The offset may refuse the octant; it must never fault on it.
    std::optional<kernel::Solid> offset;
    try {
      offset = body.facesOffset(moved, distance);
    } catch (const std::runtime_error& refusal) {
      INFO(refusal.what());
      CHECK(std::string(refusal.what()).find("cannot follow") != std::string::npos);
    }
    CHECK(kernel::geometryFaults() == faults);
    if (!offset) {
      continue;
    }
    const kernel::Solid& result = *offset;
    CHECK(result.stats().valid);
    CHECK_THAT(result.stats().volume, WithinRel(ballVolume / 8.0 + change, 1e-6));
    CHECK(result.stats().faces == body.stats().faces);
    const auto onSide = result.nearestFace({-distance, 3.0, 3.0});
    CHECK(result.faceNames()[onSide.face - 1] == body.faceNames()[side - 1]);
    CHECK(dot(result.faceGeometry(onSide.face, false).direction, {-1.0, 0.0, 0.0}) > 0.999);
    CHECK_THAT(result.faceGeometry(onSide.face, false).point[0], WithinAbs(-distance, 1e-6));
    const auto round = result.nearestFace({5.0, 5.0, 5.0});
    const kernel::FaceGeometry sphere = result.faceGeometry(round.face, false);
    CHECK(sphere.kind == kernel::FaceGeometry::Kind::Sphere);
    CHECK_THAT(sphere.radius, WithinAbs(radius, 1e-9));
    CHECK(result.faceNames()[round.face - 1] == body.faceNames()[body.nearestFace({5.0, 5.0, 5.0}).face - 1]);
  }
}

namespace {

// A square 20 wide at z = 0 and z = 10 lofted through one 24 wide at z = 5: four curved freeform
// sides whose edges up the corners are freeform curves, between a planar bottom and top.
TopoDS_Shape bulged() {
  BRepOffsetAPI_ThruSections loft(true, false);
  for (const auto& [half, z] : {std::pair{10.0, 0.0}, std::pair{12.0, 5.0}, std::pair{10.0, 10.0}}) {
    loft.AddWire(BRepBuilderAPI_MakePolygon(gp_Pnt(-half, -half, z), gp_Pnt(half, -half, z), gp_Pnt(half, half, z), gp_Pnt(-half, half, z), true).Wire());
  }
  loft.Build();
  REQUIRE(loft.IsDone());
  return loft.Shape();
}

double volumeOf(const TopoDS_Shape& shape) {
  GProp_GProps props;
  BRepGProp::VolumeProperties(shape, props);
  return props.Mass();
}

// The same block whole, its front face (y = 0) made a freeform surface.
TopoDS_Shape freeformFront() {
  const TopoDS_Shape box = BRepPrimAPI_MakeBox(gp_Pnt(0, 0, 0), gp_Pnt(60, 40, 10)).Shape();
  BRepBuilderAPI_Sewing sewing(1e-6);
  for (TopExp_Explorer face(box, TopAbs_FACE); face.More(); face.Next()) {
    const TopoDS_Face& one = TopoDS::Face(face.Current());
    const BRepAdaptor_Surface surface(one);
    const bool front = surface.GetType() == GeomAbs_Plane && std::abs(surface.Plane().Location().Y()) < 1e-9 && std::abs(std::abs(surface.Plane().Axis().Direction().Y()) - 1.0) < 1e-9;
    sewing.Add(front ? BRepBuilderAPI_NurbsConvert(one).Shape() : one);
  }
  sewing.Perform();
  BRepBuilderAPI_MakeSolid solid(TopoDS::Shell(sewing.SewedShape()));
  REQUIRE(solid.IsDone());
  return solid.Solid();
}

}  // namespace

TEST_CASE("two planar faces offset as a region move one after the other, each with its neighbours alone", "[sync-offset-input]") {
  const kernel::Solid body = imported(BRepPrimAPI_MakeBox(gp_Pnt(0, 0, 0), gp_Pnt(60, 40, 10)).Shape());
  const std::uint32_t top = planeFacing(body, {30.0, 20.0, 10.0}, {0.0, 0.0, 1.0});
  const std::uint32_t side = planeFacing(body, {60.0, 20.0, 5.0}, {1.0, 0.0, 0.0});
  const std::string topName = body.faceNames()[top - 1];
  const std::string sideName = body.faceNames()[side - 1];
  for (const double offset : {2.0, -3.0}) {
    INFO(offset);
    const std::array<std::uint32_t, 2> faces{top, side};
    timing::setTarget((std::filesystem::temp_directory_path() / "monge3d-offset-input.log").string());
    const auto stagesBefore = timing::snapshot();
    const kernel::Solid after = body.regionOffset(faces, offset);
    const auto stagesAfter = timing::snapshot();
    timing::setTarget("");
    const auto counted = [](const auto& stages, const char* name) { return stages.count(name) != 0 ? stages.at(name).second : 0; };
    // Moved in, by the local route: the offset of the library never ran. Moved out, the local route
    // is tried and the library answers.
    CHECK(counted(stagesAfter, "sync.local") > counted(stagesBefore, "sync.local"));
    if (offset < 0.0) {
      CHECK(counted(stagesAfter, "sync.offset") == counted(stagesBefore, "sync.offset"));
    }
    CHECK_THAT(after.volume(), WithinRel((60.0 + offset) * 40.0 * (10.0 + offset), 1e-9));
    const auto now = after.stats();
    CHECK(now.valid);
    CHECK(now.faces == 6);
    CHECK(now.edges == 12);
    CHECK(now.vertices == 8);
    CHECK_THAT(after.faceGeometry(after.faceByName(topName).value_or(0), true).area, WithinRel((60.0 + offset) * 40.0, 1e-9));
    CHECK_THAT(after.faceGeometry(after.faceByName(sideName).value_or(0), true).area, WithinRel((10.0 + offset) * 40.0, 1e-9));
    sensesKept(body, after);
  }
}

TEST_CASE("a planar face moves into the body along a freeform neighbour, its strip cut from that surface", "[sync-offset-input]") {
  const kernel::Solid body = imported(freeformFront());
  const auto stats = body.stats();
  REQUIRE(stats.faces == 6);
  const auto front = body.nearestFace({30.0, 0.0, 5.0});
  REQUIRE(body.faceGeometry(front.face).kind == kernel::FaceGeometry::Kind::Other);
  const std::string frontName = body.faceNames()[front.face - 1];
  const std::uint32_t top = planeFacing(body, {30.0, 20.0, 10.0}, {0.0, 0.0, 1.0});
  const std::array<std::uint32_t, 1> moved{top};
  const kernel::Solid after = body.facesOffset(moved, -3.0);
  CHECK_THAT(after.volume(), WithinRel(60.0 * 40.0 * 7.0, 1e-7));
  const auto now = after.stats();
  CHECK(now.valid);
  CHECK(now.faces == 6);
  CHECK(now.edges == 12);
  CHECK(now.vertices == 8);
  const kernel::FaceGeometry wall = after.faceGeometry(after.faceByName(frontName).value_or(0), true);
  CHECK(wall.kind == kernel::FaceGeometry::Kind::Other);
  CHECK_THAT(wall.area, WithinRel(60.0 * 7.0, 1e-6));
}

namespace {

std::uint64_t timesRun(const char* stage) {
  const auto stages = timing::snapshot();
  return stages.count(stage) != 0 ? stages.at(stage).second : 0;
}

// A disc 10 in radius at z = 0 and z = 10 joined by an arc bulging out about a centre at r = 8,
// z = 5, through r = 10 at both ends, turned about z: a torus between two planar faces, met at an
// angle along a circle. `top` is where the upper disc stands, the arc running on past z = 10 where
// it is above it.
TopoDS_Shape bellied(double top) {
  const double minor = std::sqrt(29.0);
  BRepPrimAPI_MakeTorus turned(gp_Ax2(gp_Pnt(0, 0, 5), gp_Dir(0, 0, 1)), 8.0, minor, -std::asin(5.0 / minor), std::asin((top - 5.0) / minor));
  return turned.Solid();
}

}  // namespace

// The top disc of `bellied`, its closed edge on the torus: lowered, the torus is cut short; raised,
// it runs on along its own surface past where it met the disc, the band between cut from it.
TEST_CASE("a planar face moves along a torus round a closed edge of it, the torus cut short or prolonged", "[sync-offset-input]") {
  const kernel::Solid body = imported(bellied(10.0));
  const auto stats = body.stats();
  REQUIRE(stats.faces == 3);
  const auto round = body.nearestFace({13.0, 0.0, 5.0});
  REQUIRE(body.faceGeometry(round.face).kind == kernel::FaceGeometry::Kind::Torus);
  const std::string roundName = body.faceNames()[round.face - 1];
  const std::uint32_t top = planeFacing(body, {0.0, 0.0, 10.0}, {0.0, 0.0, 1.0});
  const std::string topName = body.faceNames()[top - 1];
  const double minor = std::sqrt(29.0);
  const std::array<std::uint32_t, 1> moved{top};
  for (const double offset : {-2.0, 0.3}) {
    INFO(offset);
    const double height = 10.0 + offset;
    const double rim = 8.0 + std::sqrt(minor * minor - (height - 5.0) * (height - 5.0));
    timing::setTarget((std::filesystem::temp_directory_path() / "monge3d-offset-input.log").string());
    const std::uint64_t offsetBefore = timesRun("sync.offset");
    const kernel::Solid after = body.facesOffset(moved, offset);
    const std::uint64_t offsetAfter = timesRun("sync.offset");
    timing::setTarget("");
    CHECK(offsetAfter == offsetBefore);
    CHECK_THAT(after.volume(), WithinRel(volumeOf(bellied(height)), 1e-6));
    const auto now = after.stats();
    CHECK(now.valid);
    CHECK(now.faces == stats.faces);
    CHECK(now.edges == stats.edges);
    CHECK(now.vertices == stats.vertices);
    const kernel::FaceGeometry cap = after.faceGeometry(after.faceByName(topName).value_or(0), true);
    CHECK(cap.kind == kernel::FaceGeometry::Kind::Plane);
    CHECK_THAT(cap.point[2], WithinAbs(height, 1e-7));
    CHECK_THAT(cap.area, WithinRel(pi * rim * rim, 1e-6));
    const kernel::FaceGeometry torus = after.faceGeometry(after.faceByName(roundName).value_or(0), false);
    CHECK(torus.kind == kernel::FaceGeometry::Kind::Torus);
  }
}

namespace {

// The front of `freeformFront`, a B-spline, as a body read from STEP holds it.
Handle(Geom_BSplineSurface) frontSurface(const TopoDS_Shape& shape) {
  for (TopExp_Explorer face(shape, TopAbs_FACE); face.More(); face.Next()) {
    const Handle(Geom_BSplineSurface) spline = Handle(Geom_BSplineSurface)::DownCast(BRep_Tool::Surface(TopoDS::Face(face.Current())));
    if (!spline.IsNull()) {
      return spline;
    }
  }
  return {};
}

TopoDS_Shape readBack(const kernel::Solid& solid) {
  const auto file = std::filesystem::temp_directory_path() / ("offset-input-back-" + std::to_string(::getpid()) + ".step");
  solid.writeStep(file);
  STEPControl_Reader reader;
  REQUIRE(reader.ReadFile(file.string().c_str()) == IFSelect_RetDone);
  reader.TransferRoots();
  std::filesystem::remove(file);
  return reader.OneShape();
}

// A block 60 by 40 by 10 whose top is split at x = 30 into two faces in one plane, front and back
// running whole along both.
TopoDS_Shape splitTop() {
  const auto polygon = [](std::initializer_list<gp_Pnt> points) {
    BRepBuilderAPI_MakePolygon made;
    for (const gp_Pnt& point : points) {
      made.Add(point);
    }
    made.Close();
    return BRepBuilderAPI_MakeFace(made.Wire(), true).Face();
  };
  BRepBuilderAPI_Sewing sewing(1e-6);
  for (const double y : {0.0, 40.0}) {
    sewing.Add(polygon({gp_Pnt(0, y, 0), gp_Pnt(60, y, 0), gp_Pnt(60, y, 10), gp_Pnt(30, y, 10), gp_Pnt(0, y, 10)}));
  }
  sewing.Add(polygon({gp_Pnt(0, 0, 10), gp_Pnt(30, 0, 10), gp_Pnt(30, 40, 10), gp_Pnt(0, 40, 10)}));
  sewing.Add(polygon({gp_Pnt(30, 0, 10), gp_Pnt(60, 0, 10), gp_Pnt(60, 40, 10), gp_Pnt(30, 40, 10)}));
  sewing.Add(polygon({gp_Pnt(0, 0, 0), gp_Pnt(0, 40, 0), gp_Pnt(60, 40, 0), gp_Pnt(60, 0, 0)}));
  for (const double x : {0.0, 60.0}) {
    sewing.Add(polygon({gp_Pnt(x, 0, 0), gp_Pnt(x, 40, 0), gp_Pnt(x, 40, 10), gp_Pnt(x, 0, 10)}));
  }
  sewing.Perform();
  BRepBuilderAPI_MakeSolid solid(TopoDS::Shell(sewing.SewedShape()));
  REQUIRE(solid.IsDone());
  ShapeFix_Solid oriented(solid.Solid());
  oriented.Perform();
  return oriented.Solid();
}

}  // namespace

TEST_CASE("a planar face moves out past a B-spline neighbour, prolonged on its own surface, its strip merged back into it", "[sync-offset-input]") {
  const TopoDS_Shape block = freeformFront();
  const kernel::Solid body = imported(block);
  const auto front = body.nearestFace({30.0, 0.0, 5.0});
  REQUIRE(body.faceGeometry(front.face).kind == kernel::FaceGeometry::Kind::Other);
  const std::string frontName = body.faceNames()[front.face - 1];
  const std::uint32_t top = planeFacing(body, {30.0, 20.0, 10.0}, {0.0, 0.0, 1.0});
  const std::string topName = body.faceNames()[top - 1];
  const std::array<std::uint32_t, 1> moved{top};
  timing::setTarget((std::filesystem::temp_directory_path() / "monge3d-offset-input.log").string());
  const std::uint64_t offsetBefore = timesRun("sync.offset");
  const kernel::Solid after = body.facesOffset(moved, 3.0);
  const std::uint64_t offsetAfter = timesRun("sync.offset");
  timing::setTarget("");
  CHECK(offsetAfter == offsetBefore);
  CHECK_THAT(after.volume(), WithinRel(60.0 * 40.0 * 13.0, 1e-7));
  const auto now = after.stats();
  CHECK(now.valid);
  CHECK(now.faces == 6);
  CHECK(now.edges == 12);
  CHECK(now.vertices == 8);
  const kernel::FaceGeometry wall = after.faceGeometry(after.faceByName(frontName).value_or(0), true);
  CHECK(wall.kind == kernel::FaceGeometry::Kind::Other);
  CHECK_THAT(wall.area, WithinRel(60.0 * 13.0, 1e-6));
  const kernel::FaceGeometry cap = after.faceGeometry(after.faceByName(topName).value_or(0), true);
  CHECK(cap.kind == kernel::FaceGeometry::Kind::Plane);
  CHECK_THAT(cap.point[2], WithinAbs(13.0, 1e-7));
  CHECK_THAT(cap.area, WithinRel(60.0 * 40.0, 1e-7));
  // The front lies on the surface it had, prolonged: the same point at each pair of its parameters.
  const Handle(Geom_BSplineSurface) was = frontSurface(block);
  const Handle(Geom_BSplineSurface) is = frontSurface(readBack(after));
  REQUIRE(!was.IsNull());
  REQUIRE(!is.IsNull());
  double u0 = 0.0;
  double u1 = 0.0;
  double v0 = 0.0;
  double v1 = 0.0;
  was->Bounds(u0, u1, v0, v1);
  for (int i = 0; i <= 4; ++i) {
    for (int j = 0; j <= 4; ++j) {
      const double u = u0 + (u1 - u0) * i / 4.0;
      const double v = v0 + (v1 - v0) * j / 4.0;
      CHECK(is->Value(u, v).Distance(was->Value(u, v)) < 1e-7);
    }
  }
}

// Half the top of `splitTop` raised or lowered: a step appears at x = 30, its wall swept from the
// edge between the halves, the other half left where it was.
TEST_CASE("a planar face beside a face in its plane moves with a step between them", "[sync-offset-input]") {
  const kernel::Solid body = imported(splitTop());
  const auto stats = body.stats();
  REQUIRE(stats.faces == 7);
  REQUIRE(stats.edges == 15);
  REQUIRE(stats.vertices == 10);
  const std::uint32_t left = planeFacing(body, {15.0, 20.0, 10.0}, {0.0, 0.0, 1.0});
  const std::uint32_t right = planeFacing(body, {45.0, 20.0, 10.0}, {0.0, 0.0, 1.0});
  const std::uint32_t front = planeFacing(body, {30.0, 0.0, 5.0}, {0.0, -1.0, 0.0});
  const std::string leftName = body.faceNames()[left - 1];
  const std::string rightName = body.faceNames()[right - 1];
  const std::string frontName = body.faceNames()[front - 1];
  const std::array<std::uint32_t, 1> moved{left};
  for (const double offset : {3.0, -3.0}) {
    INFO(offset);
    timing::setTarget((std::filesystem::temp_directory_path() / "monge3d-offset-input.log").string());
    const std::uint64_t offsetBefore = timesRun("sync.offset");
    const kernel::Solid after = body.facesOffset(moved, offset);
    const std::uint64_t offsetAfter = timesRun("sync.offset");
    timing::setTarget("");
    CHECK(offsetAfter == offsetBefore);
    CHECK_THAT(after.volume(), WithinRel(60.0 * 40.0 * 10.0 + 30.0 * 40.0 * offset, 1e-9));
    const auto now = after.stats();
    CHECK(now.valid);
    CHECK(now.faces == 8);
    CHECK(now.edges == 18);
    CHECK(now.vertices == 12);
    const kernel::FaceGeometry raised = after.faceGeometry(after.faceByName(leftName).value_or(0), true);
    CHECK_THAT(raised.point[2], WithinAbs(10.0 + offset, 1e-9));
    CHECK_THAT(raised.area, WithinRel(30.0 * 40.0, 1e-9));
    const kernel::FaceGeometry stayed = after.faceGeometry(after.faceByName(rightName).value_or(0), true);
    CHECK_THAT(stayed.point[2], WithinAbs(10.0, 1e-9));
    CHECK_THAT(stayed.area, WithinRel(30.0 * 40.0, 1e-9));
    CHECK_THAT(after.faceGeometry(after.faceByName(frontName).value_or(0), true).area, WithinRel(60.0 * 10.0 + 30.0 * offset, 1e-9));
    // The wall faces the half left in place when raised, the half lowered when lowered.
    const auto step = after.nearestFace({30.0, 20.0, 10.0 + offset / 2.0});
    const kernel::FaceGeometry wall = after.faceGeometry(step.face, true);
    CHECK(wall.kind == kernel::FaceGeometry::Kind::Plane);
    CHECK(dot(wall.direction, {offset > 0.0 ? 1.0 : -1.0, 0.0, 0.0}) > 0.999);
    CHECK_THAT(wall.area, WithinRel(40.0 * 3.0, 1e-9));
    const std::string wallName = after.faceNames()[step.face - 1];
    const std::vector<std::string> before = body.faceNames();
    CHECK(std::find(before.begin(), before.end(), wallName) == before.end());
    sensesKept(body, after);
  }
}

TEST_CASE("the top of a bulged loft moves down along its curved sides and their curved edges, and is not taken past them", "[sync-offset-input]") {
  const TopoDS_Shape loft = bulged();
  const kernel::Solid body = imported(loft);
  const auto stats = body.stats();
  REQUIRE(stats.faces == 6);
  REQUIRE(body.faceGeometry(body.nearestFace({0.0, -11.5, 5.0}).face).kind == kernel::FaceGeometry::Kind::Other);
  const std::uint32_t top = planeFacing(body, {0.0, 0.0, 10.0}, {0.0, 0.0, 1.0});
  const std::string topName = body.faceNames()[top - 1];
  const std::array<std::uint32_t, 1> moved{top};
  // The loft less what lies above z = 8.
  const TopoDS_Shape above = BRepPrimAPI_MakeBox(gp_Pnt(-20, -20, 8), gp_Pnt(20, 20, 20)).Shape();
  const double expected = volumeOf(BRepAlgoAPI_Cut(loft, above).Shape());
  const kernel::Solid lowered = body.facesOffset(moved, -2.0);
  CHECK_THAT(lowered.volume(), WithinRel(expected, 1e-6));
  const auto now = lowered.stats();
  CHECK(now.valid);
  CHECK(now.faces == stats.faces);
  CHECK(now.edges == stats.edges);
  CHECK(now.vertices == stats.vertices);
  const kernel::FaceGeometry cap = lowered.faceGeometry(lowered.faceByName(topName).value_or(0), true);
  CHECK_THAT(cap.point[2], WithinAbs(8.0, 1e-7));
  // Raised, the curved sides would have to be prolonged: the local move refuses it, and whatever
  // answers instead puts the top at z = 12 on a valid body that gained material.
  std::optional<kernel::Solid> raised;
  try {
    raised = body.facesOffset(moved, 2.0);
  } catch (const std::exception& refusal) {
    UNSCOPED_INFO(refusal.what());
  }
  if (raised) {
    CHECK(raised->stats().valid);
    CHECK(raised->volume() > body.volume());
    CHECK_THAT(raised->faceGeometry(raised->faceByName(topName).value_or(0), false).point[2], WithinAbs(12.0, 1e-7));
  }
}

namespace {

// A cylinder 10 in radius about z, standing on z = 0, cut flat at x = `flat` and under a top that is
// the plane z = 20 - x / 2 (`slanted`) or the cylinder 30 in radius about the line y = 0, z = -10:
// at the top corners of the flat, the edge leaving it runs where the top meets the round side, an
// ellipse or a curve of intersection, which a move of the flat outward has to prolong.
TopoDS_Shape flatted(double flat, bool slanted) {
  BRepBuilderAPI_MakePolygon outline;
  outline.Add(gp_Pnt(-20, -20, 0));
  outline.Add(gp_Pnt(flat, -20, 0));
  outline.Add(gp_Pnt(flat, -20, slanted ? 20.0 - flat / 2.0 : 60.0));
  outline.Add(gp_Pnt(-20, -20, slanted ? 30.0 : 60.0));
  outline.Close();
  const TopoDS_Shape keep = BRepPrimAPI_MakePrism(BRepBuilderAPI_MakeFace(outline.Wire()).Face(), gp_Vec(0, 40, 0)).Shape();
  // Seams set where the cuts take them away.
  TopoDS_Shape body = BRepAlgoAPI_Common(BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(0, 0, 0), gp_Dir(0, 0, 1), gp_Dir(1, 0, 0)), 10.0, 70.0).Shape(), keep).Shape();
  if (!slanted) {
    body = BRepAlgoAPI_Common(body, BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(-30, 0, -10), gp_Dir(1, 0, 0), gp_Dir(0, 0, -1)), 30.0, 60.0).Shape()).Shape();
  }
  ShapeUpgrade_UnifySameDomain unifier(body, true, true, false);
  unifier.Build();
  return unifier.Shape();
}

// Volume and area of the flat of `flatted` at x = c, worked out by hand: over the disc cut at c, the
// slanted top integrates in closed form; the round top, constant along x, by Simpson along y = 10 sin t.
double flattedVolume(double c, bool slanted) {
  const double r = 10.0;
  const double s = std::sqrt(r * r - c * c);
  if (slanted) {
    const double area = c * s + r * r * std::asin(c / r) + pi * r * r / 2.0;
    const double moment = -2.0 / 3.0 * s * s * s;
    return 20.0 * area - 0.5 * moment;
  }
  constexpr int steps = 40000;
  const double h = pi / steps;
  double sum = 0.0;
  for (int k = 0; k <= steps; ++k) {
    const double t = -pi / 2.0 + k * h;
    const double y = r * std::sin(t);
    const double half = r * std::cos(t);
    const double f = (-10.0 + std::sqrt(900.0 - y * y)) * (std::min(c, half) + half) * r * std::cos(t);
    sum += f * (k == 0 || k == steps ? 1.0 : (k % 2 == 1 ? 4.0 : 2.0));
  }
  return sum * h / 3.0;
}

double flatArea(double c, bool slanted) {
  const double s = std::sqrt(100.0 - c * c);
  return slanted ? 2.0 * s * (20.0 - c / 2.0) : -20.0 * s + s * std::sqrt(900.0 - s * s) + 900.0 * std::asin(s / 30.0);
}

}  // namespace

TEST_CASE("a planar face moves out past corners whose edges run where two curved faces meet, prolonged along that meeting", "[sync-offset-input]") {
  for (const bool slanted : {true, false}) {
    INFO((slanted ? "slanted top" : "round top"));
    const kernel::Solid body = imported(flatted(5.0, slanted));
    const auto stats = body.stats();
    REQUIRE(stats.faces == 4);
    const std::uint32_t flat = planeFacing(body, {5.0, 0.0, 5.0}, {1.0, 0.0, 0.0});
    const std::string flatName = body.faceNames()[flat - 1];
    const std::string sideName = body.faceNames()[body.nearestFace({-10.0, 0.0, 5.0}).face - 1];
    const std::array<std::uint32_t, 1> moved{flat};
    for (const double offset : {2.0, 0.5, -2.0}) {
      INFO(offset);
      const double c = 5.0 + offset;
      timing::setTarget((std::filesystem::temp_directory_path() / "monge3d-offset-input.log").string());
      const std::uint64_t offsetBefore = timesRun("sync.offset");
      const kernel::Solid after = body.facesOffset(moved, offset);
      const std::uint64_t offsetAfter = timesRun("sync.offset");
      timing::setTarget("");
      CHECK(offsetAfter == offsetBefore);
      CHECK_THAT(after.volume(), WithinRel(flattedVolume(c, slanted), 1e-6));
      // The library's integration of the round top's own edges of intersection comes 2e-6 short.
      CHECK_THAT(after.volume(), WithinRel(volumeOf(flatted(c, slanted)), slanted ? 1e-6 : 1e-5));
      const auto now = after.stats();
      INFO(now.edges << " edges, " << now.vertices << " vertices, from " << stats.edges << " and " << stats.vertices);
      CHECK(now.valid);
      CHECK(now.faces == stats.faces);
      // Prolonged, each top corner may stay a vertex between the edge and its prolongation.
      CHECK(now.edges - now.vertices == stats.edges - stats.vertices);
      CHECK(now.edges >= stats.edges);
      CHECK(now.edges <= stats.edges + (offset > 0.0 ? 2 : 0));
      const kernel::FaceGeometry cap = after.faceGeometry(after.faceByName(flatName).value_or(0), true);
      CHECK(cap.kind == kernel::FaceGeometry::Kind::Plane);
      CHECK_THAT(cap.point[0], WithinAbs(c, 1e-7));
      CHECK_THAT(cap.area, WithinRel(flatArea(c, slanted), 1e-6));
      CHECK(after.faceGeometry(after.faceByName(sideName).value_or(0), false).kind == kernel::FaceGeometry::Kind::Cylinder);
    }
  }
}

namespace {

// The area of a disc 10 in radius cut flat at `c` from its centre.
double cutDisc(double c) {
  const double s = std::sqrt(100.0 - c * c);
  return c * s + 100.0 * std::asin(c / 10.0) + pi * 50.0;
}

// A 40 x 40 x 20 block with a pocket from z = `floor` up: a round wall 10 in radius about (20, 20)
// and a flat wall leaning out, x = 25 + (z - 10) / 4, meeting it in an ellipse that rises from the
// corners of the floor, so that the floor moved down has that ellipse prolonged below its corners.
TopoDS_Shape pocketed(double floor) {
  BRepBuilderAPI_MakePolygon outline;
  outline.Add(gp_Pnt(-10, -10, floor - 5.0));
  outline.Add(gp_Pnt(25.0 + (floor - 15.0) / 4.0, -10, floor - 5.0));
  outline.Add(gp_Pnt(30, -10, 30));
  outline.Add(gp_Pnt(-10, -10, 30));
  outline.Close();
  const TopoDS_Shape keep = BRepPrimAPI_MakePrism(BRepBuilderAPI_MakeFace(outline.Wire()).Face(), gp_Vec(0, 60, 0)).Shape();
  const TopoDS_Shape pocket = BRepAlgoAPI_Common(BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(20, 20, floor), gp_Dir(0, 0, 1)), 10.0, 25.0 - floor).Shape(), keep).Shape();
  ShapeUpgrade_UnifySameDomain unifier(BRepAlgoAPI_Cut(BRepPrimAPI_MakeBox(gp_Pnt(0, 0, 0), gp_Pnt(40, 40, 20)).Shape(), pocket).Shape(), true, true, false);
  unifier.Build();
  return unifier.Shape();
}

// The pocket from `floor` to the top, by Simpson's rule over its sections, each a disc cut flat.
double pocketVolume(double floor) {
  constexpr int steps = 2000;
  const double h = (20.0 - floor) / steps;
  double sum = 0.0;
  for (int k = 0; k <= steps; ++k) {
    const double z = floor + k * h;
    sum += cutDisc(5.0 + (z - 10.0) / 4.0) * (k == 0 || k == steps ? 1.0 : (k % 2 == 1 ? 4.0 : 2.0));
  }
  return sum * h / 3.0;
}

}  // namespace

TEST_CASE("the floor of a pocket moves down past corners whose edges rise from it, prolonged where its walls meet", "[sync-offset-input]") {
  const kernel::Solid body = imported(pocketed(10.0));
  const auto stats = body.stats();
  REQUIRE(stats.faces == 9);
  REQUIRE_THAT(body.volume(), WithinRel(32000.0 - pocketVolume(10.0), 1e-6));
  const std::uint32_t floor = planeFacing(body, {18.0, 20.0, 10.0}, {0.0, 0.0, 1.0});
  const std::string floorName = body.faceNames()[floor - 1];
  const std::array<std::uint32_t, 1> moved{floor};
  for (const double offset : {-2.0, -0.5, 2.0}) {
    INFO(offset);
    const double at = 10.0 + offset;
    timing::setTarget((std::filesystem::temp_directory_path() / "monge3d-offset-input.log").string());
    const std::uint64_t offsetBefore = timesRun("sync.offset");
    const kernel::Solid after = body.facesOffset(moved, offset);
    const std::uint64_t offsetAfter = timesRun("sync.offset");
    timing::setTarget("");
    CHECK(offsetAfter == offsetBefore);
    CHECK_THAT(after.volume(), WithinRel(32000.0 - pocketVolume(at), 1e-6));
    CHECK_THAT(after.volume(), WithinRel(volumeOf(pocketed(at)), 1e-6));
    const auto now = after.stats();
    INFO(now.edges << " edges, " << now.vertices << " vertices, from " << stats.edges << " and " << stats.vertices);
    CHECK(now.valid);
    CHECK(now.faces == stats.faces);
    CHECK(now.edges - now.vertices == stats.edges - stats.vertices);
    CHECK(now.edges >= stats.edges);
    CHECK(now.edges <= stats.edges + (offset < 0.0 ? 2 : 0));
    const kernel::FaceGeometry cap = after.faceGeometry(after.faceByName(floorName).value_or(0), true);
    CHECK(cap.kind == kernel::FaceGeometry::Kind::Plane);
    CHECK_THAT(cap.point[2], WithinAbs(at, 1e-7));
    CHECK_THAT(cap.area, WithinRel(cutDisc(5.0 + offset / 4.0), 1e-6));
  }
}

// The offset extends edges to lines whose parameters run past 2^53; building their curve in space
// read a null curve there (scripts/occt-patches, 0005). The approximation now fails as the library
// fails, by an exception the offset turns into a refusal.
TEST_CASE("building the curve in space of an edge whose parameters run past 2^53 fails without a fault", "[sync-offset-input]") {
  const Handle(Geom_CylindricalSurface) cylinder = new Geom_CylindricalSurface(gp_Ax3(gp::XOY()), 2.0);
  const Handle(Geom2d_Line) line = new Geom2d_Line(gp_Pnt2d(0.0, 0.0), gp_Dir2d(1.0, 1.0));
  const double start = std::ldexp(1.0, 60);
  const TopoDS_Edge edge = BRepBuilderAPI_MakeEdge(line, cylinder, start, start + 1024.0).Edge();
  bool refused = false;
  try {
    BRepLib::BuildCurve3d(edge);
  } catch (const Standard_Failure&) {
    refused = true;
  }
  double first = 0.0;
  double last = 0.0;
  const Handle(Geom_Curve) curve = BRep_Tool::Curve(edge, first, last);
  CHECK((refused || !curve.IsNull()));
  if (!refused && !curve.IsNull()) {
    const gp_Pnt point = curve->Value(0.5 * (first + last));
    CHECK_THAT(std::hypot(point.X(), point.Y()), Catch::Matchers::WithinRel(2.0, 1e-3));
  }
}

TEST_CASE("an edit of a body whose edge carries a curve on a surface none of its faces has gives a valid body", "[sync-offset-input]") {
  const kernel::Solid block = kernel::Solid::box(40.0, 30.0, 20.0);
  REQUIRE(block.stats().valid);
  // The edge along X at the foot of the block also gets a curve on a plane 5 above it, which no face
  // of the block has.
  const TopoDS_Shape& shape = kernel::MeasureAccess::shape(block);
  TopoDS_Edge foot;
  for (TopExp_Explorer it(shape, TopAbs_EDGE); it.More() && foot.IsNull(); it.Next()) {
    TopoDS_Vertex first;
    TopoDS_Vertex last;
    TopExp::Vertices(TopoDS::Edge(it.Current()), first, last);
    const gp_Pnt a = BRep_Tool::Pnt(first);
    const gp_Pnt b = BRep_Tool::Pnt(last);
    if (std::abs(a.Z()) < 1e-9 && std::abs(b.Z()) < 1e-9 && std::abs(a.Y()) < 1e-9 && std::abs(b.Y()) < 1e-9) {
      foot = TopoDS::Edge(it.Current());
    }
  }
  REQUIRE_FALSE(foot.IsNull());
  const Handle(Geom_Plane) above = new Geom_Plane(gp_Pln(gp_Pnt(0.0, 0.0, 5.0), gp::DZ()));
  BRep_Builder().UpdateEdge(foot, new Geom2d_Line(gp_Pnt2d(0.0, 0.0), gp_Dir2d(1.0, 0.0)), above, TopLoc_Location(), BRep_Tool::Tolerance(foot));
  // The analyser of a shape reads only the curves of an edge on its faces, and so does a copy: the
  // block stays valid, and the edit must not lose the curves it reads.
  CHECK(BRepCheck_Analyzer(shape).IsValid());

  const std::uint32_t top = planeFacing(block, {20.0, 15.0, 20.0}, {0.0, 0.0, 1.0});
  kernel::Motion up;
  up.translation = {0.0, 0.0, 2.0};
  const kernel::Solid moved = block.facesMoved(std::vector<std::uint32_t>{top}, up, false);
  const kernel::ShapeStats stats = moved.stats();
  CHECK(stats.valid);
  CHECK(BRepCheck_Analyzer(kernel::MeasureAccess::shape(moved)).IsValid());
  CHECK_THAT(stats.volume, WithinRel(40.0 * 30.0 * 22.0, 1e-9));
  CHECK_THAT(stats.area, WithinRel(2.0 * (40.0 * 30.0 + 40.0 * 22.0 + 30.0 * 22.0), 1e-9));
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
}

// A pocket cut into a cylinder 10 in radius and 20 high from its top, on the side away from the seam
// of the cylinder: x < -6, |y| < 3, z > 10. Its floor meets the cylinder along an arc, and the strip
// swept along the cylinder as the floor rises merges into a face that its seam closes.
TEST_CASE("the floor of a pocket rises along a cylinder whose face its seam closes", "[sync-offset-input]") {
  const TopoDS_Shape drum = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(0, 0, 0), gp_Dir(0, 0, 1), gp_Dir(1, 0, 0)), 10.0, 20.0).Shape();
  const TopoDS_Shape pocket = BRepPrimAPI_MakeBox(gp_Pnt(-20, -3, 10), gp_Pnt(-6, 3, 30)).Shape();
  const kernel::Solid body = imported(BRepAlgoAPI_Cut(drum, pocket).Shape());
  const auto stats = body.stats();
  REQUIRE(stats.faces == 7);
  const auto round = body.nearestFace({10.0, 0.0, 5.0});
  REQUIRE(body.faceGeometry(round.face).kind == kernel::FaceGeometry::Kind::Cylinder);
  const std::string roundName = body.faceNames()[round.face - 1];
  const std::uint32_t floor = planeFacing(body, {-7.0, 0.0, 10.0}, {0.0, 0.0, 1.0});
  const std::string floorName = body.faceNames()[floor - 1];
  const std::array<std::uint32_t, 1> moved{floor};
  // The section of the pocket, between the wall x = -6 and the arc, |y| < 3.
  const double section = 3.0 * std::sqrt(91.0) + 100.0 * std::asin(0.3) - 36.0;
  const double arc = 2.0 * std::asin(0.3);
  for (const double offset : {1.0, 4.0}) {
    INFO(offset);
    const double depth = 10.0 - offset;
    timing::setTarget((std::filesystem::temp_directory_path() / "monge3d-offset-input.log").string());
    const std::uint64_t offsetBefore = timesRun("sync.offset");
    const kernel::Solid after = body.facesOffset(moved, offset);
    const std::uint64_t offsetAfter = timesRun("sync.offset");
    timing::setTarget("");
    CHECK(offsetAfter == offsetBefore);
    CHECK_THAT(after.volume(), WithinRel(pi * 100.0 * 20.0 - section * depth, 1e-7));
    const auto now = after.stats();
    CHECK(now.valid);
    CHECK(now.faces == stats.faces);
    CHECK(now.edges == stats.edges);
    CHECK(now.vertices == stats.vertices);
    const kernel::FaceGeometry cap = after.faceGeometry(after.faceByName(floorName).value_or(0), true);
    CHECK(cap.kind == kernel::FaceGeometry::Kind::Plane);
    CHECK_THAT(cap.point[2], WithinAbs(10.0 + offset, 1e-7));
    CHECK_THAT(cap.area, WithinRel(section, 1e-7));
    const kernel::FaceGeometry side = after.faceGeometry(after.faceByName(roundName).value_or(0), true);
    CHECK(side.kind == kernel::FaceGeometry::Kind::Cylinder);
    CHECK_THAT(side.area, WithinRel(2.0 * pi * 10.0 * 20.0 - 10.0 * arc * depth, 1e-7));
  }
}

// A hole through a block, its wall moved across the block and back: the hole is taken out as a whole
// and put in where it goes, each edit on its own.
TEST_CASE("a hole through a block moved across it and back keeps its volume and its faces", "[sync-offset-input]") {
  const TopoDS_Shape block = BRepPrimAPI_MakeBox(gp_Pnt(0, 0, 0), gp_Pnt(40, 30, 20)).Shape();
  const TopoDS_Shape drill = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(10, 15, -5), gp_Dir(0, 0, 1)), 3.0, 30.0).Shape();
  const kernel::Solid body = imported(BRepAlgoAPI_Cut(block, drill).Shape());
  const auto before = body.stats();
  REQUIRE(before.valid);
  const double volume = 40.0 * 30.0 * 20.0 - pi * 9.0 * 20.0;
  REQUIRE_THAT(before.volume, WithinRel(volume, 1e-9));
  const auto wall = body.nearestFace({13.0, 15.0, 10.0});
  REQUIRE(body.faceGeometry(wall.face).kind == kernel::FaceGeometry::Kind::Cylinder);

  kernel::Motion across;
  across.translation = {15.0, 0.0, 0.0};
  const kernel::Solid moved = body.facesMoved(std::vector<std::uint32_t>{wall.face}, across, false);
  const auto stats = moved.stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinRel(volume, 1e-9));
  CHECK_THAT(stats.area, WithinRel(before.area, 1e-9));
  CHECK(stats.faces == before.faces);
  CHECK(stats.edges == before.edges);
  const auto there = moved.nearestFace({28.0, 15.0, 10.0});
  CHECK(moved.faceGeometry(there.face).kind == kernel::FaceGeometry::Kind::Cylinder);
  CHECK(std::hypot(there.point[0] - 28.0, there.point[1] - 15.0, there.point[2] - 10.0) < 1e-6);

  kernel::Motion back;
  back.translation = {-15.0, 0.0, 0.0};
  const kernel::Solid again = moved.facesMoved(std::vector<std::uint32_t>{there.face}, back, false);
  const auto last = again.stats();
  CHECK(last.valid);
  CHECK_THAT(last.volume, WithinRel(volume, 1e-9));
  CHECK(last.faces == before.faces);
  CHECK(last.edges == before.edges);
  const auto home = again.nearestFace({13.0, 15.0, 10.0});
  CHECK(std::hypot(home.point[0] - 13.0, home.point[1] - 15.0, home.point[2] - 10.0) < 1e-6);
}

TEST_CASE("a hole through a block offset both ways becomes the hole of the new radius", "[sync-offset-input]") {
  const TopoDS_Shape block = BRepPrimAPI_MakeBox(gp_Pnt(0, 0, 0), gp_Pnt(40, 30, 20)).Shape();
  const TopoDS_Shape drill = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(12, 15, -5), gp_Dir(0, 0, 1)), 4.0, 30.0).Shape();
  const kernel::Solid body = imported(BRepAlgoAPI_Cut(block, drill).Shape());
  const auto before = body.stats();
  REQUIRE(before.valid);
  const auto wall = body.nearestFace({16.0, 15.0, 10.0});
  REQUIRE(body.faceGeometry(wall.face).kind == kernel::FaceGeometry::Kind::Cylinder);
  for (const double distance : {1.5, -2.0}) {
    const double radius = 4.0 - distance;
    const kernel::Solid offset = body.facesOffset(std::vector<std::uint32_t>{wall.face}, distance);
    const auto stats = offset.stats();
    CHECK(stats.valid);
    CHECK_THAT(stats.volume, WithinRel(40.0 * 30.0 * 20.0 - pi * radius * radius * 20.0, 1e-9));
    CHECK_THAT(stats.area, WithinRel(2.0 * (40.0 * 30.0 + 40.0 * 20.0 + 30.0 * 20.0) - 2.0 * pi * radius * radius + 2.0 * pi * radius * 20.0, 1e-9));
    CHECK(stats.faces == before.faces);
    CHECK(stats.edges == before.edges);
    const auto there = offset.nearestFace({12.0 + radius, 15.0, 10.0});
    CHECK(offset.faceGeometry(there.face).kind == kernel::FaceGeometry::Kind::Cylinder);
    CHECK(std::hypot(there.point[0] - 12.0 - radius, there.point[1] - 15.0, there.point[2] - 10.0) < 1e-6);
  }
}
