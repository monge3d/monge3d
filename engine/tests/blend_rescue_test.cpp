// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <numbers>
#include <string>
#include <vector>

#include <unistd.h>

#include <BRepAlgoAPI_Fuse.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <IFSelect_ReturnStatus.hxx>
#include <STEPControl_Writer.hxx>
#include <gp_Pnt.hxx>

#include "kernel/solid.hpp"

// Edge Blend and Chamfer on bodies the library refuses as they come: faces split on one surface.

using Catch::Matchers::WithinRel;
using std::numbers::pi;

namespace {

kernel::Solid imported(const TopoDS_Shape& shape) {
  const auto file = std::filesystem::temp_directory_path() / ("blend-rescue-" + std::to_string(::getpid()) + ".step");
  STEPControl_Writer writer;
  REQUIRE(writer.Transfer(shape, STEPControl_AsIs) == IFSelect_RetDone);
  REQUIRE(writer.Write(file.string().c_str()) == IFSelect_RetDone);
  kernel::Solid read = kernel::Solid::readStep(file);
  std::filesystem::remove(file);
  return read;
}

std::uint32_t edgeThrough(const kernel::Solid& solid, const std::array<double, 3>& middle) {
  for (std::uint32_t id = 1; id <= solid.stats().edges; ++id) {
    const auto at = solid.edgePointAt(id, solid.edgeLength(id) / 2.0).point;
    if (std::hypot(at[0] - middle[0], at[1] - middle[1], at[2] - middle[2]) < 1e-6) {
      return id;
    }
  }
  FAIL("no edge through the point");
  return 0;
}

// A 40 x 30 x 20 block whose top, bottom, front and back faces are split 1 mm from its left face.
TopoDS_Shape stripped() {
  const TopoDS_Shape strip = BRepPrimAPI_MakeBox(gp_Pnt(0.0, 0.0, 0.0), 1.0, 30.0, 20.0).Shape();
  const TopoDS_Shape rest = BRepPrimAPI_MakeBox(gp_Pnt(1.0, 0.0, 0.0), 39.0, 30.0, 20.0).Shape();
  return BRepAlgoAPI_Fuse(strip, rest).Shape();
}

}  // namespace

TEST_CASE("an edge blend wider than a split face beside it crosses the split", "[blend-rescue]") {
  const kernel::Solid read = imported(stripped());
  REQUIRE(read.stats().faces == 10);
  const std::array<std::uint32_t, 1> edge{edgeThrough(read, {0.0, 15.0, 20.0})};
  const kernel::Solid blended = read.filletEdges(edge, 2.0);
  const kernel::ShapeStats after = blended.stats();
  CHECK(after.valid);
  CHECK(after.faces == 7);
  CHECK(after.edges == 15);
  CHECK_THAT(after.volume, WithinRel(40.0 * 30.0 * 20.0 - 30.0 * 4.0 * (1.0 - pi / 4.0), 1e-6));
  CHECK_THAT(after.area, WithinRel(2.0 * (40.0 * 30.0 + 40.0 * 20.0 + 30.0 * 20.0) - 30.0 * 2.0 * (2.0 - pi / 2.0) - 2.0 * 4.0 * (1.0 - pi / 4.0), 1e-6));
}

TEST_CASE("a chamfer wider than a split face beside it crosses the split", "[blend-rescue]") {
  const kernel::Solid read = imported(stripped());
  const std::array<std::uint32_t, 1> edge{edgeThrough(read, {0.0, 15.0, 20.0})};
  const kernel::Solid chamfered = read.chamferEdges(edge, 2.0);
  const kernel::ShapeStats after = chamfered.stats();
  CHECK(after.valid);
  CHECK(after.faces == 7);
  CHECK(after.edges == 15);
  CHECK_THAT(after.volume, WithinRel(40.0 * 30.0 * 20.0 - 30.0 * 2.0, 1e-6));
  CHECK_THAT(after.area, WithinRel(2.0 * (40.0 * 30.0 + 40.0 * 20.0 + 30.0 * 20.0) - 30.0 * 4.0 + 30.0 * 2.0 * std::sqrt(2.0) - 2.0 * 2.0, 1e-6));
}

TEST_CASE("a face merged for a blend answers to none of the names of its pieces", "[blend-rescue]") {
  const kernel::Solid read = imported(stripped());
  const std::vector<std::string> names = read.faceNames();
  const std::string strip = names[read.nearestFace({0.5, 15.0, 20.0}).face - 1];
  const std::string rest = names[read.nearestFace({20.0, 15.0, 20.0}).face - 1];
  const std::array<std::uint32_t, 1> edge{edgeThrough(read, {0.0, 15.0, 20.0})};
  const kernel::Solid blended = read.filletEdges(edge, 2.0);
  const std::vector<std::string> after = blended.faceNames();
  CHECK(std::find(after.begin(), after.end(), strip) == after.end());
  CHECK(std::find(after.begin(), after.end(), rest) == after.end());
  const std::string top = after[blended.nearestFace({20.0, 15.0, 20.0}).face - 1];
  CHECK(top == std::min(strip, rest) + "+" + std::max(strip, rest));
}

TEST_CASE("an asymmetric chamfer is not retried on merged faces, whose names would choose its side", "[blend-rescue]") {
  const kernel::Solid read = imported(stripped());
  const std::array<std::uint32_t, 1> edge{edgeThrough(read, {0.0, 15.0, 20.0})};
  kernel::ChamferSection section;
  section.kind = kernel::ChamferSection::Kind::Asymmetric;
  section.distance = 2.0;
  section.distance2 = 2.0;
  CHECK_THROWS(read.chamferEdges(edge, section, "chamfer:1"));
}

TEST_CASE("faces split far from the blend keep their names", "[blend-rescue]") {
  // The block cut at x = 1, 20 and 39: the top from x = 39 and the front from x = 20 lie past two rings of faces from the edge.
  TopoDS_Shape block = BRepPrimAPI_MakeBox(gp_Pnt(0.0, 0.0, 0.0), 1.0, 30.0, 20.0).Shape();
  for (const auto& [from, length] : std::array<std::array<double, 2>, 3>{{{1.0, 19.0}, {20.0, 19.0}, {39.0, 1.0}}}) {
    block = BRepAlgoAPI_Fuse(block, BRepPrimAPI_MakeBox(gp_Pnt(from, 0.0, 0.0), length, 30.0, 20.0).Shape()).Shape();
  }
  const kernel::Solid read = imported(block);
  const std::vector<std::string> names = read.faceNames();
  const std::string far = names[read.nearestFace({39.5, 15.0, 20.0}).face - 1];
  const std::string farFront = names[read.nearestFace({30.0, 0.0, 10.0}).face - 1];
  const std::array<std::uint32_t, 1> edge{edgeThrough(read, {0.0, 15.0, 20.0})};
  const kernel::Solid blended = read.filletEdges(edge, 2.0);
  const kernel::ShapeStats after = blended.stats();
  CHECK(after.valid);
  CHECK_THAT(after.volume, WithinRel(40.0 * 30.0 * 20.0 - 30.0 * 4.0 * (1.0 - pi / 4.0), 1e-6));
  const std::vector<std::string> kept = blended.faceNames();
  CHECK(kept[blended.nearestFace({39.5, 15.0, 20.0}).face - 1] == far);
  CHECK(kept[blended.nearestFace({30.0, 0.0, 10.0}).face - 1] == farFront);
}
