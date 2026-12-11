// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>
#include <catch2/matchers/catch_matchers_string.hpp>

#include <array>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <numbers>
#include <algorithm>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

#include <unistd.h>

#include <BRepAlgoAPI_Fuse.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_MakePolygon.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <BRepPrimAPI_MakePrism.hxx>
#include <GC_MakeArcOfCircle.hxx>
#include <GeomConvert.hxx>
#include <Geom_BSplineCurve.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRep_Builder.hxx>
#include <BRepBuilderAPI_NurbsConvert.hxx>
#include <BRepFilletAPI_MakeFillet.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRepAdaptor_Curve.hxx>
#include <gp.hxx>
#include <gp_Ax2.hxx>
#include <BRep_Tool.hxx>
#include <IFSelect_ReturnStatus.hxx>
#include <STEPControl_Writer.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Vertex.hxx>
#include <gp_Pnt.hxx>

#include "kernel/solid.hpp"
#include "kernel_internal.hpp"

// Blends as other modelers export them: B-spline surfaces, split in pieces, read back from STEP.

using Catch::Matchers::ContainsSubstring;
using Catch::Matchers::WithinAbs;
using Catch::Matchers::WithinRel;
using std::numbers::pi;

namespace {

kernel::Solid imported(const TopoDS_Shape& shape) {
  const auto file = std::filesystem::temp_directory_path() / ("imported-blend-" + std::to_string(::getpid()) + ".step");
  STEPControl_Writer writer;
  REQUIRE(writer.Transfer(shape, STEPControl_AsIs) == IFSelect_RetDone);
  REQUIRE(writer.Write(file.string().c_str()) == IFSelect_RetDone);
  kernel::Solid read = kernel::Solid::readStep(file);
  std::filesystem::remove(file);
  return read;
}

TopoDS_Edge edgeThrough(const TopoDS_Shape& shape, const gp_Pnt& middle) {
  for (TopExp_Explorer it(shape, TopAbs_EDGE); it.More(); it.Next()) {
    TopoDS_Vertex first;
    TopoDS_Vertex last;
    TopExp::Vertices(TopoDS::Edge(it.Current()), first, last);
    const gp_Pnt a = BRep_Tool::Pnt(first);
    const gp_Pnt b = BRep_Tool::Pnt(last);
    if (gp_Pnt((a.XYZ() + b.XYZ()) / 2.0).Distance(middle) < 1e-6) {
      return TopoDS::Edge(it.Current());
    }
  }
  FAIL("no edge through the point");
  return {};
}

TopoDS_Shape nurbs(const TopoDS_Shape& shape) { return BRepBuilderAPI_NurbsConvert(shape, true).Shape(); }

// On the blend of the top front edge of the 40 x 30 x 20 block, of `radius`, halfway round its arc, at `x`.
std::array<double, 3> onBlend(double x, double radius) {
  return {x, radius - radius * std::cos(pi / 4.0), 20.0 - radius + radius * std::sin(pi / 4.0)};
}

double distance(const std::array<double, 3>& a, const std::array<double, 3>& b) {
  return std::hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// The block less the edge rounded off at `radius` over its 40 mm.
double blockRounded(double radius) { return 40.0 * 30.0 * 20.0 - 40.0 * radius * radius * (1.0 - pi / 4.0); }

}  // namespace

TEST_CASE("a blend exported as a B-spline surface is resized", "[imported-blend]") {
  const TopoDS_Shape box = BRepPrimAPI_MakeBox(40.0, 30.0, 20.0).Shape();
  BRepFilletAPI_MakeFillet fillet(box);
  fillet.Add(4.0, edgeThrough(box, gp_Pnt(20.0, 0.0, 20.0)));
  fillet.Build();
  REQUIRE(fillet.IsDone());
  const kernel::Solid read = imported(nurbs(fillet.Shape()));
  const std::uint32_t blend = read.nearestFace(onBlend(20.0, 4.0)).face;
  REQUIRE(read.faceGeometry(blend, false).kind == kernel::FaceGeometry::Kind::Other);
  const kernel::ShapeStats before = read.stats();
  REQUIRE(before.faces == 7);

  const std::array<std::uint32_t, 1> faces{blend};
  const kernel::Solid resized = read.blendsResized(faces, 5.0);
  const kernel::ShapeStats after = resized.stats();
  CHECK(after.valid);
  CHECK(after.faces == 7);
  CHECK(after.edges == before.edges);
  CHECK_THAT(after.volume, WithinRel(blockRounded(5.0), 1e-4));
  CHECK_THAT(after.area, WithinRel(before.area - 40.0 * (2.0 - pi / 2.0) - 18.0 * (1.0 - pi / 4.0), 1e-4));
  const kernel::Solid::NearestFace on = resized.nearestFace(onBlend(20.0, 5.0));
  CHECK_THAT(distance(on.point, onBlend(20.0, 5.0)), WithinAbs(0.0, 1e-3));
}

TEST_CASE("a blend split in pieces between split faces is resized as one", "[imported-blend]") {
  const TopoDS_Shape left = BRepPrimAPI_MakeBox(gp_Pnt(0.0, 0.0, 0.0), 20.0, 30.0, 20.0).Shape();
  const TopoDS_Shape right = BRepPrimAPI_MakeBox(gp_Pnt(20.0, 0.0, 0.0), 20.0, 30.0, 20.0).Shape();
  const TopoDS_Shape block = BRepAlgoAPI_Fuse(left, right).Shape();
  BRepFilletAPI_MakeFillet fillet(block);
  fillet.Add(4.0, edgeThrough(block, gp_Pnt(10.0, 0.0, 20.0)));
  fillet.Build();
  REQUIRE(fillet.IsDone());
  const kernel::Solid read = imported(nurbs(fillet.Shape()));
  const std::uint32_t one = read.nearestFace(onBlend(10.0, 4.0)).face;
  const std::uint32_t other = read.nearestFace(onBlend(30.0, 4.0)).face;
  REQUIRE(one != other);
  const kernel::ShapeStats before = read.stats();
  REQUIRE(before.faces == 12);

  const std::array<std::uint32_t, 1> faces{one};
  const kernel::Solid resized = read.blendsResized(faces, 5.0);
  const kernel::ShapeStats after = resized.stats();
  CHECK(after.valid);
  // The removal merges the faces split on either side; of the three edges along the block away from the
  // blend, the unifier joins two and one keeps the vertex where the halves met.
  CHECK(after.faces == 7);
  CHECK(after.edges == 16);
  CHECK_THAT(after.volume, WithinRel(blockRounded(5.0), 1e-4));
  CHECK_THAT(after.area, WithinRel(before.area - 40.0 * (2.0 - pi / 2.0) - 18.0 * (1.0 - pi / 4.0), 1e-4));
  for (const double x : {10.0, 30.0}) {
    CHECK_THAT(distance(resized.nearestFace(onBlend(x, 5.0)).point, onBlend(x, 5.0)), WithinAbs(0.0, 1e-3));
  }
}

TEST_CASE("a blend whose face is split along it is resized, the split face one side", "[imported-blend]") {
  const TopoDS_Shape box = BRepPrimAPI_MakeBox(40.0, 30.0, 20.0).Shape();
  BRepFilletAPI_MakeFillet fillet(box);
  fillet.Add(4.0, edgeThrough(box, gp_Pnt(20.0, 0.0, 20.0)));
  fillet.Build();
  REQUIRE(fillet.IsDone());
  // A box inside the block from the blend's edge on, its top on the top of the block, splits the top at
  // x = 20 across the blend's edge, and the back, the bottom and the right end where it lies on them.
  const TopoDS_Shape inner = BRepPrimAPI_MakeBox(gp_Pnt(20.0, 4.0, 0.0), 20.0, 26.0, 20.0).Shape();
  const kernel::Solid read = imported(BRepAlgoAPI_Fuse(fillet.Shape(), inner).Shape());
  const kernel::ShapeStats before = read.stats();
  REQUIRE(before.valid);
  REQUIRE(before.faces == 11);
  REQUIRE_THAT(before.volume, WithinRel(blockRounded(4.0), 1e-9));
  const std::uint32_t blend = read.nearestFace(onBlend(20.0, 4.0)).face;
  REQUIRE(read.nearestFace({10.0, 15.0, 20.0}).face != read.nearestFace({30.0, 15.0, 20.0}).face);

  const std::array<std::uint32_t, 1> faces{blend};
  const kernel::Solid resized = read.blendsResized(faces, 5.0);
  const kernel::ShapeStats after = resized.stats();
  CHECK(after.valid);
  // The unifier joins the split faces the removal reaches, the two halves of the top among them;
  // one split face is left, and a vertex on one edge of the block.
  CHECK(after.faces == 8);
  CHECK(after.edges == 19);
  CHECK_THAT(after.volume, WithinRel(blockRounded(5.0), 1e-6));
  CHECK_THAT(after.area, WithinRel(before.area - 40.0 * (2.0 - pi / 2.0) - 18.0 * (1.0 - pi / 4.0), 1e-6));
  for (const double x : {10.0, 30.0}) {
    CHECK_THAT(distance(resized.nearestFace(onBlend(x, 5.0)).point, onBlend(x, 5.0)), WithinAbs(0.0, 1e-3));
  }
}

TEST_CASE("the wall of a boss rounded at its top is no blend, the round on it is", "[imported-blend]") {
  // A pin of radius 5 and 10 high on a plate 40 x 30 x 5, its top edge rounded off by 1.
  const TopoDS_Shape plate = BRepPrimAPI_MakeBox(40.0, 30.0, 5.0).Shape();
  const TopoDS_Shape pin = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(20.0, 15.0, 5.0), gp::DZ()), 5.0, 10.0).Shape();
  const TopoDS_Shape fused = BRepAlgoAPI_Fuse(plate, pin).Shape();
  BRepFilletAPI_MakeFillet fillet(fused);
  for (TopExp_Explorer it(fused, TopAbs_EDGE); it.More(); it.Next()) {
    const BRepAdaptor_Curve curve(TopoDS::Edge(it.Current()));
    if (curve.GetType() == GeomAbs_Circle && std::abs(curve.Value(curve.FirstParameter()).Z() - 15.0) < 1e-9) {
      fillet.Add(1.0, TopoDS::Edge(it.Current()));
    }
  }
  fillet.Build();
  REQUIRE(fillet.IsDone());
  const kernel::Solid read = imported(fillet.Shape());
  const kernel::ShapeStats before = read.stats();
  const std::array<std::uint32_t, 1> wall{read.nearestFace({25.0, 15.0, 9.0}).face};
  CHECK_THROWS_WITH(read.blendsResized(wall, 6.0), ContainsSubstring("into none"));

  const double s = std::sqrt(0.5);
  const std::array<std::uint32_t, 1> round{read.nearestFace({24.0 + s, 15.0, 14.0 + s}).face};
  const kernel::Solid resized = read.blendsResized(round, 2.0);
  const kernel::ShapeStats after = resized.stats();
  CHECK(after.valid);
  CHECK(after.faces == before.faces);
  CHECK(after.edges == before.edges);
  // A round of radius r on the top edge of a pin of radius R takes away 2 pi of the area
  // r^2 (1 - pi / 4) of its section, turned about the axis at its centroid, R - r (10 - 3 pi) / (12 - 3 pi).
  const auto taken = [](double r) { return 2.0 * pi * r * r * (1.0 - pi / 4.0) * (5.0 - r * (10.0 - 3.0 * pi) / (12.0 - 3.0 * pi)); };
  CHECK_THAT(after.volume, WithinRel(before.volume + taken(1.0) - taken(2.0), 1e-6));
  CHECK_THAT(distance(resized.nearestFace({23.0 + 2.0 * s, 15.0, 13.0 + 2.0 * s}).point, {23.0 + 2.0 * s, 15.0, 13.0 + 2.0 * s}), WithinAbs(0.0, 1e-3));
}

