// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

#include <chrono>
#include <numbers>

using namespace support;

namespace {

constexpr double halfTurn = std::numbers::pi;

Json shaping(std::uint32_t base, std::uint32_t control, double tolerance) {
  return {{"type", "byCurve"}, {"body", "1"}, {"baseCurve", curveRef(base)}, {"controlCurve", curveRef(control)}, {"tolerance", tolerance}};
}

// A quarter of a circle in the XZ plane, leaving the origin along Z and turning toward X.
std::uint32_t quarterArc(Document& document, double radius) {
  const double c = radius * std::cos(halfTurn / 4.0);
  const double s = radius * std::sin(halfTurn / 4.0);
  return document.add("arc", {{"type", "threePoints"}, {"startPoint", at(0.0, 0.0, 0.0)}, {"midPoint", at(radius - c, 0.0, s)}, {"endPoint", at(radius, 0.0, radius)}});
}

void checkKept(const kernel::ShapeStats& before, const kernel::ShapeStats& after) {
  CHECK(after.valid);
  CHECK(after.faces == before.faces);
  CHECK(after.edges == before.edges);
  CHECK(after.vertices == before.vertices);
}

}  // namespace

TEST_CASE("a body carried from a curve onto the same curve is unchanged") {
  Document document;
  document.add("cylinder", {{"diameter", 20.0}, {"height", 50.0}});
  const auto before = bodyOf(document, "1").stats();
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 50.0)}}});
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 50.0)}}});
  const auto shaped = document.add("globalShaping", shaping(2, 3, 1e-6));
  REQUIRE(errorOf(document, shaped).empty());
  CHECK(infoOf(document, shaped)["body"] == "1");
  const auto after = bodyOf(document, "1").stats();
  checkKept(before, after);
  CHECK_THAT(after.volume, WithinRel(before.volume, 1e-6));
  CHECK_THAT(after.area, WithinRel(before.area, 1e-6));
  CHECK(infoOf(document, shaped)["deviation"].get<double>() <= 1e-6);
  CHECK(hasFace(bodyOf(document, "1"), "cylinder:1:wall"));
}

TEST_CASE("a body carried onto a shorter line without keeping the base length is compressed along it") {
  Document document;
  document.add("cylinder", {{"diameter", 20.0}, {"height", 50.0}});
  const auto before = bodyOf(document, "1").stats();
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 50.0)}}});
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 40.0)}}});
  Json params = shaping(2, 3, 1e-6);
  params["keepBaseLength"] = false;
  const auto shaped = document.add("globalShaping", params);
  REQUIRE(errorOf(document, shaped).empty());
  const auto after = bodyOf(document, "1").stats();
  checkKept(before, after);
  // The map is the axial scale by 0.8, so the volume scales by 0.8 exactly; what
  // differs is the fit of the wall, within 1e-6 of a radius of 10.
  CHECK_THAT(after.volume, WithinRel(0.8 * before.volume, 1e-5));
  checkPoint(faceCentre(bodyOf(document, "1"), "cylinder:1:end"), {0.0, 0.0, 40.0}, 1e-6);

  SECTION("keeping the base length, the part of the control beyond the body is not used") {
    params["keepBaseLength"] = true;
    document.update(shaped, params);
    REQUIRE(errorOf(document, shaped).empty());
    CHECK_THAT(bodyOf(document, "1").stats().volume, WithinRel(before.volume, 1e-5));
    checkPoint(faceCentre(bodyOf(document, "1"), "cylinder:1:end"), {0.0, 0.0, 50.0}, 1e-6);
  }
}

