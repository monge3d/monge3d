// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_NurbsConvert.hxx>
#include <Geom_BSplineSurface.hxx>
#include <TColStd_Array1OfInteger.hxx>
#include <TColStd_Array1OfReal.hxx>
#include <TColStd_Array2OfReal.hxx>
#include <TColgp_Array2OfPnt.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedMapOfShape.hxx>

#include "kernel_internal.hpp"

using Catch::Matchers::WithinAbs;
using Catch::Matchers::WithinRel;
using kernel::detail::boundaryVolumeProperties;
using kernel::detail::rationalFace;
using kernel::detail::surfaceProperties;
using kernel::detail::volumeOf;

namespace {

constexpr double pi = std::numbers::pi;

TopoDS_Shape nurbs(const TopoDS_Shape& shape) {
  return BRepBuilderAPI_NurbsConvert(shape, true).Shape();
}

std::vector<TopoDS_Face> rationalFaces(const TopoDS_Shape& shape) {
  std::vector<TopoDS_Face> faces;
  for (TopExp_Explorer face(shape, TopAbs_FACE); face.More(); face.Next()) {
    if (rationalFace(TopoDS::Face(face.Current()))) {
      faces.push_back(TopoDS::Face(face.Current()));
    }
  }
  return faces;
}

std::size_t wiresOf(const TopoDS_Face& face) {
  TopTools_IndexedMapOfShape wires;
  TopExp::MapShapes(face, TopAbs_WIRE, wires);
  return static_cast<std::size_t>(wires.Extent());
}

GProp_GProps measured(const TopoDS_Shape& shape) {
  GProp_GProps props;
  surfaceProperties(shape, props);
  return props;
}

}  // namespace

TEST_CASE("A sphere written as a rational spline, with its poles and seam, is measured as the sphere") {
  const double r = 5.0;
  const gp_Pnt centre(3.0, -2.0, 5.0);
  const TopoDS_Shape sphere = nurbs(BRepPrimAPI_MakeSphere(centre, r).Shape());
  REQUIRE(rationalFaces(sphere).size() == 1);
  const TopoDS_Face face = rationalFaces(sphere).front();
  const double area = 4.0 * pi * r * r;
  for (const TopoDS_Shape& shape : {TopoDS_Shape(face), face.Reversed()}) {
    const GProp_GProps props = measured(shape);
    CHECK_THAT(props.Mass(), WithinRel(area, 1e-8));
    CHECK(props.CentreOfMass().Distance(centre) < 1e-7);
    // A thin spherical shell of mass `A` about its centre: `2/3 A r^2` about each axis.
    const gp_Mat inertia = props.MatrixOfInertia();
    for (int i = 1; i <= 3; ++i) {
      for (int j = 1; j <= 3; ++j) {
        CHECK_THAT(inertia(i, j), WithinAbs(i == j ? 2.0 / 3.0 * area * r * r : 0.0, 1e-6 * area * r * r));
      }
    }
  }
  CHECK_THAT(volumeOf(sphere), WithinRel(4.0 / 3.0 * pi * r * r * r, 1e-6));
}