TEST_CASE("a blend of variable radius read back from STEP is not resized", "[imported-blend]") {
  const TopoDS_Shape box = BRepPrimAPI_MakeBox(40.0, 30.0, 20.0).Shape();
  BRepFilletAPI_MakeFillet fillet(box);
  fillet.Add(3.0, 5.0, edgeThrough(box, gp_Pnt(20.0, 0.0, 20.0)));
  fillet.Build();
  REQUIRE(fillet.IsDone());
  const kernel::Solid read = imported(fillet.Shape());
  const std::array<std::uint32_t, 1> faces{read.nearestFace(onBlend(20.0, 4.0)).face};
  CHECK_THROWS_WITH(read.blendsResized(faces, 6.0), ContainsSubstring("variable radius"));
}

TEST_CASE("a fillet the faces cannot take says why", "[imported-blend]") {
  const auto box = kernel::Solid::box(10.0, 20.0, 30.0);
  const std::array<std::uint32_t, 1> edge{1};
  std::string why;
  try {
    (void)box.filletEdges(edge, 500.0);
  } catch (const std::runtime_error& error) {
    why = error.what();
  }
  CHECK_THAT(why, ContainsSubstring("the fillet could not be built"));
  CHECK(why != "the fillet could not be built with this radius");
  CHECK(box.filletEdges(edge, 2.0).stats().valid);
}

