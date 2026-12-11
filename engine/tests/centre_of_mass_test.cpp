// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "assembly_support.hpp"
#include "modeling_support.hpp"

#include <catch2/matchers/catch_matchers_string.hpp>

using namespace support;
using model::Feature;

namespace {

// Densities of the library, in kg/mm³, pinned by the materials tests: EN 755-2 for 6061-T6, EN 10025-2 for S235JR.
constexpr double aluminium = 2700e-9;
constexpr double steel = 7850e-9;

// The block "2", 40 x 25 x 20 at the origin, and "4", 10 x 10 x 10 from x = 100.
Document twoBlocks() {
  Document document = block();
  document.add("sketch", rectangle(datum("XY"), 100.0, 0.0, 110.0, 10.0));
  document.add("extrude", {{"sketch", 3}, {"end", 10.0}, {"boolean", "none"}});
  return document;
}

std::array<double, 3> pointOf(const Document& document, std::uint32_t id) {
  for (const Feature& feature : document.features()) {
    if (feature.id == id) {
      INFO(feature.error);
      REQUIRE(feature.info.contains("point"));
      return feature.info["point"].get<std::array<double, 3>>();
    }
  }
  FAIL("no feature " << id);
  return {};
}

}  // namespace

TEST_CASE("the centre of mass of two bodies of different materials, and its associative point") {
  Document document = twoBlocks();
  document.assignMaterial({"2"}, false, "Aluminium 6061-T6");
  document.assignMaterial({"4"}, false, "Steel S235JR");
  const double big = width * depth * height;
  const double mBig = big * aluminium;
  const double mSmall = 1000.0 * steel;
  const double mass = mBig + mSmall;
  const std::array<double, 3> expected{(mBig * 20.0 + mSmall * 105.0) / mass, (mBig * 12.5 + mSmall * 5.0) / mass, (mBig * 10.0 + mSmall * 5.0) / mass};

  const Json measured = document.measure("bodies", {{"bodies", {"2", "4"}}});
  CHECK(measured["bodies"] == 2);
  CHECK(document.measure("body", {{"bodies", {"2", "4"}}}) == measured);
  CHECK(measured["centerOfMass"] == measured["centroid"]);
  CHECK(measured["each"].size() == 2);
  CHECK_THAT(measured["mass"].get<double>(), WithinRel(mass, 1e-9));
  CHECK_THAT(measured["volume"].get<double>(), WithinRel(big + 1000.0, 1e-9));
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK_THAT(measured["centroid"][k].get<double>(), WithinAbs(expected[k], 1e-6));
  }
  // About the axis through the centre along Z: each block's own moment and its mass carried there.
  const auto dz = [&](double x, double y) { return (x - expected[0]) * (x - expected[0]) + (y - expected[1]) * (y - expected[1]); };
  const double izz = mBig / 12.0 * (40.0 * 40.0 + 25.0 * 25.0) + mBig * dz(20.0, 12.5) + mSmall / 12.0 * 200.0 + mSmall * dz(105.0, 5.0);
  CHECK_THAT(measured["inertia"][2][2].get<double>(), WithinRel(izz, 1e-9));
  const Json& moments = measured["principalMoments"];
  const Json& inertia = measured["inertia"];
  CHECK_THAT(moments[0].get<double>() + moments[1].get<double>() + moments[2].get<double>(),
             WithinRel(inertia[0][0].get<double>() + inertia[1][1].get<double>() + inertia[2][2].get<double>(), 1e-9));
  // One body: the same as Measure Body gives for it.
  const Json one = document.measure("bodies", {{"bodies", {"4"}}});
  CHECK_THAT(one["mass"].get<double>(), WithinRel(document.measure("body", {{"body", "4"}})["mass"].get<double>(), 1e-12));
  CHECK_THROWS_WITH(document.measure("bodies", {{"bodies", {"9"}}}), Catch::Matchers::ContainsSubstring("no body 9"));

  const std::uint32_t point = document.add("point", {{"type", "centroid"}, {"targets", {"2", "4"}}});
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK_THAT(pointOf(document, point)[k], WithinAbs(expected[k], 1e-6));
  }
  CHECK_THAT(document.features().back().params["densities"]["4"].get<double>(), WithinRel(steel, 1e-12));

  // Another material: the point moves to the new balance, in the same step as the assignment.
  const std::size_t steps = document.steps();
  document.assignMaterial({"4"}, false, "Aluminium 6061-T6");
  CHECK(document.steps() == steps + 1);
  const double x = (big * 20.0 + 1000.0 * 105.0) / (big + 1000.0);
  CHECK_THAT(pointOf(document, point)[0], WithinAbs(x, 1e-6));
  document.undo();
  CHECK_THAT(pointOf(document, point)[0], WithinAbs(expected[0], 1e-6));

  // Taller: the point follows the geometry.
  document.update(2, {{"sketch", 1}, {"end", 40.0}});
  const double tall = 2.0 * big * aluminium;
  CHECK_THAT(pointOf(document, point)[2], WithinAbs((tall * 20.0 + mSmall * 5.0) / (tall + mSmall), 1e-6));

  // Saved and opened: the same point.
  const Document opened = Document::load(document.save());
  CHECK_THAT(pointOf(opened, point)[2], WithinAbs((tall * 20.0 + mSmall * 5.0) / (tall + mSmall), 1e-6));

  // Its body suppressed: the point gives no place.
  document.setSuppressed(4, true);
  for (const Feature& feature : document.features()) {
    if (feature.id == point) {
      CHECK((feature.suppressed || !feature.error.empty() || !feature.info.contains("point")));
    }
  }
}