TEST_CASE("A solid of rational faces has its volume and inertia integrated along their boundaries") {
  const double r = 10.0;
  const double length = 40.0;
  const double a = 4.0;
  const double z1 = 10.0;
  const double z2 = 25.0;
  const TopoDS_Shape exact = BRepAlgoAPI_Cut(BRepPrimAPI_MakeCylinder(r, length).Shape(), BRepPrimAPI_MakeBox(gp_Pnt(-2.0 * r, -a, z1), 2.0 * r, 2.0 * a, z2 - z1).Shape()).Shape();
  const TopoDS_Shape shape = nurbs(exact);
  REQUIRE_FALSE(rationalFaces(shape).empty());
  TopTools_IndexedMapOfShape faces;
  TopTools_IndexedMapOfShape edges;
  TopExp::MapShapes(shape, TopAbs_FACE, faces);
  TopExp::MapShapes(shape, TopAbs_EDGE, edges);
  CHECK(faces.Extent() == 8);
  CHECK(edges.Extent() == 15);

  const double depth = std::sqrt(r * r - a * a);
  const double window = a * depth + r * r * std::asin(a / r);
  const double volume = pi * r * r * length - window * (z2 - z1);
  const double area = 2.0 * pi * r * (length + r) + (2.0 * a + 2.0 * depth - 2.0 * r * std::asin(a / r)) * (z2 - z1) + 2.0 * window;
  CHECK_THAT(measured(shape).Mass(), WithinRel(area, 1e-7));
  CHECK_THAT(volumeOf(shape), WithinRel(volume, 1e-7));

  GProp_GProps props;
  REQUIRE(boundaryVolumeProperties(shape, props));
  CHECK_THAT(props.Mass(), WithinRel(volume, 1e-7));
  GProp_GProps reference;
  BRepGProp::VolumeProperties(exact, reference, 1e-10);
  CHECK(props.CentreOfMass().Distance(reference.CentreOfMass()) < 1e-6);
  const gp_Mat expected = reference.MatrixOfInertia();
  const gp_Mat inertia = props.MatrixOfInertia();
  for (int i = 1; i <= 3; ++i) {
    for (int j = 1; j <= 3; ++j) {
      CHECK_THAT(inertia(i, j), WithinAbs(expected(i, j), 1e-6 * expected(1, 1)));
    }
  }

  // One face alone closes nothing.
  GProp_GProps open;
  CHECK_FALSE(boundaryVolumeProperties(rationalFaces(shape).front(), open));
}

TEST_CASE("A spline flagged rational whose weights are equal is measured as a polynomial one") {
  // Arrays over storage of their own leave the analyzer no false free.
  std::array<gp_Pnt, 4> poleStorage{gp_Pnt(0, 0, 0), gp_Pnt(0, 10, 0), gp_Pnt(10, 0, 0), gp_Pnt(10, 10, 0)};
  std::array<double, 4> weightStorage{1.0, 1.0, 1.0, 1.0 + 1e-9};
  std::array<double, 2> knotStorage{0.0, 1.0};
  std::array<int, 2> multStorage{2, 2};
  const TColgp_Array2OfPnt poles(poleStorage.front(), 1, 2, 1, 2);
  TColStd_Array2OfReal weights(weightStorage.front(), 1, 2, 1, 2);
  const TColStd_Array1OfReal knots(knotStorage.front(), 1, 2);
  const TColStd_Array1OfInteger mults(multStorage.front(), 1, 2);
  const Handle(Geom_BSplineSurface) flat = new Geom_BSplineSurface(poles, weights, knots, knots, mults, mults, 1, 1);
  REQUIRE(flat->IsURational());
  const TopoDS_Face face = BRepBuilderAPI_MakeFace(flat, 1e-7);
  CHECK_FALSE(rationalFace(face));
  CHECK_THAT(measured(face).Mass(), WithinRel(100.0, 1e-8));
  weights(2, 2) = 2.0;
  CHECK(rationalFace(BRepBuilderAPI_MakeFace(new Geom_BSplineSurface(poles, weights, knots, knots, mults, mults, 1, 1), 1e-7)));
}