TEST_CASE("a chamfer and a fillet keep the names of the faces they leave", "[imported-blend]") {
  const auto box = kernel::Solid::box(10.0, 20.0, 30.0);
  const std::array<std::uint32_t, 1> edge{1};
  for (const kernel::Solid& made : {box.chamferEdges(edge, 1.0, 7), box.filletEdges(edge, 1.0, 7)}) {
    const std::vector<std::string> names = made.faceNames();
    REQUIRE(names.size() == 7);
    for (const std::string& name : box.faceNames()) {
      CHECK(std::count(names.begin(), names.end(), name) == 1);
    }
    CHECK(std::none_of(names.begin(), names.end(), [](const std::string& name) { return name.find("untracked") != std::string::npos; }));
  }
}

TEST_CASE("the edges around those blended are repaired on a copy", "[imported-blend]") {
  const TopoDS_Shape box = BRepBuilderAPI_Copy(BRepPrimAPI_MakeBox(40.0, 30.0, 20.0).Shape()).Shape();
  TopTools_IndexedMapOfShape edges;
  TopExp::MapShapes(box, TopAbs_EDGE, edges);
  const std::array<std::uint32_t, 1> blended{1};
  const std::vector<int> around = kernel::detail::edgesAround(box, blended);
  // The two faces of an edge of a box have seven edges between them.
  REQUIRE(around.size() == 7);
  BRep_Builder builder;
  builder.SameParameter(TopoDS::Edge(edges(1)), false);

  const TopoDS_Shape repaired = kernel::detail::withEdgesRepaired(box, around);
  TopTools_IndexedMapOfShape made;
  TopExp::MapShapes(repaired, TopAbs_EDGE, made);
  REQUIRE(made.Extent() == edges.Extent());
  CHECK(BRep_Tool::SameParameter(TopoDS::Edge(made(1))));
  CHECK_FALSE(BRep_Tool::SameParameter(TopoDS::Edge(edges(1))));
}

