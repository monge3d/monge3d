// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Faces the mesher leaves bare: healed and drawn when they can be, else listed without
// triangles while the rest of the body, and every other body, is drawn.
#include <array>
#include <cmath>
#include <cstdint>
#include <map>
#include <numbers>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <GeomAdaptor_Surface.hxx>
#include <Geom2d_Curve.hxx>
#include <Geom_Plane.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Compound.hxx>
#include <TopoDS_Wire.hxx>
#include <gp_Pln.hxx>

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>
#include <catch2/matchers/catch_matchers_string.hpp>

#include "kernel/mesh.hpp"
#include "kernel/solid.hpp"
#include "kernel_internal.hpp"

namespace kernel {
struct MeasureAccess {
  static const TopoDS_Shape& shape(const Solid& solid) { return solid.impl_->shape; }
};
}  // namespace kernel

using Catch::Matchers::ContainsSubstring;
using Catch::Matchers::WithinRel;
using std::numbers::pi;

namespace {

std::size_t bare(const kernel::Mesh& mesh) {
  std::size_t count = 0;
  for (std::size_t k = 2; k < mesh.faceRanges.size(); k += 3) {
    count += mesh.faceRanges[k] == 0 ? 1 : 0;
  }
  return count;
}

double area(const kernel::Mesh& mesh) {
  double sum = 0.0;
  for (std::size_t t = 0; t + 2 < mesh.indices.size(); t += 3) {
    std::array<std::array<double, 3>, 3> p{};
    for (std::size_t c = 0; c < 3; ++c) {
      for (std::size_t a = 0; a < 3; ++a) {
        p[c][a] = mesh.positions[3 * static_cast<std::size_t>(mesh.indices[t + c]) + a];
      }
    }
    const std::array<double, 3> u{p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]};
    const std::array<double, 3> v{p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]};
    sum += 0.5 * std::hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
  }
  return sum;
}

// The sides of the triangles, corners welded where their positions are equal, used other than twice.
std::size_t openSides(const kernel::Mesh& mesh) {
  std::map<std::array<float, 3>, std::uint32_t> welded;
  std::vector<std::uint32_t> corner(mesh.positions.size() / 3);
  for (std::size_t k = 0; k < corner.size(); ++k) {
    const std::array<float, 3> at{mesh.positions[3 * k], mesh.positions[3 * k + 1], mesh.positions[3 * k + 2]};
    corner[k] = welded.try_emplace(at, static_cast<std::uint32_t>(welded.size())).first->second;
  }
  std::map<std::pair<std::uint32_t, std::uint32_t>, int> sides;
  for (std::size_t t = 0; t + 2 < mesh.indices.size(); t += 3) {
    for (std::size_t c = 0; c < 3; ++c) {
      const std::uint32_t a = corner[mesh.indices[t + c]];
      const std::uint32_t b = corner[mesh.indices[t + (c + 1) % 3]];
      if (a != b) {
        ++sides[std::minmax(a, b)];
      }
    }
  }
  std::size_t open = 0;
  for (const auto& [side, uses] : sides) {
    open += uses == 2 ? 0 : 1;
  }
  return open;
}

TopoDS_Shape& shapeOf(kernel::Solid& solid) { return const_cast<TopoDS_Shape&>(kernel::MeasureAccess::shape(solid)); }

}  // namespace

TEST_CASE("valid solids are drawn closed, every face triangulated", "[mesh][bare]") {
  const kernel::Solid block = kernel::Solid::box(40.0, 40.0, 10.0);
  const kernel::Solid box = kernel::Solid::box(10.0, 20.0, 30.0);
  const kernel::Solid cylinder = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 5.0, 12.0, "cylinder");
  const kernel::Solid bossed = block.united(kernel::Solid::cylinder({20.0, 20.0, 5.0}, {0.0, 0.0, 1.0}, 8.0, 20.0, "boss"));
  const std::array<const kernel::Solid*, 3> solids{&box, &cylinder, &bossed};
  const std::array<std::size_t, 3> faces{6, 3, 8};
  for (std::size_t k = 0; k < solids.size(); ++k) {
    const kernel::Mesh mesh = solids[k]->tessellate(0.05);
    CHECK(mesh.faceRanges.size() / 3 == faces[k]);
    CHECK(bare(mesh) == 0);
    CHECK(openSides(mesh) == 0);
  }
}

