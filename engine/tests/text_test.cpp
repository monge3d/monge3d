// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

#include <map>
#include <set>

using namespace support;

namespace {

// Liberation Sans 2.1.5, in the units of the font: read from its outlines by a reader of our own.
constexpr double capHeight = 1409.0;
constexpr double areaH = 660158.0;
constexpr double areaI = 269119.0;
constexpr double perimeterH = 7604.0;
constexpr double perimeterI = 3200.0;
// The outside of an O less its counter, both made of parabola arcs only.
constexpr double areaO = 1654002.0 + 2.0 / 3.0 - 942182.5;
constexpr double perimeterO = 4565.980264422871 + 3455.5165566003393;
// From the left of the H to the right of the I that follows it.
constexpr double inkHI = 1479.0 + 380.0 - 168.0;

struct Box {
  Triple low{1e9, 1e9, 1e9};
  Triple high{-1e9, -1e9, -1e9};
};

// The box of the points of some curves of a text, in space. Poles bound their spline.
Box boxOf(const Json& info, const std::set<std::uint32_t>& curves = {}) {
  const Json& frame = info["frame"];
  const Triple origin = triple(frame["origin"]);
  const Triple x = triple(frame["x"]);
  const Triple y = triple(frame["y"]);
  std::map<std::uint32_t, Json> points;
  for (const Json& entity : info["entities"]) {
    if (entity["type"] == "point") {
      points[entity["id"].get<std::uint32_t>()] = entity;
    }
  }
  Box box;
  const auto take = [&](std::uint32_t id) {
    const double u = points.at(id)["x"].get<double>();
    const double v = points.at(id)["y"].get<double>();
    for (std::size_t k = 0; k < 3; ++k) {
      const double at = origin[k] + u * x[k] + v * y[k];
      box.low[k] = std::min(box.low[k], at);
      box.high[k] = std::max(box.high[k], at);
    }
  };
  for (const Json& entity : info["entities"]) {
    if (entity["type"] == "point" || (!curves.empty() && !curves.contains(entity["id"].get<std::uint32_t>()))) {
      continue;
    }
    if (entity["type"] == "line") {
      take(entity["p1"].get<std::uint32_t>());
      take(entity["p2"].get<std::uint32_t>());
    } else {
      for (const Json& id : entity["points"]) {
        take(id.get<std::uint32_t>());
      }
    }
  }
  return box;
}

std::set<std::uint32_t> curvesOf(const Json& info, std::uint32_t character) {
  std::set<std::uint32_t> all;
  for (const Json& contour : info["contours"]) {
    if (contour["character"] == character) {
      for (const Json& id : contour["curves"]) {
        all.insert(id.get<std::uint32_t>());
      }
    }
  }
  return all;
}

// Whether the curves of each contour go from end to end back to the first.
bool closedContours(const Json& info) {
  std::map<std::uint32_t, Json> entities;
  for (const Json& entity : info["entities"]) {
    entities[entity["id"].get<std::uint32_t>()] = entity;
  }
  const auto ends = [&](std::uint32_t id) -> std::array<std::uint32_t, 2> {
    const Json& curve = entities.at(id);
    if (curve["type"] == "line") {
      return {curve["p1"].get<std::uint32_t>(), curve["p2"].get<std::uint32_t>()};
    }
    return {curve["points"].front().get<std::uint32_t>(), curve["points"].back().get<std::uint32_t>()};
  };
  for (const Json& contour : info["contours"]) {
    const auto& curves = contour["curves"];
    for (std::size_t k = 0; k < curves.size(); ++k) {
      if (ends(curves[k].get<std::uint32_t>())[1] != ends(curves[(k + 1) % curves.size()].get<std::uint32_t>())[0]) {
        return false;
      }
    }
  }
  return true;
}

// The measures of all the bodies together.
kernel::ShapeStats allOf(const Document& document) {
  kernel::ShapeStats all;
  all.valid = true;
  for (const auto& body : document.bodies()) {
    const auto stats = body.solid.stats();
    all.volume += stats.volume;
    all.area += stats.area;
    all.faces += stats.faces;
    all.edges += stats.edges;
    all.valid = all.valid && stats.valid;
  }
  return all;
}

}  // namespace