TEST_CASE("a result is kept repaired only within the tolerance and with its volume", "[imported-blend]") {
  const TopoDS_Shape other = BRepPrimAPI_MakeBox(1.0, 1.0, 1.0).Shape();
  const TopoDS_Shape sound = BRepPrimAPI_MakeBox(40.0, 30.0, 20.0).Shape();
  const std::optional<TopoDS_Shape> same = kernel::detail::validOrRepaired(sound, other, 1e-2);
  REQUIRE(same.has_value());
  CHECK(same.value_or(TopoDS_Shape()).IsSame(sound));

  const TopoDS_Shape broken = BRepBuilderAPI_Copy(sound).Shape();
  TopTools_IndexedMapOfShape edges;
  TopExp::MapShapes(broken, TopAbs_EDGE, edges);
  BRep_Builder().SameParameter(TopoDS::Edge(edges(1)), false);
  REQUIRE_FALSE(BRepCheck_Analyzer(broken).IsValid());
  const std::optional<TopoDS_Shape> repaired = kernel::detail::validOrRepaired(broken, other, 1e-2);
  REQUIRE(repaired.has_value());
  CHECK(BRepCheck_Analyzer(repaired.value_or(TopoDS_Shape())).IsValid());
  CHECK_THAT(kernel::detail::volumeOf(repaired.value_or(TopoDS_Shape())), WithinRel(24000.0, 1e-9));
  CHECK_FALSE(kernel::detail::validOrRepaired(broken, other, 1e-12).has_value());
}

