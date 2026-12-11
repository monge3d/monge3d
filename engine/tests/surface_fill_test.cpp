// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

using namespace support;

namespace {

double area(const Document& document, const std::string& body) { return bodyOf(document, body).stats().area; }

std::string kindOf(const Document& document, const std::string& body) {
  const Json state = document.state();
  for (const auto& entry : state["bodies"]) {
    if (entry["name"] == body) {
      return entry["kind"].get<std::string>();
    }
  }
  return "no such body";
}

void checkHistory(Document& document) {
  const Json with = document.state()["features"];
  const Json bodies = document.state()["bodies"];
  document.undo();
  CHECK(document.state()["features"].size() == with.size() - 1);
  document.redo();
  CHECK(document.state()["features"] == with);
  CHECK(document.state()["bodies"] == bodies);
  checkSound(document);
}

// The name of the edge of a body whose middle is at a point, or whose length is given.
std::string edgeWhere(const Document& document, const std::string& body, const std::function<bool(const kernel::Solid&, std::uint32_t)>& test) {
  const kernel::Solid& solid = bodyOf(document, body);
  const auto names = solid.edgeNames();
  for (std::uint32_t id = 1; id <= names.size(); ++id) {
    if (test(solid, id)) {
      return names[id - 1];
    }
  }
  FAIL("no edge of body " + body + " is the one looked for");
  return "";
}

std::string edgeAt(const Document& document, const std::string& body, const Triple& middle) {
  return edgeWhere(document, body, [&](const kernel::Solid& solid, std::uint32_t id) {
    const auto at = solid.edgePointAt(id, solid.edgeGeometry(id).length / 2.0).point;
    return std::hypot(at[0] - middle[0], at[1] - middle[1], at[2] - middle[2]) < 1e-6;
  });
}

std::string edgeOfLength(const Document& document, const std::string& body, double length) {
  return edgeWhere(document, body, [&](const kernel::Solid& solid, std::uint32_t id) { return std::abs(solid.edgeGeometry(id).length - length) < 1e-6; });
}

Json onBody(const std::string& edge, const std::string& body) { return {{"type", "edge"}, {"name", edge}, {"body", body}}; }

// How far from vertical, in degrees, the normal of a body is at the point of it nearest to a point.
double tilt(const Document& document, const std::string& body, const Triple& near) {
  const auto nearest = bodyOf(document, body).nearestFace(near);
  return std::acos(std::min(1.0, std::abs(nearest.normal[2]))) * 180.0 / pi;
}

// A plate 30 by 20 on XY with a hole of radius 4 about (10, 10): body "3".
Document holedPlate() {
  Document document;
  document.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 20.0, 0.0)}});
  document.add("circle", {{"center", at(10.0, 10.0, 0.0)}, {"radius", 4.0}});
  document.add("boundedPlane", {{"section", {curveRef(1), curveRef(2)}}});
  return document;
}

}  // namespace

TEST_CASE("a fill surface covers a closed loop of edges, through points, tangent to the faces around at G1") {
  Document document = holedPlate();
  const std::string rim = edgeOfLength(document, "3", 8.0 * pi);
  const auto fill = document.add("fillSurface", {{"boundary", {onBody(rim, "3")}}});
  REQUIRE(document.bodies().size() == 2);
  CHECK(kindOf(document, "4") == "sheet");
  CHECK(bodyOf(document, "4").stats().valid);
  CHECK(bodyOf(document, "4").stats().faces == 1);
  CHECK_THAT(area(document, "4"), WithinRel(16.0 * pi, 1e-4));
  CHECK(hasFace(bodyOf(document, "4"), "fillSurface:4:face"));
  CHECK(dependsOn(document, fill) == std::vector<std::uint32_t>{3});
  checkHistory(document);

  // Pulled up through a point in the middle: at G0 it leaves the plate at a slope, at G1 flat.
  const Json boundary = {onBody(rim, "3")};
  document.update(fill, {{"boundary", boundary}, {"points", {at(10.0, 10.0, 2.0)}}});
  CHECK(bodyOf(document, "4").stats().valid);
  const auto top = bodyOf(document, "4").nearestFace({10.0, 10.0, 2.0});
  CHECK(std::hypot(top.point[0] - 10.0, top.point[1] - 10.0, top.point[2] - 2.0) < 1e-3);
  CHECK(tilt(document, "4", {14.0, 10.0, 0.0}) > 10.0);
  document.update(fill, {{"boundary", boundary}, {"points", {at(10.0, 10.0, 2.0)}}, {"continuity", "G1"}});
  CHECK(bodyOf(document, "4").stats().valid);
  for (int k = 0; k < 8; ++k) {
    const double angle = k * pi / 4.0 + 0.1;
    CAPTURE(k);
    CHECK(tilt(document, "4", {10.0 + 4.0 * std::cos(angle), 10.0 + 4.0 * std::sin(angle), 0.0}) < 1.0);
  }
  const auto peak = bodyOf(document, "4").nearestFace({10.0, 10.0, 2.0});
  CHECK(std::hypot(peak.point[0] - 10.0, peak.point[1] - 10.0, peak.point[2] - 2.0) < 1e-3);
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(fill, {{"boundary", boundary}, {"continuity", "G4"}}); }), "G0, G1 or G2"));

  // The open top of a block, edges of a body each, filled flat; a solid edge refuses tangency.
  Document box = block();
  box.add("unsew", {{"type", "face"}, {"faces", {"extrude:2:end"}}});
  std::vector<Json> rimEdges;
  for (const Triple& middle : {Triple{width / 2.0, 0.0, height}, Triple{width, depth / 2.0, height}, Triple{width / 2.0, depth, height}, Triple{0.0, depth / 2.0, height}}) {
    rimEdges.push_back(onBody(edgeAt(box, "2", middle), "2"));
  }
  const auto lid = box.add("fillSurface", {{"boundary", rimEdges}});
  CHECK_THAT(area(box, "4"), WithinRel(width * depth, 1e-6));
  CHECK(bodyOf(box, "4").stats().valid);
  box.add("sew", {{"target", "2"}, {"tools", {"4"}}, {"tolerance", 1e-4}});
  CHECK(kindOf(box, "2") == "solid");
  CHECK_THAT(volume(box, "2"), WithinRel(blockVolume, 1e-6));
  checkSound(box);
  CHECK(contains(refusal([&] { box.update(lid, {{"boundary", Json::array({rimEdges[0], rimEdges[1]})}}); }), "not one closed loop"));

  Document solid = block();
  CHECK(contains(refusal([&] { solid.add("fillSurface", {{"boundary", {edgeRef(frontTopEdge)}}, {"continuity", "G1"}}); }), "joins two faces"));
}

TEST_CASE("sheets read from a file are split by a plane, their planar hole filled exactly, and sewn into a solid that keeps them") {
  constexpr double r = 5.0;
  constexpr double h = 20.0;
  // The three faces of a cylinder, each a sheet of its own in the file.
  Document source;
  source.add("frozenBody", {{"content", kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, r, h, "c").toStep()}});
  const std::string whole = source.bodies().front().name;
  for (const std::string& face : bodyOf(source, whole).faceNames()) {
    source.add("extractBody", {{"body", whole}, {"type", "face"}, {"faces", {face}}});
  }
  std::vector<const kernel::Solid*> sheets;
  for (const auto& body : source.bodies()) {
    if (body.solid.sheet()) {
      sheets.push_back(&body.solid);
    }
  }
  REQUIRE(sheets.size() == 3);
  Document document;
  document.add("frozenBody", {{"content", kernel::exportStep(sheets)}, {"sheets", true}});
  REQUIRE(document.bodies().size() == 3);
  std::string side;
  std::string bottom;
  std::string top;
  for (const auto& body : document.bodies()) {
    REQUIRE(body.solid.sheet());
    if (std::abs(body.solid.stats().area - 2.0 * pi * r * h) < 1e-6) {
      side = body.name;
    } else if (body.solid.box()[1][2] < 1e-6) {
      bottom = body.name;
    } else {
      top = body.name;
    }
  }
  REQUIRE_FALSE(side.empty());
  REQUIRE_FALSE(bottom.empty());
  REQUIRE_FALSE(top.empty());

  // Split by a plane through its axis, along its seam: two halves of the side, each a sheet.
  const auto split = document.add("splitBody", {{"body", side}, {"plane", datum("XZ")}});
  CHECK(errorOf(document, split).empty());
  REQUIRE(document.bodies().size() == 4);
  const std::string other = infoOf(document, split)["bodies"][0].get<std::string>();
  for (const std::string& half : {side, other}) {
    CAPTURE(half);
    CHECK(kindOf(document, half) == "sheet");
    CHECK_THAT(area(document, half), WithinRel(pi * r * h, 1e-9));
    CHECK(bodyOf(document, half).stats().faces == 1);
    CHECK(bodyOf(document, half).stats().edges == 4);
    CHECK(bodyOf(document, half).stats().valid);
  }

  // The bottom taken away, and filled again from the arcs of both halves: the disc, exactly.
  document.add("deleteBody", {{"bodies", {bottom}}});
  const auto arcAtFoot = [&](const std::string& body) {
    return onBody(edgeWhere(document, body, [](const kernel::Solid& solid, std::uint32_t id) {
      const auto geometry = solid.edgeGeometry(id);
      return geometry.kind == kernel::EdgeGeometry::Kind::Circle && std::abs(geometry.point[2]) < 1e-9;
    }), body);
  };
  const auto fill = document.add("fillSurface", {{"boundary", {arcAtFoot(side), arcAtFoot(other)}}});
  CHECK(errorOf(document, fill).empty());
  const std::string disc = std::to_string(fill);
  CHECK(kindOf(document, disc) == "sheet");
  CHECK_THAT(area(document, disc), WithinRel(pi * r * r, 1e-9));
  CHECK(bodyOf(document, disc).stats().faces == 1);
  CHECK(bodyOf(document, disc).stats().edges == 2);
  CHECK(bodyOf(document, disc).stats().valid);
  CHECK(tilt(document, disc, {1.0, 1.0, 0.0}) < 1e-9);
  checkPoint(bodyOf(document, disc).nearestFace({1.0, 1.0, 3.0}).point, {1.0, 1.0, 0.0}, 1e-9);

  // Sewn as copies: a solid of its own, the four sheets kept as they were.
  const auto sewn = document.add("sew", {{"target", side}, {"tools", {other, disc, top}}, {"tolerance", 1e-4}, {"keepTarget", true}, {"keepTool", true}, {"optimizeFaces", true}});
  CHECK(errorOf(document, sewn).empty());
  REQUIRE(document.bodies().size() == 5);
  const std::string solid = document.bodies().back().name;
  CHECK(kindOf(document, solid) == "solid");
  CHECK_THAT(volume(document, solid), WithinRel(pi * r * r * h, 1e-9));
  CHECK_THAT(area(document, solid), WithinRel(2.0 * pi * r * (r + h), 1e-9));
  CHECK(bodyOf(document, solid).stats().faces == 3);
  CHECK(bodyOf(document, solid).stats().valid);
  CHECK_THAT(area(document, disc), WithinRel(pi * r * r, 1e-9));
  CHECK_THAT(area(document, side), WithinRel(pi * r * h, 1e-9));
  checkSound(document);
}