TEST_CASE("A spherical cap written as a rational spline, trimmed round one pole, is measured as the cap") {
  const double r = 5.0;
  const double h = 2.0;
  const double height = r - h;
  const TopoDS_Shape cap = nurbs(BRepAlgoAPI_Common(BRepPrimAPI_MakeSphere(r).Shape(), BRepPrimAPI_MakeBox(gp_Pnt(-10, -10, h), 20, 20, 10).Shape()).Shape());
  REQUIRE(rationalFaces(cap).size() == 1);
  // Archimedes: the cap has the area of its band of the circumscribed cylinder, and its centroid halfway up.
  const GProp_GProps props = measured(rationalFaces(cap).front());
  CHECK_THAT(props.Mass(), WithinRel(2.0 * pi * r * height, 1e-8));
  CHECK_THAT(props.CentreOfMass().Z(), WithinRel((r + h) / 2.0, 1e-8));
  CHECK_THAT(props.CentreOfMass().X(), WithinAbs(0.0, 1e-8));
  CHECK_THAT(measured(cap).Mass(), WithinRel(2.0 * pi * r * height + pi * (r * r - h * h), 1e-8));
  CHECK_THAT(volumeOf(cap), WithinRel(pi * height * height * (3.0 * r - height) / 3.0, 1e-6));
}

TEST_CASE("A cylinder written as a rational spline, with a window through its side, is measured as the cylinder") {
  const double r = 10.0;
  const double length = 40.0;
  const double a = 4.0;
  const double z1 = 10.0;
  const double z2 = 25.0;
  const TopoDS_Shape exact = BRepAlgoAPI_Cut(BRepPrimAPI_MakeCylinder(r, length).Shape(), BRepPrimAPI_MakeBox(gp_Pnt(-2.0 * r, -a, z1), 2.0 * r, 2.0 * a, z2 - z1).Shape()).Shape();
  const TopoDS_Shape shape = nurbs(exact);
  TopoDS_Face side;
  for (const TopoDS_Face& face : rationalFaces(shape)) {
    if (wiresOf(face) == 2) {
      side = face;
    }
  }
  REQUIRE(!side.IsNull());
  // Away from the seam at `x = r`, the window removes `|y| < a`, `x < 0` of the wall: an angle of `2 asin(a / r)` over `z2 - z1`.
  const double angle = 2.0 * std::asin(a / r);
  const double area = 2.0 * pi * r * length - r * angle * (z2 - z1);
  const double momentX = 2.0 * r * a * (z2 - z1);
  const double momentZ = pi * r * length * length - r * angle * (z2 * z2 - z1 * z1) / 2.0;
  for (const TopoDS_Shape& face : {TopoDS_Shape(side), side.Reversed()}) {
    const GProp_GProps props = measured(face);
    CHECK_THAT(props.Mass(), WithinRel(area, 1e-8));
    CHECK_THAT(props.CentreOfMass().X(), WithinRel(momentX / area, 1e-7));
    CHECK_THAT(props.CentreOfMass().Y(), WithinAbs(0.0, 1e-8));
    CHECK_THAT(props.CentreOfMass().Z(), WithinRel(momentZ / area, 1e-8));
  }
  // The inertia against the library's on the exact cylinder, which it integrates exactly.
  TopoDS_Face cylinder;
  for (TopExp_Explorer face(exact, TopAbs_FACE); face.More(); face.Next()) {
    if (BRepAdaptor_Surface(TopoDS::Face(face.Current())).GetType() == GeomAbs_Cylinder) {
      cylinder = TopoDS::Face(face.Current());
    }
  }
  REQUIRE(!cylinder.IsNull());
  GProp_GProps reference;
  BRepGProp::SurfaceProperties(cylinder, reference, 1e-10);
  CHECK_THAT(reference.Mass(), WithinRel(area, 1e-8));
  const gp_Mat expected = reference.MatrixOfInertia();
  const gp_Mat inertia = measured(side).MatrixOfInertia();
  for (int i = 1; i <= 3; ++i) {
    for (int j = 1; j <= 3; ++j) {
      CHECK_THAT(inertia(i, j), WithinAbs(expected(i, j), 1e-7 * expected(1, 1)));
    }
  }
  // The section the window takes out of the solid: `x < 0`, `|y| < a` inside the circle.
  const double window = a * std::sqrt(r * r - a * a) + r * r * std::asin(a / r);
  CHECK_THAT(volumeOf(shape), WithinRel(pi * r * r * length - window * (z2 - z1), 1e-6));
}