// The block 40 x 30 x 20 whose top front edge is rounded off by 4, the round a B-spline arc swept along x.
TEST_CASE("a face next to a blend exported as a swept B-spline is offset, the blend rebuilt at its radius", "[imported-blend]") {
  const double r = 4.0;
  const Handle(Geom_BSplineCurve) arc = GeomConvert::CurveToBSplineCurve(
      GC_MakeArcOfCircle(gp_Pnt(0.0, r, 20.0), gp_Pnt(0.0, r - r * std::cos(pi / 4.0), 20.0 - r + r * std::sin(pi / 4.0)), gp_Pnt(0.0, 0.0, 20.0 - r)).Value());
  BRepBuilderAPI_MakeWire wire;
  wire.Add(BRepBuilderAPI_MakeEdge(gp_Pnt(0.0, 0.0, 0.0), gp_Pnt(0.0, 30.0, 0.0)).Edge());
  wire.Add(BRepBuilderAPI_MakeEdge(gp_Pnt(0.0, 30.0, 0.0), gp_Pnt(0.0, 30.0, 20.0)).Edge());
  wire.Add(BRepBuilderAPI_MakeEdge(gp_Pnt(0.0, 30.0, 20.0), gp_Pnt(0.0, r, 20.0)).Edge());
  wire.Add(BRepBuilderAPI_MakeEdge(arc).Edge());
  wire.Add(BRepBuilderAPI_MakeEdge(gp_Pnt(0.0, 0.0, 20.0 - r), gp_Pnt(0.0, 0.0, 0.0)).Edge());
  REQUIRE(wire.IsDone());
  const TopoDS_Shape block = BRepPrimAPI_MakePrism(BRepBuilderAPI_MakeFace(wire.Wire(), true).Face(), gp_Vec(40.0, 0.0, 0.0)).Shape();
  const kernel::Solid read = imported(block);
  const std::uint32_t blend = read.nearestFace(onBlend(20.0, r)).face;
  REQUIRE(read.faceGeometry(blend, false).kind == kernel::FaceGeometry::Kind::Other);
  const std::string blendName = read.faceNames()[blend - 1];
  const kernel::ShapeStats before = read.stats();
  REQUIRE(before.faces == 7);
  REQUIRE_THAT(before.volume, WithinRel(blockRounded(r), 1e-6));
  const std::array<std::uint32_t, 1> front{read.nearestFace({20.0, 0.0, 8.0}).face};
  const kernel::Solid moved = read.regionOffset(front, 2.0);
  const kernel::ShapeStats after = moved.stats();
  CHECK(after.valid);
  CHECK(after.faces == 7);
  CHECK(after.edges == before.edges);
  // 32 deep: the top, the bottom and both ends grow by 2 mm across.
  CHECK_THAT(after.volume, WithinRel(blockRounded(r) + 2.0 * (20.0 * 40.0), 1e-5));
  CHECK_THAT(after.area, WithinRel(before.area + 2.0 * 40.0 * 2.0 + 2.0 * 20.0 * 2.0, 1e-5));
  for (const double x : {5.0, 20.0, 35.0}) {
    std::array<double, 3> on = onBlend(x, r);
    on[1] -= 2.0;
    const kernel::Solid::NearestFace nearest = moved.nearestFace(on);
    CHECK_THAT(distance(nearest.point, on), WithinAbs(0.0, 1e-3));
    CHECK(moved.faceNames()[nearest.face - 1] == blendName);
  }
}

TEST_CASE("a blend is resized where it lies, past an end slanted to it", "[imported-blend]") {
  // A block 20 high whose right end leans back, x = 40 + y / 4, its top front edge rounded off by 4.
  const double lean = 0.25;
  BRepBuilderAPI_MakePolygon outline(gp_Pnt(0.0, 0.0, 0.0), gp_Pnt(40.0, 0.0, 0.0), gp_Pnt(40.0 + 30.0 * lean, 30.0, 0.0), gp_Pnt(0.0, 30.0, 0.0), true);
  const TopoDS_Shape block = BRepPrimAPI_MakePrism(BRepBuilderAPI_MakeFace(outline.Wire()).Face(), gp_Vec(0.0, 0.0, 20.0)).Shape();
  BRepFilletAPI_MakeFillet fillet(block);
  fillet.Add(4.0, edgeThrough(block, gp_Pnt(20.0, 0.0, 20.0)));
  fillet.Build();
  REQUIRE(fillet.IsDone());
  const kernel::Solid read = imported(fillet.Shape());
  const kernel::ShapeStats before = read.stats();
  REQUIRE(before.faces == 7);

  const std::array<std::uint32_t, 1> faces{read.nearestFace(onBlend(20.0, 4.0)).face};
  const kernel::Solid resized = read.blendsResized(faces, 5.0);
  const kernel::ShapeStats after = resized.stats();
  CHECK(after.valid);
  CHECK(after.faces == before.faces);
  CHECK(after.edges == before.edges);
  // The corner a round of radius r takes off has the area r^2 (1 - pi / 4), its centroid r (10 - 3 pi) / (12 - 3 pi)
  // behind the front, where the block is 40 + y / 4 long; the slanted end is that section stretched by sqrt(1 + 1/16).
  const double corner = 1.0 - pi / 4.0;
  const auto volume = [&](double r) { return 20.0 * 30.0 * (80.0 + 30.0 * lean) / 2.0 - r * r * corner * (40.0 + lean * r * (10.0 - 3.0 * pi) / (12.0 - 3.0 * pi)); };
  const auto area = [&](double r) {
    return -80.0 * r - lean * r * r / 2.0 + r * (20.0 * pi + lean * r * (pi / 2.0 - 1.0)) - r * r * corner * (1.0 + std::sqrt(1.0 + lean * lean));
  };
  CHECK_THAT(before.volume, WithinRel(volume(4.0), 1e-9));
  CHECK_THAT(after.volume, WithinRel(volume(5.0), 1e-9));
  CHECK_THAT(after.area, WithinRel(before.area + area(5.0) - area(4.0), 1e-9));
  const kernel::Solid::NearestFace on = resized.nearestFace(onBlend(20.0, 5.0));
  CHECK_THAT(distance(on.point, onBlend(20.0, 5.0)), WithinAbs(0.0, 1e-6));
  const kernel::FaceGeometry geometry = resized.faceGeometry(on.face, false);
  CHECK(geometry.kind == kernel::FaceGeometry::Kind::Cylinder);
  CHECK_THAT(geometry.radius, WithinAbs(5.0, 1e-9));
}