TEST_CASE("the four quarters of a torus sheet, sewn with their faces merged, close into a solid of one face") {
  constexpr double big = 10.0;
  constexpr double small = 3.0;
  const kernel::Profile ring{kernel::Frame{}, {{1, kernel::ProfileCurve::Kind::Circle, {}, {}, {big, 0.0}, small}}};
  const auto torus = kernel::Solid::revolve(ring, {{0.0, 0.0, 0.0}, {0.0, 1.0, 0.0}}, 0.0, 360.0, "t");
  Document document;
  document.add("frozenBody", {{"content", torus.toStep()}});
  const std::string whole = document.bodies().front().name;
  document.add("extractBody", {{"body", whole}, {"type", "face"}, {"faces", {bodyOf(document, whole).faceNames().front()}}});
  document.add("deleteBody", {{"bodies", {whole}}});
  REQUIRE(document.bodies().size() == 1);
  std::vector<std::string> quarters{document.bodies().front().name};
  const auto split = [&](const std::string& body, const char* plane) {
    const auto feature = document.add("splitBody", {{"body", body}, {"plane", datum(plane)}});
    REQUIRE(errorOf(document, feature).empty());
    quarters.push_back(infoOf(document, feature)["bodies"][0].get<std::string>());
  };
  split(quarters[0], "XY");
  split(quarters[0], "YZ");
  split(quarters[1], "YZ");
  REQUIRE(quarters.size() == 4);
  for (const std::string& quarter : quarters) {
    CAPTURE(quarter);
    CHECK(kindOf(document, quarter) == "sheet");
    CHECK_THAT(area(document, quarter), WithinRel(pi * pi * big * small, 1e-9));
    CHECK(bodyOf(document, quarter).stats().faces == 1);
    CHECK(bodyOf(document, quarter).stats().valid);
  }
  const auto sewn = document.add("sew", {{"target", quarters[0]}, {"tools", {quarters[1], quarters[2], quarters[3]}}, {"tolerance", 1e-4}, {"optimizeFaces", true}});
  CHECK(errorOf(document, sewn).empty());
  REQUIRE(document.bodies().size() == 1);
  const std::string solid = document.bodies().front().name;
  CHECK(kindOf(document, solid) == "solid");
  CHECK_THAT(volume(document, solid), WithinRel(2.0 * pi * pi * big * small * small, 1e-9));
  CHECK_THAT(area(document, solid), WithinRel(4.0 * pi * pi * big * small, 1e-9));
  CHECK(bodyOf(document, solid).stats().faces == 1);
  // One face on the whole periodic surface: no seam is left as an edge.
  CHECK(bodyOf(document, solid).stats().edges == 0);
  CHECK(bodyOf(document, solid).stats().valid);
  checkSound(document);
}

TEST_CASE("a bridge surface joins two edges, straight at G0 and tangent to both sheets at G1") {
  Document document;
  document.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 20.0, 0.0)}});
  document.add("boundedPlane", {{"section", curveRef(1)}});
  document.add("line", {{"points", {at(40.0, 0.0, 5.0), at(40.0, 20.0, 5.0)}}});
  document.add("line", {{"points", {at(70.0, 0.0, 5.0), at(70.0, 20.0, 5.0)}}});
  document.add("ruled", {{"sections", {curveRef(3), curveRef(4)}}, {"bodyType", "sheet"}});
  const Json first = onBody(edgeAt(document, "2", {30.0, 10.0, 0.0}), "2");
  const Json second = onBody(edgeAt(document, "5", {40.0, 10.0, 5.0}), "5");
  const auto bridge = document.add("bridgeSurface", {{"edge1", first}, {"edge2", second}, {"continuity1", "G0"}, {"continuity2", "G0"}});
  REQUIRE(document.bodies().size() == 3);
  CHECK(kindOf(document, "6") == "sheet");
  CHECK(bodyOf(document, "6").stats().valid);
  CHECK(hasFace(bodyOf(document, "6"), "bridgeSurface:6:face"));
  CHECK_THAT(area(document, "6"), WithinRel(20.0 * std::sqrt(125.0), 1e-6));
  checkHistory(document);

  // Run the other way, every ruling crosses the middle: two triangles meeting there.
  document.update(bridge, {{"edge1", first}, {"edge2", second}, {"continuity1", "G0"}, {"continuity2", "G0"}, {"reverse", true}});
  CHECK_THAT(area(document, "6"), WithinRel(20.0 * std::sqrt(31.25), 0.02));

  // Tangent at both ends: flat where it meets each sheet, sloping between.
  document.update(bridge, {{"edge1", first}, {"edge2", second}});
  CHECK(bodyOf(document, "6").stats().valid);
  for (const double y : {1.0, 10.0, 19.0}) {
    CAPTURE(y);
    CHECK(tilt(document, "6", {30.0, y, 0.0}) < 0.5);
    CHECK(tilt(document, "6", {40.0, y, 5.0}) < 0.5);
  }
  CHECK(tilt(document, "6", {35.0, 10.0, 2.5}) > 30.0);
  // It shares its edges with both sheets: sewn, one sheet of three faces.
  document.add("sew", {{"target", "2"}, {"tools", {"6", "5"}}, {"tolerance", 1e-4}});
  REQUIRE(document.bodies().size() == 1);
  CHECK(bodyOf(document, "2").stats().faces == 3);
  CHECK(bodyOf(document, "2").stats().valid);
  checkSound(document);
  const std::string flat = refusal([&] { document.update(bridge, {{"edge1", first}, {"edge2", second}, {"magnitude1", 0.0}}); });
  CAPTURE(flat);
  CHECK(contains(flat, "strictly positive"));
}