TEST_CASE("a text on a plane gives the closed outlines of its characters at its height and length") {
  Document document;
  const auto id = document.add("text", {{"text", "HI"}, {"plane", datum("XY")}, {"height", 10.0}});
  REQUIRE(errorOf(document, id).empty());
  Json info = infoOf(document, id);
  const double scale = 10.0 / capHeight;
  CHECK(info["contours"].size() == 2);
  CHECK(closedContours(info));
  CHECK(info["font"] == "Liberation Sans");
  CHECK_THAT(info["length"].get<double>(), WithinRel(inkHI * scale, 1e-12));
  Box box = boxOf(info);
  checkPoint(box.low, {0.0, 0.0, 0.0}, 1e-9);
  checkPoint(box.high, {inkHI * scale, 10.0, 0.0}, 1e-9);

  SECTION("its outlines enclose the area of its glyphs") {
    document.add("extrude", {{"sketch", id}, {"end", 1.0}});
    REQUIRE(document.bodies().size() == 2);
    const auto stats = allOf(document);
    CHECK_THAT(stats.volume, WithinRel((areaH + areaI) * scale * scale, 1e-9));
    CHECK_THAT(stats.area, WithinRel(2.0 * (areaH + areaI) * scale * scale + (perimeterH + perimeterI) * scale, 1e-9));
    CHECK(stats.faces == 2 * 2 + 12 + 4);
    CHECK(stats.edges == 3 * (12 + 4));
    CHECK(stats.valid);
  }

  SECTION("a length stretches the glyphs along the baseline only, about the anchor") {
    document.update(id, {{"text", "HI"}, {"plane", datum("XY")}, {"height", 10.0}, {"length", "2*12"}, {"anchor", "center"}, {"point", at(5.0, 6.0, 0.0)}, {"angle", 90.0}});
    REQUIRE(errorOf(document, id).empty());
    info = infoOf(document, id);
    CHECK_THAT(info["length"].get<double>(), WithinRel(24.0, 1e-12));
    CHECK_THAT(info["widthScale"].get<double>(), WithinRel(24.0 / (inkHI * scale), 1e-12));
    box = boxOf(info);
    checkPoint(box.low, {0.0, -6.0, 0.0}, 1e-9);
    checkPoint(box.high, {10.0, 18.0, 0.0}, 1e-9);
    document.add("extrude", {{"sketch", id}, {"end", 1.0}});
    const auto stats = allOf(document);
    CHECK_THAT(stats.volume, WithinRel((areaH + areaI) * scale * 24.0 / inkHI, 1e-9));
    CHECK(stats.valid);
  }
}

TEST_CASE("a text follows a curve of its plane, at an offset, each character laid whole") {
  Document document = block();
  const Json top = faceRef("extrude:2:end");
  const auto guide = document.add("line", {{"points", {at(5.0, 5.0, height), at(35.0, 5.0, height)}}});
  const auto lifted = document.add("line", {{"points", {at(5.0, 5.0, height + 1.0), at(35.0, 5.0, height + 1.0)}}});
  Json params = {{"text", "HI"}, {"plane", top}, {"along", curveRef(guide)}, {"height", 4.0}, {"length", 12.0}, {"offset", 2.0}};
  const auto id = document.add("text", params);
  REQUIRE(errorOf(document, id).empty());
  Json info = infoOf(document, id);
  CHECK(closedContours(info));
  // Half way along the guide, above it as seen with the normal of the face towards the viewer.
  Box box = boxOf(info);
  checkPoint(box.low, {14.0, 7.0, height}, 1e-9);
  checkPoint(box.high, {26.0, 11.0, height}, 1e-9);
  CHECK_THAT(boxOf(info, curvesOf(info, 1)).low[0], WithinAbs(14.0, 1e-9));

  SECTION("reversed, it reads the other way and stands on the other side") {
    params["reversed"] = true;
    params["percent"] = 25.0;
    document.update(id, params);
    info = infoOf(document, id);
    box = boxOf(info);
    checkPoint(box.low, {12.5 - 6.0, -1.0, height}, 1e-9);
    checkPoint(box.high, {12.5 + 6.0, 3.0, height}, 1e-9);
    CHECK_THAT(boxOf(info, curvesOf(info, 1)).high[0], WithinAbs(18.5, 1e-9));
  }

  SECTION("engraved in the face it lies on") {
    document.add("extrude", {{"sketch", id}, {"direction", "reversed"}, {"end", 0.5}, {"boolean", "subtract"}});
    const double scale = 4.0 / capHeight;
    const double across = 12.0 / inkHI;
    const auto stats = document.solid()->stats();
    CHECK_THAT(stats.volume, WithinRel(blockVolume - (areaH + areaI) * scale * across * 0.5, 1e-9));
    CHECK(stats.faces == 6 + 2 + 12 + 4);
    CHECK(stats.edges == 12 + 3 * (12 + 4));
    CHECK(stats.valid);
  }

  SECTION("a curve out of the plane is refused") {
    params["along"] = curveRef(lifted);
    const std::string refused = refusal([&] { document.update(id, params); });
    CHECK(contains(refused.empty() ? errorOf(document, id) : refused, "does not lie in its plane"));
  }
}

