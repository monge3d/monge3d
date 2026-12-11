// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "modeling_support.hpp"

#include "face_finder.hpp"

#include <catch2/matchers/catch_matchers_string.hpp>

#include <functional>

using namespace support;

namespace {

using Ids = std::vector<std::uint32_t>;
using Test = std::function<bool(const kernel::FaceGeometry&, const std::array<double, 3>&)>;

bool near(double a, double b) { return std::abs(a - b) < 1e-6; }

// A plate 40 x 20 x 10 centred on the origin in x and y, three round bosses on it, the one at
// x = -10 drilled through with a hole of radius 1: bosses at x = -10 and x = 10 of radius 3 rising
// 5, and one at (0, -6) of radius 3 rising 8.
kernel::Solid plate() {
  const kernel::Solid base = kernel::Solid::box({-20.0, -10.0, 0.0}, 40.0, 20.0, 10.0, "base");
  const kernel::Solid left = kernel::Solid::cylinder({-10.0, 0.0, 10.0}, {0.0, 0.0, 1.0}, 3.0, 5.0, "left");
  const kernel::Solid right = kernel::Solid::cylinder({10.0, 0.0, 10.0}, {0.0, 0.0, 1.0}, 3.0, 5.0, "right");
  const kernel::Solid tall = kernel::Solid::cylinder({0.0, -6.0, 10.0}, {0.0, 0.0, 1.0}, 3.0, 8.0, "tall");
  const kernel::Solid hole = kernel::Solid::cylinder({-10.0, 0.0, -1.0}, {0.0, 0.0, 1.0}, 1.0, 20.0, "hole");
  return base.united(left).united(right).united(tall).subtracted(hole);
}

Ids where(const kernel::Solid& solid, const Test& test) {
  Ids ids;
  for (std::uint32_t id = 1; id <= solid.faceNames().size(); ++id) {
    if (test(solid.faceGeometry(id), solid.faceCentroid(id))) {
      ids.push_back(id);
    }
  }
  return ids;
}

std::uint32_t one(const kernel::Solid& solid, const Test& test) {
  const Ids ids = where(solid, test);
  REQUIRE(ids.size() == 1);
  return ids.front();
}

using Kind = kernel::FaceGeometry::Kind;

Test planeAt(double z, double side) {
  return [=](const kernel::FaceGeometry& g, const std::array<double, 3>& c) {
    return g.kind == Kind::Plane && near(c[2], z) && near(g.direction[2], 1.0) && (side == 0.0 || c[0] * side > 0.5);
  };
}

Test planeFacing(int axis, double sense) {
  return [=](const kernel::FaceGeometry& g, const std::array<double, 3>&) { return g.kind == Kind::Plane && near(g.direction[static_cast<std::size_t>(axis)], sense); };
}

Test cylinderAt(double x, double y, double radius) {
  return [=](const kernel::FaceGeometry& g, const std::array<double, 3>&) {
    return g.kind == Kind::Cylinder && near(g.radius, radius) && near(g.point[0], x) && near(g.point[1], y);
  };
}

Ids found(const kernel::Solid& solid, std::uint32_t seed, const char* relation, const model::FinderOptions& options = {}) {
  const std::array seeds{seed};
  return model::relatedFaces(solid, seeds, relation, options);
}

std::uint32_t named(const kernel::Solid& solid, const char* name) {
  const auto id = solid.faceByName(name);
  REQUIRE(id.has_value());
  return id.value_or(0);
}

Ids sorted(Ids ids) {
  std::sort(ids.begin(), ids.end());
  return ids;
}

}  // namespace