TEST_CASE("a bridge spans the limited part of each edge, moved by its offset, tangent along a linear magnitude") {
  Document document;
  document.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 20.0, 0.0)}});
  document.add("boundedPlane", {{"section", curveRef(1)}});
  document.add("line", {{"points", {at(40.0, 0.0, 5.0), at(40.0, 20.0, 5.0)}}});
  document.add("line", {{"points", {at(70.0, 0.0, 5.0), at(70.0, 20.0, 5.0)}}});
  document.add("ruled", {{"sections", {curveRef(3), curveRef(4)}}, {"bodyType", "sheet"}});
  const Json first = onBody(edgeAt(document, "2", {30.0, 10.0, 0.0}), "2");
  const Json second = onBody(edgeAt(document, "5", {40.0, 10.0, 5.0}), "5");
  const auto bridge = document.add("bridgeSurface", {{"edge1", first}, {"edge2", second}});
  const double whole = area(document, "6");
  const auto with = [&](Json extra) {
    extra["edge1"] = first;
    extra["edge2"] = second;
    document.update(bridge, extra);
    const auto stats = bodyOf(document, "6").stats();
    CHECK(stats.valid);
    CHECK(stats.faces == 1);
    CHECK(stats.edges == 4);
    return stats.area;
  };
  // The edges of the bridge of a given length, as their middles.
  const auto middlesOfLength = [&](double length) {
    const kernel::Solid& solid = bodyOf(document, "6");
    std::vector<Triple> middles;
    for (std::uint32_t id = 1; id <= solid.edgeNames().size(); ++id) {
      if (std::abs(solid.edgeGeometry(id).length - length) < 1e-4) {
        middles.push_back(solid.edgePointAt(id, solid.edgeGeometry(id).length / 2.0).point);
      }
    }
    return middles;
  };
  const auto near = [](const Triple& a, const Triple& b) { return std::hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-4; };

  // From 25% to 75% of both edges: half the width, the middle 10 mm of each edge.
  CHECK_THAT(with({{"limit1Start", 25.0}, {"limit1End", 75.0}, {"limit2Start", 25.0}, {"limit2End", 75.0}}), WithinRel(whole / 2.0, 1e-4));
  auto middles = middlesOfLength(10.0);
  REQUIRE(middles.size() == 2);
  CHECK(std::ranges::any_of(middles, [&](const Triple& m) { return near(m, {30.0, 10.0, 0.0}); }));
  CHECK(std::ranges::any_of(middles, [&](const Triple& m) { return near(m, {40.0, 10.0, 5.0}); }));
  // From 0% to 50% moved on by 25%: the same part.
  const double half = bodyOf(document, "6").stats().area;
  CHECK_THAT(with({{"limit1End", 50.0}, {"limit1Offset", 25.0}, {"limit2End", 50.0}, {"limit2Offset", 25.0}}), WithinRel(half, 1e-6));
  // The whole edges moved on by 60%: what stays on them, 8 mm at the same end of both.
  CHECK_THAT(with({{"limit1Offset", 60.0}, {"limit2Offset", 60.0}}), WithinRel(whole * 0.4, 1e-4));
  middles = middlesOfLength(8.0);
  REQUIRE(middles.size() == 2);
  const double y = middles[0][1];
  CHECK((std::abs(y - 4.0) < 1e-4 || std::abs(y - 16.0) < 1e-4));
  CHECK(std::abs(middles[1][1] - y) < 1e-4);
  CHECK(std::abs(middles[0][0] - middles[1][0]) > 9.0);
  CHECK(contains(refusal([&] { document.update(bridge, {{"edge1", first}, {"edge2", second}, {"limit1Start", 80.0}, {"limit1End", 20.0}}); }), "edge limit"));
  CHECK(contains(refusal([&] { document.update(bridge, {{"edge1", first}, {"edge2", second}, {"limit2Offset", 100.0}}); }), "off its edge"));

  // Linear tangent control from 1 to 2 along the first edge: between the constant bridges of 1 and of 2, tangent all along.
  const double doubled = with({{"magnitude1", 2.0}});
  CHECK(doubled > whole * 1.01);
  const double linear = with({{"tangentControl", "linear"}, {"magnitude1", 1.0}, {"magnitude1End", 2.0}});
  CHECK(linear > whole * 1.005);
  CHECK(linear < doubled * 0.995);
  for (const double along : {1.0, 10.0, 19.0}) {
    CAPTURE(along);
    CHECK(tilt(document, "6", {30.0, along, 0.0}) < 0.5);
    CHECK(tilt(document, "6", {40.0, along, 5.0}) < 0.5);
  }
  // Constant ignores the end values.
  CHECK_THAT(with({{"magnitude1End", 2.0}}), WithinRel(whole, 1e-9));
  CHECK(contains(refusal([&] { document.update(bridge, {{"edge1", first}, {"edge2", second}, {"tangentControl", "linear"}, {"magnitude2End", 0.0}}); }), "strictly positive"));

  // Toward the middle 10 mm of the second edge, the first leaves toward the points it is matched with, a smaller bridge than square to it, still tangent.
  const double square = with({{"limit2Start", 25.0}, {"limit2End", 75.0}});
  const double toward = with({{"limit2Start", 25.0}, {"limit2End", 75.0}, {"flow", "notSpecified"}});
  CHECK(toward < square * 0.999);
  for (const double along : {1.0, 10.0, 19.0}) {
    CAPTURE(along);
    CHECK(tilt(document, "6", {30.0, along, 0.0}) < 0.5);
  }
  CHECK(tilt(document, "6", {40.0, 10.0, 5.0}) < 0.5);
  checkSound(document);
}

TEST_CASE("an isoparametric bridge leaves a slanted ruled sheet along its rulings, still tangent") {
  Document document;
  document.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 20.0, 0.0)}});
  document.add("boundedPlane", {{"section", curveRef(1)}});
  document.add("line", {{"points", {at(40.0, 0.0, 5.0), at(40.0, 20.0, 5.0)}}});
  document.add("line", {{"points", {at(70.0, 10.0, 5.0), at(70.0, 30.0, 5.0)}}});
  document.add("ruled", {{"sections", {curveRef(3), curveRef(4)}}, {"bodyType", "sheet"}});
  const Json first = onBody(edgeAt(document, "2", {30.0, 10.0, 0.0}), "2");
  const Json second = onBody(edgeAt(document, "5", {40.0, 10.0, 5.0}), "5");
  const auto bridge = document.add("bridgeSurface", {{"edge1", first}, {"edge2", second}});
  const double square = area(document, "6");
  document.update(bridge, {{"edge1", first}, {"edge2", second}, {"flow", "perpendicular"}});
  CHECK_THAT(area(document, "6"), WithinRel(square, 1e-12));
  document.update(bridge, {{"edge1", first}, {"edge2", second}, {"flow", "isoparametric"}});
  const auto stats = bodyOf(document, "6").stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  CHECK(std::abs(stats.area - square) > 4e-4 * square);
  for (const double along : {1.0, 10.0, 19.0}) {
    CAPTURE(along);
    CHECK(tilt(document, "6", {30.0, along, 0.0}) < 0.5);
    CHECK(tilt(document, "6", {40.0, along, 5.0}) < 0.5);
  }
  CHECK(contains(refusal([&] { document.update(bridge, {{"edge1", first}, {"edge2", second}, {"flow", "sideways"}}); }), "flow direction"));
  checkSound(document);
}

TEST_CASE("patch openings fills the holes of a sheet and sews them in, a solid when it closes") {
  Document box = block();
  box.add("unsew", {{"type", "face"}, {"faces", {"extrude:2:end"}}});
  box.add("unsew", {{"type", "face"}, {"body", "2"}, {"faces", {"extrude:2:start"}}});
  REQUIRE(box.bodies().size() == 3);
  const std::string topEdge = edgeAt(box, "2", {width / 2.0, 0.0, height});
  // One hole picked by an edge: the top is closed, the bottom stays open.
  const auto patch = box.add("patchOpenings", {{"edges", {topEdge}}});
  CHECK(infoOf(box, patch)["kind"] == "sheet");
  CHECK(bodyOf(box, "2").stats().faces == 5);
  CHECK(bodyOf(box, "2").stats().valid);
  CHECK_THAT(area(box, "2"), WithinRel(2.0 * (width + depth) * height + width * depth, 1e-6));
  checkHistory(box);
  // All the holes: a solid with the volume of the block.
  box.update(patch, {{"body", "2"}});
  CHECK(infoOf(box, patch)["kind"] == "solid");
  CHECK(kindOf(box, "2") == "solid");
  CHECK(bodyOf(box, "2").stats().faces == 6);
  CHECK(bodyOf(box, "2").stats().valid);
  CHECK_THAT(volume(box, "2"), WithinRel(blockVolume, 1e-6));
  checkSound(box);
  CHECK(hasFace(bodyOf(box, "2"), "extrude:2:side:11"));

  Document closed = block();
  CHECK(contains(refusal([&] { closed.add("patchOpenings", {{"body", "2"}}); }), "is a solid"));
}

TEST_CASE("patch openings fills only the holes of a single sheet, not its outer edge, and names them stably") {
  Document document = holedPlate();
  const auto patch = document.add("patchOpenings", {{"body", "3"}});
  CHECK(infoOf(document, patch)["kind"] == "sheet");
  CHECK(kindOf(document, "3") == "sheet");
  CHECK(bodyOf(document, "3").stats().valid);
  CHECK(bodyOf(document, "3").stats().faces == 2);
  CHECK_THAT(area(document, "3"), WithinRel(30.0 * 20.0, 1e-6));
  checkHistory(document);
  // Picked by an edge of its outer edge: that is no opening of a plate.
  const std::string outerEdge = edgeOfLength(document, "3", 30.0);
  const std::string onItself = refusal([&] { document.update(patch, {{"edges", {outerEdge}}}); });
  CAPTURE(onItself);
  CHECK(contains(onItself, "outer edge"));

  // A hole of four edges, and a second, smaller round hole added upstream: the first keeps its name.
  Document holes;
  holes.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 20.0, 0.0)}});
  holes.add("rectangle", {{"point", at(4.0, 4.0, 0.0)}, {"point2", at(12.0, 16.0, 0.0)}});
  holes.add("circle", {{"center", at(22.0, 10.0, 0.0)}, {"radius", 2.0}});
  const auto plane = holes.add("boundedPlane", {{"section", {curveRef(1), curveRef(2)}}});
  const auto all = holes.add("patchOpenings", {{"body", "4"}});
  CHECK(kindOf(holes, "4") == "sheet");
  CHECK(bodyOf(holes, "4").stats().valid);
  CHECK(bodyOf(holes, "4").stats().faces == 2);
  CHECK_THAT(area(holes, "4"), WithinRel(30.0 * 20.0, 1e-6));
  const auto holeNames = [&] {
    std::vector<std::string> found;
    for (const std::string& name : bodyOf(holes, "4").faceNames()) {
      if (name.starts_with("patchOpenings:" + std::to_string(all) + ":hole:")) {
        found.push_back(name);
      }
    }
    return found;
  };
  const auto first = holeNames();
  REQUIRE(first.size() == 1);
  CAPTURE(first.front());
  CHECK(first.front().find('#') == std::string::npos);
  holes.update(plane, {{"section", {curveRef(1), curveRef(2), curveRef(3)}}});
  CHECK(bodyOf(holes, "4").stats().valid);
  CHECK(bodyOf(holes, "4").stats().faces == 3);
  CHECK_THAT(area(holes, "4"), WithinRel(30.0 * 20.0, 1e-6));
  const auto both = holeNames();
  CHECK(both.size() == 2);
  CHECK(std::find(both.begin(), both.end(), first.front()) != both.end());
  checkSound(holes);
}