TEST_CASE("a character of a text along a circle stands on its tangent") {
  Document document;
  const auto guide = document.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 20.0}});
  const auto id = document.add("text", {{"text", "I"}, {"plane", datum("XY")}, {"along", curveRef(guide)}, {"height", 4.0}, {"percent", 25.0}, {"offset", 2.0}});
  REQUIRE(errorOf(document, id).empty());
  const Box box = boxOf(infoOf(document, id));
  const double half = (380.0 - 189.0) * 4.0 / capHeight / 2.0;
  // A quarter of the way round, the circle runs towards -x: the character stands towards the centre.
  checkPoint(box.low, {-half, 14.0, 0.0}, 1e-9);
  checkPoint(box.high, {half, 18.0, 0.0}, 1e-9);
}

TEST_CASE("an extruded text with curved glyphs and a counter is a valid solid of the area of its glyph") {
  Document document;
  const auto id = document.add("text", {{"text", "O"}, {"plane", datum("XY")}, {"height", 10.0}});
  REQUIRE(errorOf(document, id).empty());
  const Json info = infoOf(document, id);
  REQUIRE(info["contours"].size() == 2);
  CHECK(closedContours(info));
  // Neither outline has a corner: each is cut in two curves.
  CHECK(info["contours"][0]["curves"].size() == 2);
  CHECK(info["contours"][1]["curves"].size() == 2);
  // The eleven arcs of the outside line up at every joint: two curves of five and six spans, a pole for each arc and its two ends.
  std::size_t poles = 0;
  for (const Json& entity : info["entities"]) {
    if (entity["type"] == "spline" && info["contours"][0]["curves"].get<std::set<std::uint32_t>>().contains(entity["id"].get<std::uint32_t>())) {
      CHECK(entity["degree"] == 2);
      poles += entity["points"].size();
    }
  }
  CHECK(poles == 5 + 2 + 6 + 2);
  document.add("extrude", {{"sketch", id}, {"end", 3.0}});
  const double scale = 10.0 / capHeight;
  const auto stats = document.solid()->stats();
  // The perimeter is a sum over chords, good to 1e-8 of itself; the volume is integrated over curved faces.
  CHECK_THAT(stats.volume, WithinRel(areaO * scale * scale * 3.0, 1e-8));
  CHECK_THAT(stats.area, WithinRel(2.0 * areaO * scale * scale + perimeterO * scale * 3.0, 1e-7));
  CHECK(stats.faces == 2 + 4);
  CHECK(stats.edges == 3 * 4);
  CHECK(stats.valid);
}

TEST_CASE("a text names a font the engine holds and characters that font draws") {
  Document document;
  const Json base = {{"plane", datum("XY")}, {"height", 5.0}};
  const auto with = [&](const Json& more) {
    Json params = base;
    params.update(more);
    return params;
  };
  // An accented letter is put together from its letter and its accent: the e, its counter and the accent.
  const auto accented = document.add("text", with({{"text", "\xC3\xA9"}}));
  CHECK(infoOf(document, accented)["contours"].size() == 3);
  const auto lettering = document.add("text", with({{"text", "A"}, {"font", "osifont"}}));
  CHECK(infoOf(document, lettering)["contours"].size() == 2);
  CHECK(contains(refusal([&] { document.add("text", with({{"text", "A"}, {"font", "Arial"}})); }), "the font Arial is not one a text can be written in"));
  CHECK(contains(refusal([&] { document.add("text", with({{"text", " "}})); }), "the text draws nothing"));
  CHECK(contains(refusal([&] { document.add("text", with({{"text", "\xE4\xB8\xAD"}})); }), "has no glyph for character 1"));
  CHECK(contains(refusal([&] { document.add("text", with({{"text", "A"}, {"height", 0.0}})); }), "strictly positive"));
}