TEST_CASE("Face Finder finds the faces related to a face by each relation") {
  const kernel::Solid solid = plate();
  REQUIRE(solid.stats().valid);
  // The six sides of the plate, a side and a top for each boss, the hole.
  REQUIRE(solid.faceNames().size() == 13);
  CHECK_THAT(solid.volume(), WithinRel(40.0 * 20.0 * 10.0 + pi * 9.0 * (5.0 + 5.0 + 8.0) - pi * 15.0, 1e-9));

  const auto leftTop = one(solid, planeAt(15.0, -1.0));
  const auto rightTop = one(solid, planeAt(15.0, 1.0));
  const auto plateTop = one(solid, planeAt(10.0, 0.0));
  const auto tallTop = one(solid, planeAt(18.0, 0.0));
  const auto leftSide = one(solid, cylinderAt(-10.0, 0.0, 3.0));
  const auto rightSide = one(solid, cylinderAt(10.0, 0.0, 3.0));
  const auto tallSide = one(solid, cylinderAt(0.0, -6.0, 3.0));
  const auto bore = one(solid, cylinderAt(-10.0, 0.0, 1.0));
  const auto xmin = one(solid, planeFacing(0, -1.0));
  const auto xmax = one(solid, planeFacing(0, 1.0));

  // Planes: the same plane facing the same way; facing the same way elsewhere.
  CHECK(found(solid, leftTop, "coplanar") == Ids{rightTop});
  CHECK(found(solid, leftTop, "offset") == sorted({plateTop, tallTop}));
  CHECK(found(solid, plateTop, "coplanar").empty());
  CHECK(found(solid, leftTop, "coaxial").empty());
  CHECK(found(solid, leftTop, "tangent").empty());
  // The left top is a ring, the right one a disc: not images of each other.
  CHECK(found(solid, leftTop, "symmetric").empty());
  CHECK(found(solid, xmin, "symmetric") == Ids{xmax});

  // Round faces.
  CHECK(found(solid, leftSide, "coaxial") == Ids{bore});
  CHECK(found(solid, leftSide, "coplanarAxes") == sorted({rightSide, tallSide, bore}));
  CHECK(found(solid, leftSide, "equalRadius") == sorted({rightSide, tallSide}));
  CHECK(found(solid, leftSide, "exactMatch") == Ids{rightSide});
  CHECK(found(solid, leftSide, "looseMatch") == Ids{tallSide});
  CHECK(found(solid, leftSide, "symmetric") == Ids{rightSide});
  // The bore holds the material outside it, the boss inside: not offsets of each other.
  CHECK(found(solid, leftSide, "offset").empty());
  CHECK(found(solid, leftSide, "coplanar").empty());

  // Symmetric is about the planes of the reference: through x = -10 the left boss is its own image.
  model::FinderOptions shifted;
  shifted.origin = {-10.0, 0.0, 0.0};
  CHECK(found(solid, leftSide, "symmetric", shifted).empty());
  CHECK(found(solid, xmin, "symmetric", shifted).empty());

  // Several seeds: what each finds, without the seeds themselves.
  const std::array both{leftTop, rightTop};
  CHECK(model::relatedFaces(solid, both, "coplanar", {}).empty());
  CHECK(model::relatedFaces(solid, both, "offset", {}) == sorted({plateTop, tallTop}));
  CHECK_THROWS_WITH(found(solid, leftTop, "parallel"), Catch::Matchers::ContainsSubstring("unknown relation"));
}

TEST_CASE("Face Finder follows blends without a corner as tangent") {
  Document document = block();
  document.add("edgeBlend", {{"edges", {"edge(extrude:2:end|extrude:2:side:12)"}}, {"radius", 3.0}});
  const kernel::Solid& solid = *document.solid();
  REQUIRE(solid.faceNames().size() == 7);
  const auto top = named(solid, "extrude:2:end");
  const auto side = named(solid, "extrude:2:side:12");
  const Ids blends = where(solid, [](const kernel::FaceGeometry& g, const std::array<double, 3>&) { return g.kind == Kind::Cylinder; });
  REQUIRE(blends.size() == 1);
  CHECK(found(solid, top, "tangent") == sorted({blends.front(), side}));
  CHECK(found(solid, top, "equalRadius").empty());
}