TEST_CASE("a blend that shrinks is filled back where it lies and cut to its radius", "[imported-blend]") {
  const TopoDS_Shape box = BRepPrimAPI_MakeBox(40.0, 30.0, 20.0).Shape();
  BRepFilletAPI_MakeFillet fillet(box);
  fillet.Add(4.0, edgeThrough(box, gp_Pnt(20.0, 0.0, 20.0)));
  fillet.Build();
  REQUIRE(fillet.IsDone());
  const kernel::Solid read = imported(fillet.Shape());
  const kernel::ShapeStats before = read.stats();

  const std::array<std::uint32_t, 1> faces{read.nearestFace(onBlend(20.0, 4.0)).face};
  const kernel::Solid resized = read.blendsResized(faces, 3.0);
  const kernel::ShapeStats after = resized.stats();
  CHECK(after.valid);
  CHECK(after.faces == 7);
  CHECK(after.edges == before.edges);
  CHECK_THAT(after.volume, WithinRel(blockRounded(3.0), 1e-9));
  CHECK_THAT(after.area, WithinRel(before.area + 40.0 * (2.0 - pi / 2.0) + 14.0 * (1.0 - pi / 4.0), 1e-9));
  const kernel::Solid::NearestFace on = resized.nearestFace(onBlend(20.0, 3.0));
  CHECK_THAT(distance(on.point, onBlend(20.0, 3.0)), WithinAbs(0.0, 1e-6));
  CHECK_THAT(resized.faceGeometry(on.face, false).radius, WithinAbs(3.0, 1e-9));
}

TEST_CASE("a concave blend round the foot of a boss grows where it lies", "[imported-blend]") {
  // A boss of radius 5 and 10 high on a plate 40 x 30 x 5, its foot rounded by 1.
  const TopoDS_Shape plate = BRepPrimAPI_MakeBox(40.0, 30.0, 5.0).Shape();
  const TopoDS_Shape boss = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(20.0, 15.0, 5.0), gp::DZ()), 5.0, 10.0).Shape();
  const TopoDS_Shape fused = BRepAlgoAPI_Fuse(plate, boss).Shape();
  BRepFilletAPI_MakeFillet fillet(fused);
  for (TopExp_Explorer it(fused, TopAbs_EDGE); it.More(); it.Next()) {
    const BRepAdaptor_Curve curve(TopoDS::Edge(it.Current()));
    if (curve.GetType() == GeomAbs_Circle && std::abs(curve.Value(curve.FirstParameter()).Z() - 5.0) < 1e-9) {
      fillet.Add(1.0, TopoDS::Edge(it.Current()));
    }
  }
  fillet.Build();
  REQUIRE(fillet.IsDone());
  const kernel::Solid read = imported(fillet.Shape());
  const kernel::ShapeStats before = read.stats();
  const double s = std::sqrt(0.5);
  const std::array<std::uint32_t, 1> round{read.nearestFace({26.0 - s, 15.0, 6.0 - s}).face};

  const kernel::Solid resized = read.blendsResized(round, 2.0);
  const kernel::ShapeStats after = resized.stats();
  CHECK(after.valid);
  CHECK(after.faces == before.faces);
  CHECK(after.edges == before.edges);
  // A round of radius r fills the section r^2 (1 - pi / 4) turned about the axis at its centroid, 5 + r (10 - 3 pi) / (12 - 3 pi);
  // it takes the ring 5 to 5 + r off the plate and r off the wall, and its own area is 2 pi r ((5 + r) pi / 2 - r).
  const auto filled = [](double r) { return 2.0 * pi * r * r * (1.0 - pi / 4.0) * (5.0 + r * (10.0 - 3.0 * pi) / (12.0 - 3.0 * pi)); };
  const auto area = [](double r) { return -pi * ((5.0 + r) * (5.0 + r) - 25.0) - 10.0 * pi * r + 2.0 * pi * r * ((5.0 + r) * pi / 2.0 - r); };
  CHECK_THAT(after.volume, WithinRel(before.volume - filled(1.0) + filled(2.0), 1e-6));
  CHECK_THAT(after.area, WithinRel(before.area - area(1.0) + area(2.0), 1e-6));
  const std::array<double, 3> on{27.0 - 2.0 * s, 15.0, 7.0 - 2.0 * s};
  CHECK_THAT(distance(resized.nearestFace(on).point, on), WithinAbs(0.0, 1e-6));
}