TEST_CASE("patch openings fills a hole across two faces of a sheet that lies in no plane") {
  Document box = block();
  box.add("unsew", {{"type", "face"}, {"faces", {"extrude:2:end"}}});
  box.add("unsew", {{"type", "face"}, {"body", "2"}, {"faces", {"extrude:2:side:11"}}});
  REQUIRE(box.bodies().size() == 3);
  const auto patch = box.add("patchOpenings", {{"body", "2"}});
  CHECK(infoOf(box, patch)["kind"] == "solid");
  CHECK(bodyOf(box, "2").stats().valid);
  CHECK(bodyOf(box, "2").stats().faces == 5);
  // A smooth fill over the bent loop: less than the block, more than the half cut off by the diagonal plane.
  const double inside = volume(box, "2");
  CHECK(inside < blockVolume);
  CHECK(inside > blockVolume * 0.5);
  checkSound(box);
}

TEST_CASE("a bridge leaves a curved or reversed sheet away from it, follows arcs and refuses closed edges") {
  const double c = std::sqrt(0.5);
  for (const bool reversedArc : {false, true}) {
    for (const double height : {20.0, -20.0}) {
      CAPTURE(reversedArc);
      CAPTURE(height);
      Document document;
      const Json from = at(10.0 * c, -10.0 * c, 0.0);
      const Json to = at(10.0 * c, 10.0 * c, 0.0);
      document.add("arc", {{"startPoint", reversedArc ? to : from}, {"midPoint", at(10.0, 0.0, 0.0)}, {"endPoint", reversedArc ? from : to}});
      document.add("extrude", {{"section", curveRef(1)}, {"end", height}, {"direction", axisDatum("Z")}, {"bodyType", "sheet"}});
      document.add("line", {{"points", {at(-5.0, -20.0, 0.0), at(-5.0, -20.0, height)}}});
      const Json edge = onBody(edgeAt(document, "2", {10.0 * c, -10.0 * c, height / 2.0}), "2");
      document.add("bridgeSurface", {{"edge1", edge}, {"edge2", curveRef(3)}, {"continuity2", "G0"}});
      REQUIRE(document.bodies().size() == 2);
      CHECK(bodyOf(document, "4").stats().valid);
      // At the circle at -45 degrees, the tangent away from the arc is (-1, -1)/sqrt(2).
      const Triple away{10.0 * c - 0.5 * c, -10.0 * c - 0.5 * c, height / 2.0};
      const Triple into{10.0 * c + 0.5 * c, -10.0 * c + 0.5 * c, height / 2.0};
      const auto nearAway = bodyOf(document, "4").nearestFace(away).point;
      const auto nearInto = bodyOf(document, "4").nearestFace(into).point;
      CHECK(std::hypot(nearAway[0] - away[0], nearAway[1] - away[1], nearAway[2] - away[2]) < 0.05);
      CHECK(std::hypot(nearInto[0] - into[0], nearInto[1] - into[1], nearInto[2] - into[2]) > 0.3);
    }
  }

  // Between half circles of radius 1000 and 0.5, tangent to the cylinders they end: the cylinder between, sewn back.
  for (const double radius : {1000.0, 0.5}) {
    CAPTURE(radius);
    const double h = radius / 10.0;
    Document document;
    document.add("arc", {{"startPoint", at(radius, 0.0, 0.0)}, {"midPoint", at(0.0, radius, 0.0)}, {"endPoint", at(-radius, 0.0, 0.0)}});
    document.add("arc", {{"startPoint", at(radius, 0.0, h)}, {"midPoint", at(0.0, radius, h)}, {"endPoint", at(-radius, 0.0, h)}});
    document.add("extrude", {{"section", curveRef(1)}, {"start", -h}, {"end", 0.0}, {"bodyType", "sheet"}});
    document.add("extrude", {{"section", curveRef(2)}, {"end", h}, {"bodyType", "sheet"}});
    const Json first = onBody(edgeAt(document, "3", {0.0, radius, 0.0}), "3");
    const Json second = onBody(edgeAt(document, "4", {0.0, radius, h}), "4");
    document.add("bridgeSurface", {{"edge1", first}, {"edge2", second}});
    REQUIRE(document.bodies().size() == 3);
    CHECK(bodyOf(document, "5").stats().valid);
    CHECK_THAT(area(document, "5"), WithinRel(pi * radius * h, 1e-5));
    document.add("sew", {{"target", "3"}, {"tools", {"5", "4"}}, {"tolerance", 1e-4}});
    REQUIRE(document.bodies().size() == 1);
    CHECK(bodyOf(document, "3").stats().faces == 3);
    CHECK(bodyOf(document, "3").stats().valid);
    CHECK_THAT(area(document, "3"), WithinRel(3.0 * pi * radius * h, 1e-5));
  }

  Document document;
  document.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 5.0}});
  document.add("line", {{"points", {at(10.0, 0.0, 5.0), at(10.0, 20.0, 5.0)}}});
  document.add("line", {{"points", {at(20.0, 0.0, 5.0), at(20.0, 20.0, 5.0)}}});
  const std::string closed = refusal([&] { document.add("bridgeSurface", {{"edge1", curveRef(1)}, {"edge2", curveRef(2)}}); });
  CAPTURE(closed);
  CHECK(contains(closed, "closed"));
  // A curve has no face to carry a curvature from: G2 on it is G0.
  document.add("bridgeSurface", {{"edge1", curveRef(2)}, {"edge2", curveRef(3)}, {"continuity1", "G2"}});
  CHECK(bodyOf(document, "4").stats().valid);
  CHECK_THAT(area(document, "4"), WithinRel(10.0 * 20.0, 1e-6));
}

TEST_CASE("a bridge at G2 carries the curvature of the cylinders it joins across their edges") {
  // Quarter cylinders of radius 10 about (0, 0) and (-30, 0), their straight edges at y = 10 facing each other.
  const double c = std::sqrt(0.5);
  Document document;
  document.add("arc", {{"startPoint", at(10.0, 0.0, 0.0)}, {"midPoint", at(10.0 * c, 10.0 * c, 0.0)}, {"endPoint", at(0.0, 10.0, 0.0)}});
  document.add("extrude", {{"section", curveRef(1)}, {"end", 20.0}, {"direction", axisDatum("Z")}, {"bodyType", "sheet"}});
  document.add("arc", {{"startPoint", at(-40.0, 0.0, 0.0)}, {"midPoint", at(-30.0 - 10.0 * c, 10.0 * c, 0.0)}, {"endPoint", at(-30.0, 10.0, 0.0)}});
  document.add("extrude", {{"section", curveRef(3)}, {"end", 20.0}, {"direction", axisDatum("Z")}, {"bodyType", "sheet"}});
  const Json first = onBody(edgeAt(document, "2", {0.0, 10.0, 10.0}), "2");
  const Json second = onBody(edgeAt(document, "4", {-30.0, 10.0, 10.0}), "4");
  const auto bridge = document.add("bridgeSurface", {{"edge1", first}, {"edge2", second}, {"continuity1", "G2"}, {"continuity2", "G2"}});
  REQUIRE(document.bodies().size() == 3);
  CHECK(kindOf(document, "5") == "sheet");
  CHECK(bodyOf(document, "5").stats().valid);
  CHECK(bodyOf(document, "5").stats().faces == 1);
  // The least and the most curvature across the bridge at the mesh nodes of its edge at x: one
  // principal curvature runs along the straight edge and is null, the other is across.
  const auto across = [&](double x) {
    const auto mesh = bodyOf(document, "5").faceCurvature(1, 0.01);
    double least = 1e9;
    double most = -1e9;
    for (std::size_t node = 0; node < mesh.positions.size() / 3; ++node) {
      if (std::abs(mesh.positions[3 * node] - x) < 1e-6) {
        const double bend = std::max(std::abs(mesh.minimum[node]), std::abs(mesh.maximum[node]));
        least = std::min(least, bend);
        most = std::max(most, bend);
      }
    }
    REQUIRE(most >= least);
    return std::pair{least, most};
  };
  // G1: the normal of the bridge at both edges is the cylinders' there, along Y.
  for (const Triple& near : {Triple{-0.01, 10.0, 10.0}, Triple{-29.99, 10.0, 10.0}}) {
    CAPTURE(near[0]);
    CHECK(std::abs(bodyOf(document, "5").nearestFace(near).normal[1]) > 1.0 - 1e-6);
  }
  // G2: across both edges the bridge has the curvature 1/10 of the circles.
  for (const double x : {0.0, -30.0}) {
    CAPTURE(x);
    const auto [least, most] = across(x);
    CHECK_THAT(least, WithinAbs(0.1, 1e-4));
    CHECK_THAT(most, WithinAbs(0.1, 1e-4));
  }
  checkHistory(document);

  // Planes square to the straight edges cut the freeform bridge into curves that leave both edges bending as the circles do.
  const auto crossings = bodyOf(document, "5").sectionCurvature(1, {0.0, 0.0, 1.0}, 5.0, 10.0, 60);
  REQUIRE(crossings.size() >= 2);
  for (const auto& section : crossings) {
    REQUIRE(section.size() >= 3);
    CHECK_THAT(section.front().curvature, WithinAbs(0.1, 1e-3));
    CHECK_THAT(section.back().curvature, WithinAbs(0.1, 1e-3));
  }

  // At G1 the same bridge is the plane between the edges, of no curvature.
  document.update(bridge, {{"edge1", first}, {"edge2", second}, {"continuity1", "G1"}, {"continuity2", "G1"}});
  CHECK_THAT(across(0.0).second, WithinAbs(0.0, 1e-6));
  CHECK_THAT(area(document, "5"), WithinRel(30.0 * 20.0, 1e-6));

  // G2 at one end, G0 at the other: sewn to both cylinders into one valid sheet.
  document.update(bridge, {{"edge1", first}, {"edge2", second}, {"continuity1", "G2"}, {"continuity2", "G0"}});
  CHECK_THAT(across(0.0).first, WithinAbs(0.1, 1e-4));
  document.add("sew", {{"target", "2"}, {"tools", {"5", "4"}}, {"tolerance", 1e-4}});
  REQUIRE(document.bodies().size() == 1);
  CHECK(bodyOf(document, "2").stats().faces == 3);
  CHECK(bodyOf(document, "2").stats().valid);
  checkSound(document);
}

