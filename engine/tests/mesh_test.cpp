// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <cmath>
#include <cstddef>
#include <limits>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include "kernel/solid.hpp"

using Catch::Matchers::WithinAbs;

namespace {

// Fresh solids each time: a mesh is kept on the solid, and a second mesher
// would find it instead of making its own.
std::vector<std::unique_ptr<kernel::Solid>> assortment() {
  std::vector<std::unique_ptr<kernel::Solid>> solids;
  const auto add = [&](kernel::Solid solid) { solids.push_back(std::make_unique<kernel::Solid>(std::move(solid))); };
  add(kernel::Solid::box(10.0, 20.0, 30.0));
  add(kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 5.0, 12.0, "cylinder"));
  add(kernel::Solid::sphere({1.0, 2.0, 3.0}, 7.0, "sphere"));
  add(kernel::Solid::cone({0.0, 0.0, 0.0}, {1.0, 0.0, 0.0}, 4.0, 0.0, 9.0, "cone"));
  const auto block = kernel::Solid::box(40.0, 40.0, 10.0);
  add(block.united(kernel::Solid::cylinder({20.0, 20.0, 5.0}, {0.0, 0.0, 1.0}, 8.0, 20.0, "boss")));
  add(kernel::Solid::box(300.0, 200.0, 100.0));
  return solids;
}

std::vector<const kernel::Solid*> pointers(const std::vector<std::unique_ptr<kernel::Solid>>& solids) {
  std::vector<const kernel::Solid*> out;
  out.reserve(solids.size());
  for (const auto& solid : solids) {
    out.push_back(solid.get());
  }
  return out;
}

std::size_t triangles(const kernel::Mesh& mesh) { return mesh.indices.size() / 3; }

void checkSame(const kernel::Mesh& a, const kernel::Mesh& b) {
  CHECK(a.positions == b.positions);
  CHECK(a.normals == b.normals);
  CHECK(a.indices == b.indices);
  CHECK(a.faceRanges == b.faceRanges);
  CHECK(a.edgePositions == b.edgePositions);
  CHECK(a.edgeRanges == b.edgeRanges);
}

}  // namespace

TEST_CASE("meshes made together on several threads are those made one by one") {
  const auto one = assortment();
  const auto together = assortment();
  const auto meshes = kernel::tessellateAll(pointers(together), {.linear = 0.08}, 4);
  REQUIRE(meshes.size() == one.size());
  for (std::size_t k = 0; k < one.size(); ++k) {
    checkSame(meshes[k], one[k]->tessellate(0.08));
  }
  // The box of 10 x 20 x 30 has two triangles per face; the sphere and the cone mesh on.
  CHECK(triangles(meshes[0]) == 12);
  CHECK(triangles(meshes[2]) > 100);
  CHECK(triangles(meshes[3]) > 20);
}

TEST_CASE("one thread and several threads give the same meshes in the same order") {
  const auto serial = assortment();
  const auto parallel = assortment();
  const kernel::MeshTolerance tolerance{.linear = 0.08, .relative = 0.0005};
  const auto a = kernel::tessellateAll(pointers(serial), tolerance, 1);
  const auto b = kernel::tessellateAll(pointers(parallel), tolerance, 6);
  REQUIRE(a.size() == serial.size());
  REQUIRE(b.size() == a.size());
  for (std::size_t k = 0; k < a.size(); ++k) {
    INFO("solid " << k);
    CHECK(!a[k].indices.empty());
    checkSame(a[k], b[k]);
  }
  // Distinct meshes: a slot swap would show.
  CHECK(a[0].positions != a[5].positions);
}

TEST_CASE("solids sharing a face are one group, meshed in their order as one after the other") {
  const auto build = [] {
    struct Set {
      kernel::Solid block = kernel::Solid::box(40.0, 40.0, 10.0);
      kernel::Solid boss = block.united(kernel::Solid::cylinder({20.0, 20.0, 5.0}, {0.0, 0.0, 1.0}, 8.0, 20.0, "boss"));
      kernel::Solid ball = kernel::Solid::sphere({100.0, 0.0, 0.0}, 5.0, "ball");
      kernel::Solid pin = kernel::Solid::cylinder({0.0, 100.0, 0.0}, {0.0, 0.0, 1.0}, 3.0, 9.0, "pin");
    };
    return std::make_unique<Set>();
  };
  const auto together = build();
  const auto alone = build();
  const std::vector<const kernel::Solid*> solids{&together->ball, &together->boss, &together->pin, &together->block};
  const auto groups = kernel::meshGroups(solids);
  REQUIRE(groups == std::vector<std::vector<std::size_t>>{{0}, {1, 3}, {2}});

  const auto meshes = kernel::tessellateAll(solids, {.linear = 0.08}, 3);
  const std::vector<const kernel::Solid*> order{&alone->ball, &alone->boss, &alone->pin, &alone->block};
  for (std::size_t k = 0; k < order.size(); ++k) {
    INFO("solid " << k);
    checkSame(meshes[k], order[k]->tessellate(0.08));
  }
  CHECK(meshes[3].faceRanges.size() == 18);
}