TEST_CASE("the centre of mass of components, placed, with the materials of their parts", "[assembly]") {
  protocol::Session session("test");
  using assembled::call;
  const auto big = assembled::blockPart(session, "big", 100.0, 100.0, 100.0);
  const auto small = assembled::blockPart(session, "small", 10.0, 10.0, 10.0);
  REQUIRE(call(session, "material.assign", {{"doc", big}, {"part", true}, {"material", "Aluminium 6061-T6"}}).value("error", "").empty());
  REQUIRE(call(session, "material.assign", {{"doc", small}, {"part", true}, {"material", "Steel S235JR"}}).value("error", "").empty());
  const auto top = assembled::newPart(session, "top");
  const auto a = assembled::addComponent(session, top, big);
  const auto b = assembled::addComponent(session, top, small, assembled::at(200.0, 0.0, 0.0));
  const double mBig = 1.0e6 * aluminium;
  const double mSmall = 1000.0 * steel;

  const Json both = call(session, "measure.bodies", {{"doc", top}, {"occurrences", {assembled::ids({a}), assembled::ids({b})}}});
  INFO(both.dump());
  CHECK(both["bodies"] == 2);
  CHECK(call(session, "measure.body", {{"doc", top}, {"occurrences", {assembled::ids({a}), assembled::ids({b})}}}) == both);
  CHECK_THAT(both["mass"].get<double>(), WithinRel(mBig + mSmall, 1e-9));
  CHECK_THAT(both["centroid"][0].get<double>(), WithinAbs((mBig * 50.0 + mSmall * 205.0) / (mBig + mSmall), 1e-6));
  CHECK_THAT(both["centroid"][1].get<double>(), WithinAbs((mBig * 50.0 + mSmall * 5.0) / (mBig + mSmall), 1e-6));

  // One component, by its body: where it is placed.
  const Json one = call(session, "measure.bodies", {{"doc", top}, {"occurrences", {{{"occurrence", assembled::ids({b})}, {"body", "1"}}}}});
  CHECK_THAT(one["mass"].get<double>(), WithinRel(mSmall, 1e-9));
  CHECK_THAT(one["centroid"][0].get<double>(), WithinAbs(205.0, 1e-6));
  CHECK_THAT(one["centroid"][2].get<double>(), WithinAbs(5.0, 1e-6));

  // A plain point of the assembly at that centre.
  const Json added = call(session, "feature.add", {{"doc", top}, {"type", "point"}, {"params", {{"at", one["centroid"]}}}});
  INFO(added.dump());
  CHECK(added.contains("id"));
}