TEST_CASE("a law extension rules a sheet from a curve along a vector, its length and angle constant or linear") {
  Document document;
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(20.0, 0.0, 0.0)}}});
  const auto extension = document.add("lawExtension", {{"curve", curveRef(1)}, {"type", "vector"}, {"vector", axisDatum("Z")}, {"length", 10.0}});
  REQUIRE(document.bodies().size() == 1);
  CHECK(kindOf(document, "2") == "sheet");
  CHECK(bodyOf(document, "2").stats().valid);
  CHECK(bodyOf(document, "2").stats().faces == 1);
  CHECK(hasFace(bodyOf(document, "2"), "lawExtension:2:face"));
  CHECK_THAT(area(document, "2"), WithinRel(200.0, 1e-6));
  CHECK(dependsOn(document, extension) == std::vector<std::uint32_t>{1});
  checkHistory(document);
  const auto reaches = [&](const Triple& point) {
    const auto nearest = bodyOf(document, "2").nearestFace(point).point;
    return std::hypot(nearest[0] - point[0], nearest[1] - point[1], nearest[2] - point[2]) < 1e-5;
  };
  CHECK(reaches({10.0, 0.0, 10.0}));

  // Turned 30 degrees about the curve, from Z toward the tangent crossed with Z (-Y): the same area.
  const Json line = curveRef(1);
  document.update(extension, {{"curve", line}, {"type", "vector"}, {"vector", axisDatum("Z")}, {"length", 10.0}, {"angle", 30.0}});
  CHECK_THAT(area(document, "2"), WithinRel(200.0, 1e-6));
  CHECK(reaches({10.0, -5.0, 10.0 * std::cos(pi / 6.0)}));
  // Linear from 10 to 20 along the curve: a trapezium; then from 0 to 90 degrees.
  document.update(extension, {{"curve", line}, {"type", "vector"}, {"vector", axisDatum("Z")}, {"lengthLaw", "linear"}, {"length", 10.0}, {"endLength", 20.0}});
  CHECK_THAT(area(document, "2"), WithinRel(300.0, 1e-6));
  CHECK(reaches({20.0, 0.0, 20.0}));
  document.update(extension, {{"curve", line}, {"type", "vector"}, {"vector", axisDatum("Z")}, {"angleLaw", "linear"}, {"angle", 0.0}, {"endAngle", 90.0}});
  CHECK(bodyOf(document, "2").stats().valid);
  CHECK(reaches({0.0, 0.0, 10.0}));
  CHECK(reaches({20.0, -10.0, 0.0}));
  // Symmetric: as far below the curve.
  document.update(extension, {{"curve", line}, {"type", "vector"}, {"vector", axisDatum("Z")}, {"side", "symmetric"}});
  CHECK_THAT(area(document, "2"), WithinRel(400.0, 1e-6));
  CHECK(reaches({10.0, 0.0, -10.0}));
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(extension, {{"curve", line}, {"type", "vector"}, {"vector", axisDatum("X")}}); }), "runs along the base curve"));
  CHECK(contains(refusal([&] { document.update(extension, {{"curve", line}, {"type", "face"}}); }), "no face to extend from"));
  CHECK(contains(refusal([&] { document.update(extension, {{"curve", line}, {"type", "vector"}, {"vector", axisDatum("Z")}, {"length", 0.0}}); }), "strictly positive"));
}

TEST_CASE("a law extension off the edge of a sheet continues its plane at 0 degrees and stands on it at 90; a closed chain gives one sheet") {
  Document document;
  document.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 20.0, 0.0)}});
  document.add("boundedPlane", {{"section", curveRef(1)}});
  const Json edge = onBody(edgeAt(document, "2", {30.0, 10.0, 0.0}), "2");
  const auto extension = document.add("lawExtension", {{"curve", edge}, {"length", 10.0}});
  REQUIRE(document.bodies().size() == 2);
  CHECK(bodyOf(document, "3").stats().valid);
  CHECK_THAT(area(document, "3"), WithinRel(200.0, 1e-6));
  CHECK(tilt(document, "3", {35.0, 10.0, 0.0}) < 1e-6);
  CHECK(bodyOf(document, "3").nearestFace({45.0, 10.0, 0.0}).point[0] > 40.0 - 1e-6);
  document.update(extension, {{"curve", edge}, {"length", 10.0}, {"angle", 90.0}});
  CHECK_THAT(area(document, "3"), WithinRel(200.0, 1e-6));
  const auto top = bodyOf(document, "3").nearestFace({30.0, 10.0, 20.0}).point;
  CHECK_THAT(top[0], WithinAbs(30.0, 1e-6));
  const auto bottom = bodyOf(document, "3").nearestFace({30.0, 10.0, -20.0}).point;
  CHECK_THAT(std::max(std::abs(top[2]), std::abs(bottom[2])), WithinAbs(10.0, 1e-6));
  document.add("sew", {{"target", "2"}, {"tools", {"3"}}, {"tolerance", 1e-4}});
  REQUIRE(document.bodies().size() == 1);
  CHECK(bodyOf(document, "2").stats().faces == 2);
  CHECK(bodyOf(document, "2").stats().valid);
  checkSound(document);

  // Up along Z from the four sides of a rectangle 30 by 20: a wall of four faces in one sheet, sewn at the corners.
  Document walls;
  walls.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 20.0, 0.0)}});
  const auto around = walls.add("lawExtension", {{"curve", curveRef(1)}, {"type", "vector"}, {"vector", axisDatum("Z")}, {"length", 10.0}});
  REQUIRE(walls.bodies().size() == 1);
  CHECK(bodyOf(walls, "2").stats().valid);
  CHECK(bodyOf(walls, "2").stats().faces == 4);
  CHECK_THAT(area(walls, "2"), WithinRel(100.0 * 10.0, 1e-6));
  CHECK(hasFace(bodyOf(walls, "2"), "lawExtension:2:face:1"));
  CHECK(hasFace(bodyOf(walls, "2"), "lawExtension:2:face:4"));
  // Leaning out at 30 degrees, the rulings part at each corner.
  CHECK(contains(refusal([&] { walls.update(around, {{"curve", curveRef(1)}, {"type", "vector"}, {"vector", axisDatum("Z")}, {"length", 10.0}, {"angle", 30.0}}); }), "part at a corner"));
}

namespace {

// The extension ends at `tip` on the ruling leaving `foot`: it reaches the tip, and a point
// 1 mm further along the ruling is off it, by the cosine of the slope of the free edge there.
void endsAt(const Document& document, const std::string& body, const Triple& foot, const Triple& tip) {
  const auto gap = [&](const Triple& point) {
    const auto nearest = bodyOf(document, body).nearestFace(point).point;
    return std::hypot(nearest[0] - point[0], nearest[1] - point[1], nearest[2] - point[2]);
  };
  const double run = std::hypot(tip[0] - foot[0], tip[1] - foot[1], tip[2] - foot[2]);
  const Triple beyond{tip[0] + (tip[0] - foot[0]) / run, tip[1] + (tip[1] - foot[1]) / run, tip[2] + (tip[2] - foot[2]) / run};
  CHECK(gap(tip) < 1e-4);
  CHECK(gap(beyond) > 0.5);
}

}  // namespace