TEST_CASE("each node of a curved face has the unit normal of its surface") {
  const auto cylinder = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 5.0, 12.0, "cylinder");
  const auto sphere = kernel::Solid::sphere({1.0, 2.0, 3.0}, 7.0, "sphere");
  const std::vector<const kernel::Solid*> solids{&cylinder, &sphere};
  const auto meshes = kernel::tessellateAll(solids, {.linear = 0.05});
  const auto& wall = meshes[0];
  const auto wallId = cylinder.faceByName("cylinder:wall");
  REQUIRE(wallId.has_value());
  for (std::size_t r = 0; r < wall.faceRanges.size(); r += 3) {
    if (wall.faceRanges[r] != wallId.value_or(0)) {
      continue;
    }
    for (std::size_t i = wall.faceRanges[r + 1]; i < wall.faceRanges[r + 1] + wall.faceRanges[r + 2]; ++i) {
      const std::size_t n = std::size_t{wall.indices[i]} * 3;
      const double radius = std::hypot(wall.positions[n], wall.positions[n + 1]);
      CHECK_THAT(wall.normals[n], WithinAbs(wall.positions[n] / radius, 1e-5));
      CHECK_THAT(wall.normals[n + 1], WithinAbs(wall.positions[n + 1] / radius, 1e-5));
      CHECK_THAT(wall.normals[n + 2], WithinAbs(0.0, 1e-6));
    }
  }
  // At the poles, where the surface has no normal, the facets give one.
  const auto& ball = meshes[1];
  for (std::size_t n = 0; n < ball.positions.size(); n += 3) {
    const double dx = ball.positions[n] - 1.0;
    const double dy = ball.positions[n + 1] - 2.0;
    const double dz = ball.positions[n + 2] - 3.0;
    const double length = std::hypot(ball.normals[n], ball.normals[n + 1], ball.normals[n + 2]);
    CHECK_THAT(length, WithinAbs(1.0, 1e-5));
    CHECK((dx * ball.normals[n] + dy * ball.normals[n + 1] + dz * ball.normals[n + 2]) / 7.0 > 0.99);
  }
}

TEST_CASE("a relative chord error coarsens big solids and leaves small ones alone") {
  const auto big = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 500.0, 100.0, "big");
  const auto bigAbsolute = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 500.0, 100.0, "big");
  const auto small = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 20.0, 10.0, "small");
  const auto smallAbsolute = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 20.0, 10.0, "small");
  const std::vector<const kernel::Solid*> relative{&big, &small};
  const auto coarse = kernel::tessellateAll(relative, {.linear = 0.08, .relative = 0.0005});
  const auto fine = kernel::tessellateAll(std::vector<const kernel::Solid*>{&bigAbsolute, &smallAbsolute}, {.linear = 0.08});
  // The big one: a chord of 0.0005 x its diagonal of about 1418 mm, 0.71 mm, about 3 times fewer
  // segments round its wall than at 0.08 mm; the small one: 0.0005 x 47 mm is under 0.08.
  CHECK(triangles(coarse[0]) * 2 < triangles(fine[0]));
  CHECK(triangles(coarse[0]) > 100);
  checkSame(coarse[1], fine[1]);
}

TEST_CASE("the angular deflection bounds the turn between facets") {
  const auto loose = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 2.0, 5.0, "pin");
  const auto tight = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 2.0, 5.0, "pin");
  const auto a = kernel::tessellateAll(std::vector<const kernel::Solid*>{&loose}, {.linear = 1.0, .angular = 0.5});
  const auto b = kernel::tessellateAll(std::vector<const kernel::Solid*>{&tight}, {.linear = 1.0, .angular = 0.1});
  CHECK(triangles(b[0]) > 3 * triangles(a[0]));
}

TEST_CASE("meshing together refuses a tolerance that is not positive or not finite") {
  const auto box = kernel::Solid::box(1.0, 1.0, 1.0);
  const std::vector<const kernel::Solid*> solids{&box};
  CHECK_THROWS_AS(kernel::tessellateAll(solids, {.linear = 0.0}), std::invalid_argument);
  CHECK_THROWS_AS(kernel::tessellateAll(solids, {.linear = 0.1, .relative = -1.0}), std::invalid_argument);
  CHECK_THROWS_AS(kernel::tessellateAll(solids, {.linear = 0.1, .angular = 0.0}), std::invalid_argument);
  const double infinity = std::numeric_limits<double>::infinity();
  CHECK_THROWS_AS(kernel::tessellateAll(solids, {.linear = infinity}), std::invalid_argument);
  CHECK_THROWS_AS(kernel::tessellateAll(solids, {.linear = 0.1, .relative = infinity}), std::invalid_argument);
  CHECK_THROWS_AS(kernel::tessellateAll(solids, {.linear = 0.1, .angular = infinity}), std::invalid_argument);
  CHECK(kernel::tessellateAll(std::vector<const kernel::Solid*>{}, {.linear = 0.1}).empty());
}