TEST_CASE("a tube bent onto an arc keeps its volume and lands its end on the end of the arc") {
  Document document;
  const auto path = document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 60.0)}}});
  const auto tube = document.add("tube", {{"path", curveRef(path)}, {"outerDiameter", 20.0}, {"innerDiameter", 12.0}});
  REQUIRE(errorOf(document, tube).empty());
  const std::string body = infoOf(document, tube)["bodies"][0].get<std::string>();
  const auto before = bodyOf(document, body).stats();
  // A quarter circle as long as the tube.
  const double radius = 2.0 * 60.0 / halfTurn;
  const auto arc = quarterArc(document, radius);
  const auto tight = quarterArc(document, 8.0);
  Json params = {{"body", body}, {"baseCurve", curveRef(path)}, {"controlCurve", curveRef(arc)}, {"tolerance", 1e-5}};
  const auto shaped = document.add("globalShaping", params);
  REQUIRE(errorOf(document, shaped).empty());
  const auto after = bodyOf(document, body).stats();
  checkKept(before, after);
  // Pappus: each section is symmetric about the centre line, whose length is
  // kept, so the volume is kept; the fit of 1e-5 on walls of radii 6 and 10 moves
  // it by about 2e-6 of itself.
  CHECK_THAT(after.volume, WithinRel(halfTurn * (100.0 - 36.0) * 60.0, 1e-4));
  CHECK_THAT(after.volume, WithinRel(before.volume, 1e-4));
  checkPoint(faceCentre(bodyOf(document, body), "tube:" + std::to_string(tube) + ":end"), {radius, 0.0, radius}, 1e-4);

  SECTION("a twist turns the sections about the curve without changing the volume") {
    params["twistLaw"] = "linear";
    params["twist"] = 0.0;
    params["endTwist"] = 90.0;
    document.update(shaped, params);
    REQUIRE(errorOf(document, shaped).empty());
    CHECK(bodyOf(document, body).stats().valid);
    CHECK_THAT(bodyOf(document, body).stats().volume, WithinRel(before.volume, 1e-4));
  }

  SECTION("an arc tighter than the tube is wide is refused") {
    params["controlCurve"] = curveRef(tight);
    params["keepBaseLength"] = false;
    CHECK(contains(refusal([&] { document.update(shaped, params); }), "bends tighter than the body is wide"));
  }

  SECTION("kept as a new body, the tube stays straight") {
    params["keepInput"] = true;
    document.update(shaped, params);
    REQUIRE(errorOf(document, shaped).empty());
    const std::string made = infoOf(document, shaped)["bodies"][0].get<std::string>();
    CHECK_THAT(bodyOf(document, body).stats().volume, WithinRel(before.volume, 1e-12));
    CHECK_THAT(bodyOf(document, made).stats().volume, WithinRel(before.volume, 1e-4));
  }

  SECTION("as a sheet, the faces are kept without the volume") {
    params["bodyType"] = "sheet";
    document.update(shaped, params);
    REQUIRE(errorOf(document, shaped).empty());
    const auto sheet = bodyOf(document, body).stats();
    CHECK(bodyOf(document, body).sheet());
    CHECK(sheet.faces == before.faces);
    CHECK_THAT(sheet.area, WithinRel(after.area, 1e-9));
  }
}

TEST_CASE("a bellows of stacked rings is bent onto an arc") {
  Document document;
  const auto path = document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 60.0)}}});
  const auto tube = document.add("tube", {{"path", curveRef(path)}, {"outerDiameter", 20.0}, {"innerDiameter", 16.0}});
  const std::string body = infoOf(document, tube)["bodies"][0].get<std::string>();
  Json rings = emptySketch(datum("XZ"));
  for (std::uint32_t k = 0; k < 9; ++k) {
    rings["entities"].push_back(point(1 + k, 10.0, 6.0 + 6.0 * k));
    rings["entities"].push_back({{"id", 20 + k}, {"type", "circle"}, {"center", 1 + k}, {"radius", 2.0}});
  }
  const auto sketch = document.add("sketch", rings);
  const auto revolve = document.add("revolve", {{"sketch", sketch}, {"axis", datum("Z")}, {"boolean", "unite"}});
  REQUIRE(errorOf(document, revolve).empty());
  const auto before = bodyOf(document, body).stats();
  REQUIRE(before.valid);
  REQUIRE(before.faces > 20);
  const double radius = 2.0 * 60.0 / halfTurn;
  const auto arc = quarterArc(document, radius);
  const auto start = std::chrono::steady_clock::now();
  const auto shaped = document.add("globalShaping", {{"body", body}, {"baseCurve", curveRef(path)}, {"controlCurve", curveRef(arc)}});
  const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
  REQUIRE(errorOf(document, shaped).empty());
  const auto after = bodyOf(document, body).stats();
  checkKept(before, after);
  // Every section is symmetric about the axis, as for the tube; the default
  // tolerance of 0.01 on walls 8 to 12 from the axis bounds the change by 0.3 %.
  CHECK_THAT(after.volume, WithinRel(before.volume, 3e-3));
  CHECK(infoOf(document, shaped)["deviation"].get<double>() <= 0.01);
  WARN("bellows of " << before.faces << " faces and " << before.edges << " edges bent in " << seconds << " s");
}