TEST_CASE("select.related answers relation by relation in document ids, before a feature too") {
  Document document = block();
  document.add("sketch", circle(datum("XY"), 10.0, 12.0, 4.0));
  document.add("extrude", {{"sketch", 3}, {"end", height + 5.0}, {"boolean", "unite"}});
  document.add("sketch", circle(datum("XY"), 30.0, 12.0, 4.0));
  document.add("extrude", {{"sketch", 5}, {"end", height + 5.0}, {"boolean", "unite"}});
  const kernel::Solid& solid = *document.solid();
  const auto first = named(solid, "extrude:4:end");
  const auto second = named(solid, "extrude:6:end");
  const Json answer = model::selectRelated(document.bodies(), {{"doc", 1}, {"faces", {first}}, {"relations", {"coplanar", "offset", "equalRadius"}}});
  REQUIRE(answer["groups"].size() == 3);
  CHECK(answer["groups"][0]["relation"] == "coplanar");
  CHECK(answer["groups"][0]["ids"] == Json::array({second}));
  CHECK(answer["groups"][1]["ids"] == Json::array({named(solid, "extrude:2:end")}));
  CHECK(answer["groups"][2]["ids"].empty());
  // Before the second boss its top is not there: nothing is coplanar.
  const auto before = document.bodiesBefore(6);
  const auto early = named(before.front().solid, "extrude:4:end");
  const Json rolled = model::selectRelated(before, {{"faces", {early}}, {"before", 6}, {"relations", {"coplanar"}}});
  CHECK(rolled["groups"][0]["ids"].empty());
  CHECK_THROWS(model::selectRelated(document.bodies(), {{"faces", {999}}}));
}

TEST_CASE("a Move Face with coplanar faces found finds them again when the part changes") {
  Document document = block();
  document.add("sketch", circle(datum("XY"), 10.0, 12.0, 4.0));
  document.add("extrude", {{"sketch", 3}, {"end", height + 5.0}, {"boolean", "unite"}});
  document.add("sketch", circle(datum("XY"), 30.0, 12.0, 4.0));
  document.add("extrude", {{"sketch", 5}, {"end", height + 5.0}, {"boolean", "unite"}});
  const Json rule = {{"type", "rule"}, {"rule", "relatedFaces"}, {"seeds", {"extrude:4:end"}}, {"relations", {"coplanar"}}};
  document.add("moveFace", {{"faces", {"extrude:4:end", rule}}, {"motion", {{"type", "deltaXyz"}, {"translation", {0.0, 0.0, 2.0}}}}});
  const double boss = pi * 16.0;
  CHECK(errorOf(document, 7).empty());
  CHECK_THAT(volume(document), WithinRel(blockVolume + 2.0 * boss * 7.0, 1e-9));
  const auto resolved = [&] { return infoOf(document, 7)["rules"][0]["count"].get<std::size_t>(); };
  CHECK(resolved() == 1);
  CHECK(infoOf(document, 7)["rules"][0]["rule"] == "relatedFaces");
  checkSound(document);
  // The second boss lower: no longer coplanar, it stays where it is.
  document.update(6, {{"sketch", 5}, {"end", height + 4.0}, {"boolean", "unite"}});
  CHECK(errorOf(document, 7).empty());
  CHECK(resolved() == 0);
  CHECK_THAT(volume(document), WithinRel(blockVolume + boss * 7.0 + boss * 4.0, 1e-9));
  // Back level, and wider: found again.
  document.update(5, circle(datum("XY"), 30.0, 12.0, 5.0));
  document.update(6, {{"sketch", 5}, {"end", height + 5.0}, {"boolean", "unite"}});
  CHECK(resolved() == 1);
  CHECK_THAT(volume(document), WithinRel(blockVolume + boss * 7.0 + pi * 25.0 * 7.0, 1e-9));
  const kernel::Solid& solid = *document.solid();
  CHECK(solid.faceNames().size() == 10);
  checkSound(document);
  // A seed lost upstream is a refusal of the rule.
  Document lost = block();
  CHECK_THROWS_WITH(lost.add("moveFace", {{"faces", {"extrude:2:end", {{"type", "rule"}, {"rule", "relatedFaces"}, {"seeds", {"nothing"}}, {"relations", {"coplanar"}}}}},
                                          {"motion", {{"type", "deltaXyz"}, {"translation", {0.0, 0.0, 1.0}}}}}),
                    Catch::Matchers::ContainsSubstring("the rule relatedFaces of faces selects nothing"));
}