namespace {

// The 40 x 30 x 20 block, its right front vertical edge rounded by 5, then its top front edge rounded
// by `radius`: the round goes on round the corner as a torus and along the top right edge.
TopoDS_Shape roundedRoundTheCorner(double radius) {
  const TopoDS_Shape box = BRepPrimAPI_MakeBox(40.0, 30.0, 20.0).Shape();
  BRepFilletAPI_MakeFillet corner(box);
  corner.Add(5.0, edgeThrough(box, gp_Pnt(40.0, 0.0, 10.0)));
  corner.Build();
  REQUIRE(corner.IsDone());
  BRepFilletAPI_MakeFillet top(corner.Shape());
  top.Add(radius, edgeThrough(corner.Shape(), gp_Pnt(17.5, 0.0, 20.0)));
  top.Build();
  REQUIRE(top.IsDone());
  return top.Shape();
}

// Halfway round the arc of a round of `radius` on that block: on the front, on the torus halfway
// round the corner, on the right.
std::array<std::array<double, 3>, 3> onChain(double radius) {
  const double s = std::sqrt(0.5);
  const double rho = 5.0 - radius + radius * s;
  const double z = 20.0 - radius + radius * s;
  return {{{20.0, radius - radius * s, z}, {35.0 + rho * s, 5.0 - rho * s, z}, {40.0 - radius + radius * s, 20.0, z}}};
}

// A round of radius r takes a corner r^2 (1 - pi / 4) off the 60 mm of the two edges, and turned a
// quarter round the corner at its centroid 5 - r + r / (6 (1 - pi / 4)) from the axis; it replaces
// strips r wide by its arc pi r / 2, turned round the corner at 5 - r + 2 r / pi, and takes the corner
// off both ends.
double chainVolume(double r) { return 60.0 * r * r * (1.0 - pi / 4.0) + pi / 2.0 * (r * r * (1.0 - pi / 4.0) * (5.0 - r) + r * r * r / 6.0); }
double chainArea(double r) {
  return -60.0 * r * (2.0 - pi / 2.0) - pi / 4.0 * (25.0 - (5.0 - r) * (5.0 - r)) - 5.0 * pi / 2.0 * r + pi * r / 2.0 * pi / 2.0 * (5.0 - r + 2.0 * r / pi) -
         2.0 * r * r * (1.0 - pi / 4.0);
}

void checkChainResized(const kernel::Solid& read, double from, double to) {
  const kernel::ShapeStats before = read.stats();
  REQUIRE(before.faces == 10);
  const double block = 40.0 * 30.0 * 20.0 - 25.0 * 20.0 * (1.0 - pi / 4.0);
  REQUIRE_THAT(before.volume, WithinRel(block - chainVolume(from), 1e-9));

  const std::array<std::uint32_t, 1> front{read.nearestFace(onChain(from)[0]).face};
  const kernel::Solid resized = read.blendsResized(front, to);
  const kernel::ShapeStats after = resized.stats();
  CHECK(after.valid);
  CHECK(after.faces == 10);
  CHECK(after.edges == before.edges);
  CHECK(after.edges == 22);
  CHECK_THAT(after.volume, WithinRel(block - chainVolume(to), 1e-9));
  CHECK_THAT(after.area, WithinRel(before.area - chainArea(from) + chainArea(to), 1e-9));
  const std::array<kernel::FaceGeometry::Kind, 3> kinds{kernel::FaceGeometry::Kind::Cylinder, kernel::FaceGeometry::Kind::Torus,
                                                        kernel::FaceGeometry::Kind::Cylinder};
  for (std::size_t k = 0; k < 3; ++k) {
    const std::array<double, 3> on = onChain(to)[k];
    const kernel::Solid::NearestFace nearest = resized.nearestFace(on);
    CHECK_THAT(distance(nearest.point, on), WithinAbs(0.0, 1e-6));
    // Off the old radius: a piece left at it would not pass through the point.
    CHECK(distance(read.nearestFace(on).point, on) > 1e-2);
    const kernel::FaceGeometry geometry = resized.faceGeometry(nearest.face, false);
    CHECK(geometry.kind == kinds[k]);
    if (geometry.kind == kernel::FaceGeometry::Kind::Cylinder) {
      CHECK_THAT(geometry.radius, WithinAbs(to, 1e-9));
    }
  }
}

}  // namespace

TEST_CASE("a round going on round a corner is resized along its whole chain", "[imported-blend]") {
  const kernel::Solid read = imported(roundedRoundTheCorner(2.0));
  SECTION("grown from 2 to 3") { checkChainResized(read, 2.0, 3.0); }
  SECTION("shrunk from 2 to 1.5") { checkChainResized(read, 2.0, 1.5); }
}