TEST_CASE("a face whose edges lost their curves on its surface is healed and drawn", "[mesh][bare]") {
  kernel::Solid cylinder = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 5.0, 12.0, "cylinder");
  int stripped = 0;
  for (TopExp_Explorer faces(shapeOf(cylinder), TopAbs_FACE); faces.More(); faces.Next()) {
    const TopoDS_Face face = TopoDS::Face(faces.Current());
    if (GeomAdaptor_Surface(BRep_Tool::Surface(face)).GetType() != GeomAbs_Cylinder) {
      continue;
    }
    for (TopExp_Explorer edges(face, TopAbs_EDGE); edges.More(); edges.Next()) {
      const TopoDS_Edge edge = TopoDS::Edge(edges.Current());
      if (!BRep_Tool::IsClosed(edge, face) && !BRep_Tool::Degenerated(edge)) {
        BRep_Builder().UpdateEdge(edge, Handle(Geom2d_Curve)(), face, BRep_Tool::Tolerance(edge));
        ++stripped;
      }
    }
  }
  REQUIRE(stripped == 2);
  const kernel::Mesh mesh = cylinder.tessellate(0.05);
  CHECK(mesh.faceRanges.size() / 3 == 3);
  CHECK(bare(mesh) == 0);
  CHECK_THAT(area(mesh), WithinRel(2.0 * pi * 5.0 * 12.0 + 2.0 * pi * 25.0, 0.01));
  CHECK(mesh.edgeRanges.size() / 3 == 2);
}

TEST_CASE("a face that cannot be triangulated leaves its body and the others drawn, and the export refuses", "[mesh][bare]") {
  // A sliver beside a box: a planar face bounded by one segment travelled there and back.
  kernel::Solid broken = kernel::Solid::box(10.0, 10.0, 10.0);
  const TopoDS_Vertex a = BRepBuilderAPI_MakeVertex(gp_Pnt(0.0, 0.0, 20.0));
  const TopoDS_Vertex b = BRepBuilderAPI_MakeVertex(gp_Pnt(10.0, 0.0, 20.0));
  TopoDS_Wire wire;
  BRep_Builder builder;
  builder.MakeWire(wire);
  builder.Add(wire, BRepBuilderAPI_MakeEdge(a, b).Edge());
  builder.Add(wire, BRepBuilderAPI_MakeEdge(b, a).Edge());
  const TopoDS_Face sliver = BRepBuilderAPI_MakeFace(gp_Pln(gp_Pnt(0.0, 0.0, 20.0), gp_Dir(0.0, 0.0, 1.0)), wire, true).Face();
  TopoDS_Compound both;
  builder.MakeCompound(both);
  builder.Add(both, shapeOf(broken));
  builder.Add(both, sliver);
  shapeOf(broken) = both;

  const kernel::Mesh alone = broken.tessellate(0.1);
  CHECK(alone.faceRanges.size() / 3 == 7);
  CHECK(bare(alone) == 1);
  CHECK(alone.indices.size() / 3 == 12);
  CHECK(openSides(alone) == 0);

  const kernel::Solid whole = kernel::Solid::box(5.0, 5.0, 5.0);
  const kernel::Solid fresh = kernel::Solid::box(10.0, 10.0, 10.0);
  const std::vector<const kernel::Solid*> request{&broken, &whole, &fresh};
  const std::vector<kernel::Mesh> meshes = kernel::tessellateAll(request, {0.1, 0.0, 0.5});
  REQUIRE(meshes.size() == 3);
  CHECK(bare(meshes[0]) == 1);
  for (std::size_t k = 1; k < 3; ++k) {
    CHECK(bare(meshes[k]) == 0);
    CHECK(meshes[k].indices.size() / 3 == 12);
  }

  const std::vector<const kernel::Solid*> exported{&broken};
  CHECK_THROWS_WITH(kernel::exportStl(exported, 0.1, true), ContainsSubstring("the file would have holes"));
}