TEST_CASE("a law extension takes its length and angle from an equation, a law curve or points with transitions, and runs on both sides by two laws") {
  Document document;
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(20.0, 0.0, 0.0)}}});
  document.add("line", {{"points", {at(0.0, 0.0, 100.0), at(20.0, 0.0, 100.0)}}});
  document.add("arc", {{"startPoint", at(0.0, 10.0, 100.0)}, {"midPoint", at(10.0, 15.0, 100.0)}, {"endPoint", at(20.0, 10.0, 100.0)}});
  document.add("line", {{"points", {at(0.0, 5.0, 100.0), at(20.0, 15.0, 100.0)}}});
  document.add("line", {{"points", {at(0.0, 0.0, 100.0), at(30.0, 0.0, 100.0)}}});
  document.addExpression({"rise", "10", "length"});
  const Json base{{"curve", curveRef(1)}, {"type", "vector"}, {"vector", axisDatum("Z")}};
  const auto with = [&](const Json& more) {
    Json params = base;
    params.update(more);
    return params;
  };
  const auto extension = document.add("lawExtension", with({{"lengthLaw", "equation"}, {"lengthParameter", "u"}, {"lengthFunction", "10 + rise * u^2"}}));
  REQUIRE(document.bodies().size() == 1);
  const std::string body = "6";
  // Up along Z, of length 10 + 10 s^2 at the fraction s of the line: area 20 (10 + 10 / 3).
  CHECK(bodyOf(document, body).stats().valid);
  CHECK(bodyOf(document, body).stats().faces == 1);
  CHECK(bodyOf(document, body).stats().edges == 4);
  CHECK_THAT(area(document, body), WithinRel(20.0 * (10.0 + 10.0 / 3.0), 1e-5));
  for (const double s : {0.0, 0.25, 0.5, 0.75, 1.0}) {
    endsAt(document, body, {20.0 * s, 0.0, 0.0}, {20.0 * s, 0.0, 10.0 + 10.0 * s * s});
  }
  checkHistory(document);

  // The angle by equation, 90 t degrees, turns the rulings of 10 from Z to -Y along the line.
  document.update(extension, with({{"angleLaw", "equation"}, {"angleFunction", "90 * t"}}));
  CHECK(bodyOf(document, body).stats().valid);
  for (const double s : {0.0, 0.25, 0.5, 0.75, 1.0}) {
    const double turn = pi / 2.0 * s;
    endsAt(document, body, {20.0 * s, 0.0, 0.0}, {20.0 * s, -10.0 * std::sin(turn), 10.0 * std::cos(turn)});
  }

  // By law curve: the distance of an arc of radius 12.5 from its base line, 10 at the ends and 15 in the middle.
  const auto arcHeight = [](double x) { return 2.5 + std::sqrt(12.5 * 12.5 - (x - 10.0) * (x - 10.0)); };
  document.update(extension, with({{"lengthLaw", "lawCurve"}, {"lengthCurve", curveRef(3)}, {"lengthBaseLine", curveRef(2)}}));
  CHECK(bodyOf(document, body).stats().valid);
  const double segment = 2.0 * (5.0 * 7.5 + 12.5 * 12.5 / 2.0 * std::asin(0.8));
  CHECK_THAT(area(document, body), WithinRel(2.5 * 20.0 + segment, 1e-5));
  for (const double s : {0.0, 0.25, 0.5, 0.75, 1.0}) {
    endsAt(document, body, {20.0 * s, 0.0, 0.0}, {20.0 * s, 0.0, arcHeight(20.0 * s)});
  }
  // A slanted line from 5 to 15, reversed: 15 to 5 along the base curve.
  document.update(extension, with({{"lengthLaw", "lawCurve"}, {"lengthCurve", curveRef(4)}, {"lengthBaseLine", curveRef(2)}, {"lengthReverse", true}}));
  CHECK_THAT(area(document, body), WithinRel(200.0, 1e-6));
  for (const double s : {0.0, 0.5, 1.0}) {
    endsAt(document, body, {20.0 * s, 0.0, 0.0}, {20.0 * s, 0.0, 15.0 - 10.0 * s});
  }
  CHECK(dependsOn(document, extension) == std::vector<std::uint32_t>{1, 2, 4});
  CHECK(contains(refusal([&] { document.update(extension, with({{"lengthLaw", "lawCurve"}, {"lengthCurve", curveRef(3)}, {"lengthBaseLine", curveRef(5)}})); }), "whole length"));
  CHECK(contains(refusal([&] { document.update(extension, with({{"lengthLaw", "lawCurve"}, {"lengthCurve", curveRef(2)}, {"lengthBaseLine", curveRef(3)}})); }), "straight line"));

  // Multi-transition: 10 to 20 by a minimum-maximum S to the middle, then a blend back to 10.
  // The blend leaves the middle flat and ends at the slope of the chord, -20 per unit of s.
  const Json points = Json::array({{{"percent", 0.0}, {"value", 10.0}, {"transition", "minMax"}}, {{"percent", 50.0}, {"value", 20.0}, {"transition", "blend"}}, {{"percent", 100.0}, {"value", 10.0}}});
  document.update(extension, with({{"lengthLaw", "multiTransition"}, {"lengthPoints", points}}));
  CHECK(bodyOf(document, body).stats().valid);
  CHECK_THAT(area(document, body), WithinRel(150.0 + 10.0 * (15.0 + 10.0 / 12.0), 1e-4));
  const std::array<std::pair<double, double>, 5> expected{{{0.0, 10.0}, {0.25, 15.0}, {0.5, 20.0}, {0.75, 16.25}, {1.0, 10.0}}};
  for (const auto& [s, length] : expected) {
    endsAt(document, body, {20.0 * s, 0.0, 0.0}, {20.0 * s, 0.0, length});
  }
  Json jump = points;
  jump[0]["transition"] = "constant";
  CHECK(contains(refusal([&] { document.update(extension, with({{"lengthLaw", "multiTransition"}, {"lengthPoints", jump}})); }), "keeps its value"));
  CHECK(contains(refusal([&] { document.update(extension, with({{"lengthLaw", "equation"}, {"lengthFunction", "t - 0.5"}})); }), "strictly positive"));

  // Asymmetric: 10 above, and below from 5 to 15 by a linear law of its own: a trapezium under a rectangle.
  document.update(extension, with({{"side", "asymmetric"}, {"otherLengthLaw", "linear"}, {"otherLength", 5.0}, {"otherEndLength", 15.0}}));
  CHECK(bodyOf(document, body).stats().valid);
  CHECK(bodyOf(document, body).stats().faces == 1);
  CHECK_THAT(area(document, body), WithinRel(200.0 + 200.0, 1e-6));
  for (const double s : {0.0, 0.5, 1.0}) {
    endsAt(document, body, {20.0 * s, 0.0, 0.0}, {20.0 * s, 0.0, 10.0});
    endsAt(document, body, {20.0 * s, 0.0, 0.0}, {20.0 * s, 0.0, -5.0 - 10.0 * s});
  }
  checkSound(document);
}

TEST_CASE("a law extension measures its angle from faces picked apart from its curve") {
  Document document = block();
  const Json front = onBody(edgeAt(document, "2", {20.0, 0.0, height}), "2");
  // The top front edge joins two faces of the block: the top face picked continues its plane.
  const auto off = document.add("lawExtension", {{"curve", front}, {"length", 10.0}, {"faces", Json::array({"extrude:2:end"})}});
  CHECK(bodyOf(document, "3").stats().valid);
  CHECK_THAT(area(document, "3"), WithinRel(400.0, 1e-6));
  endsAt(document, "3", {20.0, 0.0, height}, {20.0, -10.0, height});
  document.update(off, {{"curve", front}, {"length", 10.0}, {"angle", 90.0}, {"faces", Json::array({"extrude:2:end"})}});
  endsAt(document, "3", {20.0, 0.0, height}, {20.0, 0.0, height + 10.0});
  CHECK(contains(refusal([&] { document.update(off, {{"curve", front}, {"length", 10.0}}); }), "joins two faces"));
  document.update(off, {{"curve", front}, {"length", 10.0}, {"faces", Json::array({"extrude:2:end"})}});

  // A line across the top face, no edge of it: 0 degrees runs toward the tangent crossed with the normal, 90 along the normal.
  document.add("line", {{"points", {at(10.0, 12.5, height), at(30.0, 12.5, height)}}});
  const auto across = document.add("lawExtension", {{"curve", curveRef(4)}, {"length", 10.0}, {"faces", Json::array({"extrude:2:end"})}});
  CHECK(bodyOf(document, "5").stats().valid);
  CHECK_THAT(area(document, "5"), WithinRel(200.0, 1e-6));
  for (const double x : {10.0, 20.0, 30.0}) {
    endsAt(document, "5", {x, 12.5, height}, {x, 2.5, height});
  }
  document.update(across, {{"curve", curveRef(4)}, {"length", 10.0}, {"angle", 90.0}, {"side", "symmetric"}, {"faces", Json::array({"extrude:2:end"})}});
  CHECK_THAT(area(document, "5"), WithinRel(400.0, 1e-6));
  endsAt(document, "5", {20.0, 12.5, height}, {20.0, 12.5, height + 10.0});
  endsAt(document, "5", {20.0, 12.5, height}, {20.0, 12.5, height - 10.0});
  CHECK(contains(refusal([&] { document.update(across, {{"curve", curveRef(4)}, {"length", 10.0}}); }), "no face to extend from"));
  CHECK(contains(refusal([&] { document.update(across, {{"curve", curveRef(4)}, {"faces", Json::array({"extrude:2:start"})}}); }), "holds none"));
  document.update(across, {{"curve", curveRef(4)}, {"length", 10.0}, {"faces", Json::array({"extrude:2:end"})}});
  checkSound(document);
}

TEST_CASE("sections of a lofted freeform face bend as the cylinder it approximates") {
  const double c = std::sqrt(0.5);
  Document document;
  document.add("arc", {{"startPoint", at(10.0, 0.0, 0.0)}, {"midPoint", at(10.0 * c, 10.0 * c, 0.0)}, {"endPoint", at(0.0, 10.0, 0.0)}});
  document.add("arc", {{"startPoint", at(10.0, 0.0, 20.0)}, {"midPoint", at(10.0 * c, 10.0 * c, 20.0)}, {"endPoint", at(0.0, 10.0, 20.0)}});
  document.add("throughCurves", {{"sections", {curveRef(1), curveRef(2)}}, {"bodyType", "sheet"}});
  const auto& sheet = bodyOf(document, "3");
  const auto sections = sheet.sectionCurvature(1, {0.0, 0.0, 1.0}, 5.0, 5.0, 40);
  REQUIRE(sections.size() >= 3);
  for (const auto& section : sections) {
    for (const auto& sample : section) CHECK_THAT(sample.curvature, WithinAbs(0.1, 1e-3));
  }
}