TEST_CASE("a round going on round a corner is resized along its whole chain as modelled", "[imported-blend]") {
  const auto edgeAt = [](const kernel::Solid& solid, const std::array<double, 3>& middle) {
    for (std::uint32_t id = 1; id <= static_cast<std::uint32_t>(solid.stats().edges); ++id) {
      if (distance(solid.edgePointAt(id, solid.edgeLength(id) / 2.0).point, middle) < 1e-6) {
        return std::array<std::uint32_t, 1>{id};
      }
    }
    FAIL("no edge through the point");
    return std::array<std::uint32_t, 1>{};
  };
  const kernel::Solid box = kernel::Solid::box(40.0, 30.0, 20.0);
  const kernel::Solid corner = box.filletEdges(edgeAt(box, {40.0, 0.0, 10.0}), 5.0, 7);
  checkChainResized(corner.filletEdges(edgeAt(corner, {17.5, 0.0, 20.0}), 2.0, 8), 2.0, 3.0);
}

namespace {

// A 40 x 30 plate whose top is an arc of radius 50 crowned 12 high, its top edges rounded by `left` at
// x = -20 and `right` at x = 20: the rounds lie inside the arc of the top, tangent to it from within.
TopoDS_Shape crowned(double left, double right) {
  const double side = -38.0 + std::sqrt(2500.0 - 400.0);
  BRepBuilderAPI_MakeWire wire;
  wire.Add(BRepBuilderAPI_MakeEdge(gp_Pnt(-20.0, 0.0, 0.0), gp_Pnt(20.0, 0.0, 0.0)).Edge());
  wire.Add(BRepBuilderAPI_MakeEdge(gp_Pnt(20.0, 0.0, 0.0), gp_Pnt(20.0, 0.0, side)).Edge());
  wire.Add(BRepBuilderAPI_MakeEdge(GC_MakeArcOfCircle(gp_Pnt(20.0, 0.0, side), gp_Pnt(0.0, 0.0, 12.0), gp_Pnt(-20.0, 0.0, side)).Value()).Edge());
  wire.Add(BRepBuilderAPI_MakeEdge(gp_Pnt(-20.0, 0.0, side), gp_Pnt(-20.0, 0.0, 0.0)).Edge());
  const TopoDS_Shape plate = BRepPrimAPI_MakePrism(BRepBuilderAPI_MakeFace(wire.Wire()).Face(), gp_Vec(0.0, 30.0, 0.0)).Shape();
  BRepFilletAPI_MakeFillet fillet(plate);
  fillet.Add(left, edgeThrough(plate, gp_Pnt(-20.0, 15.0, side)));
  fillet.Add(right, edgeThrough(plate, gp_Pnt(20.0, 15.0, side)));
  fillet.Build();
  REQUIRE(fillet.IsDone());
  return fillet.Shape();
}

}  // namespace

TEST_CASE("an arc of a profile running into smaller rounds inside it is no blend; the rounds are resized", "[imported-blend]") {
  const double side = -38.0 + std::sqrt(2500.0 - 400.0);
  const kernel::Solid read = imported(crowned(2.0, 2.0));
  const kernel::ShapeStats before = read.stats();
  REQUIRE(before.faces == 8);
  const std::array<std::uint32_t, 1> top{read.nearestFace({0.0, 15.0, 12.0}).face};
  CHECK_THROWS_WITH(read.blendsResized(top, 60.0), ContainsSubstring("is not a blend: it wraps round a face it runs into"));

  const std::array<std::uint32_t, 1> round{read.nearestFace({20.0, 15.0, side}).face};
  REQUIRE(read.faceGeometry(round[0], false).kind == kernel::FaceGeometry::Kind::Cylinder);
  const kernel::Solid resized = read.blendsResized(round, 2.5);
  const kernel::ShapeStats after = resized.stats();
  const kernel::ShapeStats modelled = imported(crowned(2.0, 2.5)).stats();
  CHECK(after.valid);
  CHECK(after.faces == 8);
  CHECK(after.edges == before.edges);
  CHECK_THAT(after.volume, WithinRel(modelled.volume, 1e-9));
  CHECK_THAT(after.area, WithinRel(modelled.area, 1e-9));
  const kernel::FaceGeometry cylinder = resized.faceGeometry(resized.nearestFace({20.0, 15.0, side}).face, false);
  CHECK(cylinder.kind == kernel::FaceGeometry::Kind::Cylinder);
  CHECK_THAT(cylinder.radius, WithinAbs(2.5, 1e-9));
}