TEST_CASE("an associative measure and centroid point on component bodies follow a change of the part and a move", "[assembly]") {
  protocol::Session session("test");
  using assembled::call;
  const auto small = assembled::blockPart(session, "small", 10.0, 10.0, 10.0);
  REQUIRE(call(session, "material.assign", {{"doc", small}, {"part", true}, {"material", "Steel S235JR"}}).value("error", "").empty());
  const auto top = assembled::newPart(session, "top");
  const auto b = assembled::addComponent(session, top, small, assembled::at(200.0, 0.0, 0.0));
  const Json occurrences = Json::array({Json{{"occurrence", assembled::ids({b})}, {"body", "1"}}});
  const auto expression = [&](const std::string& name) {
    const Json state = call(session, "doc.state", {{"doc", top}});
    for (const Json& entry : state["expressions"]) {
      if (entry["name"] == name) {
        return entry;
      }
    }
    FAIL("no expression " << name);
    return Json();
  };
  const auto measured = [&](const char* key, bool associative) {
    const Json terms = Json::array({Json{{"what", "body"}, {"params", {{"occurrences", occurrences}}}, {"key", key}}});
    const Json made = call(session, "expression.measure", {{"doc", top}, {"unit", "none"}, {"associative", associative}, {"measure", {{"terms", terms}}}});
    INFO(made.dump());
    REQUIRE(made.contains("name"));
    return made["name"].get<std::string>();
  };
  const std::string volume = measured("/volume", true);
  const std::string mass = measured("/mass", true);
  const std::string kept = measured("/volume", false);
  CHECK_THAT(expression(volume)["value"].get<double>(), WithinRel(1000.0, 1e-9));
  CHECK_THAT(expression(mass)["value"].get<double>(), WithinRel(1000.0 * steel, 1e-9));
  const Json added = call(session, "feature.add", {{"doc", top}, {"type", "point"}, {"params", {{"type", "centroid"}, {"occurrences", occurrences}, {"at", {0.0, 0.0, 0.0}}}}});
  INFO(added.dump());
  REQUIRE(added.contains("id"));
  const auto point = [&] {
    const Json state = call(session, "doc.state", {{"doc", top}});
    for (const Json& feature : state["features"]) {
      if (feature["id"] == added["id"]) {
        INFO(feature.dump());
        REQUIRE(feature["info"].contains("point"));
        return feature["info"]["point"].get<std::array<double, 3>>();
      }
    }
    FAIL("no point");
    return std::array<double, 3>{};
  };
  // Measured as it is added, whatever `at` was given.
  CHECK_THAT(point()[0], WithinAbs(205.0, 1e-6));

  // The part made twice as tall: the volume, the mass and the point follow; the value not associative stays.
  REQUIRE(call(session, "feature.update", {{"doc", small}, {"id", 1}, {"params", {{"dx", 10.0}, {"dy", 10.0}, {"dz", 20.0}}}}).value("error", "").empty());
  CHECK_THAT(expression(volume)["value"].get<double>(), WithinRel(2000.0, 1e-9));
  CHECK_THAT(expression(mass)["value"].get<double>(), WithinRel(2000.0 * steel, 1e-9));
  CHECK_THAT(expression(kept)["value"].get<double>(), WithinRel(1000.0, 1e-9));
  CHECK_THAT(point()[2], WithinAbs(10.0, 1e-6));

  // The component moved: the point goes with it, the volume stays.
  REQUIRE(call(session, "component.setTransform", {{"doc", top}, {"component", b}, {"transform", assembled::at(300.0, 0.0, 0.0)}}).value("error", "").empty());
  CHECK_THAT(point()[0], WithinAbs(305.0, 1e-6));
  CHECK_THAT(point()[1], WithinAbs(5.0, 1e-6));
  CHECK_THAT(expression(volume)["value"].get<double>(), WithinRel(2000.0, 1e-9));
  call(session, "doc.undo", {{"doc", top}});
  CHECK_THAT(point()[0], WithinAbs(205.0, 1e-6));

  // The component removed: the measure keeps its last value and says why.
  REQUIRE(call(session, "component.remove", {{"doc", top}, {"component", b}}).value("error", "").empty());
  const Json orphan = expression(volume);
  INFO(orphan.dump());
  CHECK_THAT(orphan["value"].get<double>(), WithinRel(2000.0, 1e-9));
  CHECK(orphan.contains("measureError"));
}