TEST_CASE("a triangular n-sided surface cuts the fill of a loop into one face per side round a centre") {
  Document document;
  document.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 20.0, 0.0)}});
  document.add("rectangle", {{"point", at(5.0, 5.0, 0.0)}, {"point2", at(15.0, 15.0, 0.0)}});
  document.add("boundedPlane", {{"section", {curveRef(1), curveRef(2)}}});
  Json loop = Json::array();
  for (const Triple& middle : {Triple{10.0, 5.0, 0.0}, Triple{15.0, 10.0, 0.0}, Triple{10.0, 15.0, 0.0}, Triple{5.0, 10.0, 0.0}}) {
    loop.push_back(onBody(edgeAt(document, "3", middle), "3"));
  }
  const auto made = document.add("nSidedSurface", {{"type", "triangular"}, {"boundary", loop}});
  REQUIRE(document.bodies().size() == 2);
  CHECK(kindOf(document, "4") == "sheet");
  auto stats = bodyOf(document, "4").stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 4);
  CHECK(stats.edges == 8);
  CHECK_THAT(stats.area, WithinRel(100.0, 1e-6));
  for (int k = 1; k <= 4; ++k) {
    CHECK(hasFace(bodyOf(document, "4"), "nSidedSurface:4:face:" + std::to_string(k)));
  }
  CHECK(dependsOn(document, made) == std::vector<std::uint32_t>{3});
  checkHistory(document);

  // Raised at its centre, tangent to the plate round the loop at G1, and smooth across the curves to the corners.
  document.update(made, {{"type", "triangular"}, {"boundary", loop}, {"continuity", "G1"}, {"center", at(10.0, 10.0, 2.0)}});
  stats = bodyOf(document, "4").stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 4);
  const auto peak = bodyOf(document, "4").nearestFace({10.0, 10.0, 2.0});
  CHECK(std::hypot(peak.point[0] - 10.0, peak.point[1] - 10.0, peak.point[2] - 2.0) < 1e-3);
  for (const Triple& near : {Triple{10.0, 5.0, 0.0}, Triple{15.0, 10.0, 0.0}, Triple{10.0, 15.0, 0.0}, Triple{5.0, 10.0, 0.0}}) {
    CAPTURE(near);
    CHECK(tilt(document, "4", near) < 1.0);
  }
  const auto one = bodyOf(document, "4").nearestFace({8.0, 7.99, 1.0});
  const auto other = bodyOf(document, "4").nearestFace({7.99, 8.0, 1.0});
  const double cosine = one.normal[0] * other.normal[0] + one.normal[1] * other.normal[1] + one.normal[2] * other.normal[2];
  CHECK(std::acos(std::min(1.0, std::abs(cosine))) * 180.0 / pi < 0.2);
  checkSound(document);

  // Trimmed: the one face of the fill.
  document.update(made, {{"boundary", loop}});
  CHECK(bodyOf(document, "4").stats().faces == 1);
  CHECK_THAT(area(document, "4"), WithinRel(100.0, 1e-6));
  CHECK(contains(refusal([&] { document.update(made, {{"type", "quilted"}, {"boundary", loop}}); }), "not quilted"));

  Document round = holedPlate();
  const std::string rim = edgeOfLength(round, "3", 8.0 * pi);
  CHECK(contains(refusal([&] { round.add("nSidedSurface", {{"type", "triangular"}, {"boundary", {onBody(rim, "3")}}}); }), "one closed edge"));
}

namespace {

// Along a side of a fill, at fractions of it: how far the fill strays from the
// side (G0) and the largest tilt of its normal from vertical (G1 to a level face).
struct AlongSide {
  double gap = 0.0;
  double tilt = 0.0;
};

AlongSide alongSide(const Document& document, const std::string& body, const Triple& from, const Triple& to) {
  AlongSide measured;
  for (const double at : {0.15, 0.35, 0.5, 0.65, 0.85}) {
    const Triple point{from[0] + at * (to[0] - from[0]), from[1] + at * (to[1] - from[1]), from[2] + at * (to[2] - from[2])};
    const auto nearest = bodyOf(document, body).nearestFace(point);
    measured.gap = std::max(measured.gap, std::hypot(nearest.point[0] - point[0], nearest.point[1] - point[1], nearest.point[2] - point[2]));
    measured.tilt = std::max(measured.tilt, std::acos(std::min(1.0, std::abs(nearest.normal[2]))) * 180.0 / pi);
  }
  return measured;
}

}  // namespace

TEST_CASE("each edge of a fill keeps its own continuity: G0 on one side leaves the plate at a slope, G1 on the others lies flat") {
  Document document;
  document.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 20.0, 0.0)}});
  document.add("rectangle", {{"point", at(5.0, 5.0, 0.0)}, {"point2", at(25.0, 15.0, 0.0)}});
  document.add("boundedPlane", {{"section", {curveRef(1), curveRef(2)}}});
  const std::array<std::array<Triple, 2>, 4> sides{{{Triple{5.0, 5.0, 0.0}, Triple{25.0, 5.0, 0.0}},
                                                    {Triple{25.0, 5.0, 0.0}, Triple{25.0, 15.0, 0.0}},
                                                    {Triple{25.0, 15.0, 0.0}, Triple{5.0, 15.0, 0.0}},
                                                    {Triple{5.0, 15.0, 0.0}, Triple{5.0, 5.0, 0.0}}}};
  Json loop = Json::array();
  for (const auto& [from, to] : sides) {
    loop.push_back(onBody(edgeAt(document, "3", {(from[0] + to[0]) / 2.0, (from[1] + to[1]) / 2.0, 0.0}), "3"));
  }
  const auto fill = document.add("fillSurface", {{"boundary", loop}, {"continuity", "G1"}, {"points", {at(15.0, 10.0, 3.0)}}});
  auto stats = bodyOf(document, "4").stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  for (const auto& [from, to] : sides) {
    const AlongSide measured = alongSide(document, "4", from, to);
    CAPTURE(from);
    CHECK(measured.gap < 1e-3);
    CHECK(measured.tilt < 1.0);
  }
  const double allG1 = stats.area;
  CHECK(allG1 > 200.0);
  checkHistory(document);

  Json mixed = loop;
  mixed[0]["continuity"] = "G0";
  document.update(fill, {{"boundary", mixed}, {"continuity", "G1"}, {"points", {at(15.0, 10.0, 3.0)}}});
  stats = bodyOf(document, "4").stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  const AlongSide loose = alongSide(document, "4", sides[0][0], sides[0][1]);
  CHECK(loose.gap < 1e-3);
  CHECK(loose.tilt > 5.0);
  for (std::size_t k = 1; k < sides.size(); ++k) {
    const AlongSide measured = alongSide(document, "4", sides[k][0], sides[k][1]);
    CAPTURE(k);
    CHECK(measured.gap < 1e-3);
    CHECK(measured.tilt < 1.0);
  }
  CHECK(std::abs(stats.area - allG1) > 1e-4 * allG1);
  const auto peak = bodyOf(document, "4").nearestFace({15.0, 10.0, 3.0});
  CHECK(std::hypot(peak.point[0] - 15.0, peak.point[1] - 10.0, peak.point[2] - 3.0) < 1e-3);
  checkSound(document);
}

TEST_CASE("constraint faces given apart from the edges: a fill of curves on a face, and of edges of a solid, made tangent to the face picked") {
  // Four lines inside the top face of the block, which no body bounds.
  Document document = block();
  const std::array<Triple, 4> corners{Triple{10.0, 5.0, height}, Triple{30.0, 5.0, height}, Triple{30.0, 20.0, height}, Triple{10.0, 20.0, height}};
  Json loop = Json::array();
  for (std::size_t k = 0; k < corners.size(); ++k) {
    const Triple& to = corners[(k + 1) % 4];
    document.add("line", {{"points", {at(corners[k][0], corners[k][1], corners[k][2]), at(to[0], to[1], to[2])}}});
    loop.push_back(curveRef(static_cast<std::uint32_t>(3 + k)));
  }
  const Json raised = Json::array({at(20.0, 12.5, height + 3.0)});
  const auto fill = document.add("fillSurface", {{"boundary", loop}, {"continuity", "G1"}, {"points", raised}});
  REQUIRE(document.body("7") != nullptr);
  const AlongSide free = alongSide(document, "7", corners[0], corners[1]);
  CHECK(free.tilt > 5.0);
  const double freeArea = area(document, "7");
  checkHistory(document);

  document.update(fill, {{"boundary", loop}, {"continuity", "G1"}, {"constraintFaces", Json::array({"extrude:2:end"})}, {"points", raised}});
  auto stats = bodyOf(document, "7").stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  for (std::size_t k = 0; k < corners.size(); ++k) {
    const AlongSide measured = alongSide(document, "7", corners[k], corners[(k + 1) % 4]);
    CAPTURE(k);
    CHECK(measured.gap < 1e-3);
    CHECK(measured.tilt < 1.0);
  }
  CHECK(stats.area > 300.0);
  CHECK(std::abs(stats.area - freeArea) > 1e-3 * freeArea);
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(fill, {{"boundary", loop}, {"continuity", "G1"}, {"constraintFaces", Json::array({"extrude:2:start"})}}); }), "holds no edge"));
  CHECK(contains(refusal([&] { document.update(fill, {{"boundary", loop}, {"constraintFaces", Json::array({"extrude:2:end"})}}); }), "holds no edge"));

  // The top edges of the solid: each joins the top and a wall, the top picked tells which the fill continues.
  Document solid = block();
  const std::array<Triple, 4> rim{Triple{0.0, 0.0, height}, Triple{width, 0.0, height}, Triple{width, depth, height}, Triple{0.0, depth, height}};
  Json top = Json::array();
  for (std::size_t k = 0; k < rim.size(); ++k) {
    const Triple& from = rim[k];
    const Triple& to = rim[(k + 1) % 4];
    top.push_back(edgeRef(edgeAt(solid, "2", {(from[0] + to[0]) / 2.0, (from[1] + to[1]) / 2.0, height})));
  }
  CHECK(contains(refusal([&] { solid.add("fillSurface", {{"boundary", top}, {"continuity", "G1"}}); }), "joins two faces"));
  solid.add("nSidedSurface", {{"boundary", top}, {"continuity", "G1"}, {"constraintFaces", Json::array({"extrude:2:end"})}, {"center", at(width / 2.0, depth / 2.0, height + 4.0)}});
  stats = bodyOf(solid, "3").stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  for (std::size_t k = 0; k < rim.size(); ++k) {
    const AlongSide measured = alongSide(solid, "3", rim[k], rim[(k + 1) % 4]);
    CAPTURE(k);
    CHECK(measured.gap < 1e-3);
    CHECK(measured.tilt < 1.0);
  }
  CHECK(stats.area > width * depth);
  checkSound(solid);
}

namespace {

// The normal curvature of a body at a point of it, averaged over four
// directions of its tangent plane, from the heights of points `step` away.
double curvatureAt(const Document& document, const std::string& body, const Triple& point, double step = 0.5) {
  const auto centre = bodyOf(document, body).nearestFace(point);
  const auto& n = centre.normal;
  const Triple helper = std::abs(n[2]) < 0.9 ? Triple{0.0, 0.0, 1.0} : Triple{1.0, 0.0, 0.0};
  Triple u{n[1] * helper[2] - n[2] * helper[1], n[2] * helper[0] - n[0] * helper[2], n[0] * helper[1] - n[1] * helper[0]};
  const double length = std::hypot(u[0], u[1], u[2]);
  for (double& c : u) {
    c /= length;
  }
  const Triple v{n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]};
  double sum = 0.0;
  for (const double angle : {0.0, pi / 4.0, pi / 2.0, 3.0 * pi / 4.0}) {
    for (const double sign : {1.0, -1.0}) {
      Triple probe;
      for (int k = 0; k < 3; ++k) {
        probe[k] = centre.point[k] + sign * step * (std::cos(angle) * u[k] + std::sin(angle) * v[k]);
      }
      const auto near = bodyOf(document, body).nearestFace(probe);
      double height = 0.0;
      double across = 0.0;
      for (int k = 0; k < 3; ++k) {
        height += (near.point[k] - centre.point[k]) * n[k];
      }
      for (int k = 0; k < 3; ++k) {
        const double d = near.point[k] - centre.point[k] - height * n[k];
        across += d * d;
      }
      sum += 2.0 * height / across;
    }
  }
  return sum / 8.0;
}

double offPoint(const Document& document, const std::string& body, const Triple& point) {
  const auto nearest = bodyOf(document, body).nearestFace(point);
  return std::hypot(nearest.point[0] - point[0], nearest.point[1] - point[1], nearest.point[2] - point[2]);
}

}  // namespace

TEST_CASE("the shape controls of an n-sided surface flatten, sharpen, tilt and move its centre, the sides kept tangent") {
  Document document;
  document.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 20.0, 0.0)}});
  document.add("rectangle", {{"point", at(5.0, 5.0, 0.0)}, {"point2", at(25.0, 15.0, 0.0)}});
  document.add("boundedPlane", {{"section", {curveRef(1), curveRef(2)}}});
  const std::array<std::array<Triple, 2>, 4> sides{{{Triple{5.0, 5.0, 0.0}, Triple{25.0, 5.0, 0.0}},
                                                    {Triple{25.0, 5.0, 0.0}, Triple{25.0, 15.0, 0.0}},
                                                    {Triple{25.0, 15.0, 0.0}, Triple{5.0, 15.0, 0.0}},
                                                    {Triple{5.0, 15.0, 0.0}, Triple{5.0, 5.0, 0.0}}}};
  Json loop = Json::array();
  for (const auto& [from, to] : sides) {
    loop.push_back(onBody(edgeAt(document, "3", {(from[0] + to[0]) / 2.0, (from[1] + to[1]) / 2.0, 0.0}), "3"));
  }
  const Triple top{15.0, 10.0, 3.0};
  const Json plain = {{"type", "triangular"}, {"boundary", loop}, {"continuity", "G1"}, {"center", at(top[0], top[1], top[2])}};
  const auto made = document.add("nSidedSurface", plain);
  const auto before = bodyOf(document, "4").stats();
  REQUIRE(before.valid);
  const double bent = curvatureAt(document, "4", top);
  CHECK(std::abs(bent) > 0.05);
  const double reach = std::sqrt(before.area / pi);

  const auto checkShape = [&](const Json& params, int faces, int edges) {
    document.update(made, params);
    const auto stats = bodyOf(document, "4").stats();
    CHECK(stats.valid);
    CHECK(stats.faces == faces);
    CHECK(stats.edges == edges);
    for (const auto& [from, to] : sides) {
      const AlongSide measured = alongSide(document, "4", from, to);
      CAPTURE(from);
      CHECK(measured.gap < 1e-3);
      CHECK(measured.tilt < 1.0);
    }
    return stats.area;
  };
  const auto with = [&](const Json& extra) {
    Json params = plain;
    params.update(extra);
    return params;
  };

  // Defaults leave the surface as it was without the controls.
  CHECK_THAT(checkShape(with({{"centerControl", "position"}, {"centerX", 50}, {"centerY", 50}, {"centerZ", 50}, {"centerFlat", 50}}), 4, 8),
             WithinRel(before.area, 1e-9));

  // Center Flat at 100: no curvature left at the centre, which stays where it was; at 0, three times as sharp.
  const double flatArea = checkShape(with({{"centerFlat", 100}}), 4, 8);
  CHECK(offPoint(document, "4", top) < 1e-3);
  CHECK(std::abs(curvatureAt(document, "4", top)) < 0.2 * std::abs(bent));
  CHECK(std::abs(flatArea - before.area) > 1e-4 * before.area);
  checkShape(with({{"centerFlat", 0}}), 4, 8);
  CHECK(offPoint(document, "4", top) < 1e-3);
  CHECK(std::abs(curvatureAt(document, "4", top)) > 2.0 * std::abs(bent));

  // Tilting: the normal at the centre turns by 45 degrees at X 100, by 22.5 at Y 25; the centre is kept.
  checkShape(with({{"centerControl", "tilting"}, {"centerX", 100}}), 4, 8);
  CHECK(offPoint(document, "4", top) < 1e-3);
  CHECK_THAT(tilt(document, "4", top), WithinAbs(45.0, 0.5));
  checkShape(with({{"centerControl", "tilting"}, {"centerY", 25}}), 4, 8);
  CHECK(offPoint(document, "4", top) < 1e-3);
  CHECK_THAT(tilt(document, "4", top), WithinAbs(22.5, 0.5));

  // Position: Z 100 lifts the centre by half the radius of a disc of its area; X 100 moves it that far toward the first corner.
  checkShape(with({{"centerZ", 100}}), 4, 8);
  CHECK(offPoint(document, "4", {top[0], top[1], top[2] + 0.5 * reach}) < 1e-3);
  CHECK(offPoint(document, "4", top) > 0.1);
  checkShape(with({{"centerX", 100}}), 4, 8);
  double nearest = 1e9;
  for (const Triple& corner : {Triple{5.0, 5.0, 0.0}, Triple{25.0, 5.0, 0.0}}) {
    const double run = std::hypot(corner[0] - top[0], corner[1] - top[1]);
    const Triple moved{top[0] + 0.5 * reach * (corner[0] - top[0]) / run, top[1] + 0.5 * reach * (corner[1] - top[1]) / run, top[2]};
    nearest = std::min(nearest, offPoint(document, "4", moved));
  }
  CHECK(nearest < 1e-3);

  // Trimmed: Center Flat moves the one face up or down along its normal.
  const Json trimmed = {{"boundary", loop}, {"continuity", "G1"}, {"center", at(top[0], top[1], top[2])}};
  Json up = trimmed;
  up["centerFlat"] = 100;
  checkShape(up, 1, 4);
  CHECK(offPoint(document, "4", {top[0], top[1], top[2] + 0.5 * reach}) < 1e-3);
  Json down = trimmed;
  down["centerFlat"] = 0;
  checkShape(down, 1, 4);
  CHECK(offPoint(document, "4", {top[0], top[1], top[2] - 0.5 * reach}) < 1e-3);
  checkSound(document);

  CHECK(contains(refusal([&] { document.update(made, with({{"centerFlat", 150}})); }), "slider of 0 to 100"));
  CHECK(contains(refusal([&] { document.update(made, with({{"centerControl", "spin"}})); }), "position or tilting"));
}
