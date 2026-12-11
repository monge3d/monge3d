// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

using namespace support;

namespace {

double norm(const Triple& v) { return std::sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); }

// Every point of an offset curve is at the distance asked from the curve it is offset from.
void checkParallel(const Document& document, std::uint32_t offset, std::uint32_t source, double distance) {
  const kernel::Curve& moved = curveOf(document, offset);
  const kernel::Curve& original = curveOf(document, source);
  for (std::uint32_t edge = 1; edge <= moved.edgeNames().size(); ++edge) {
    for (int sample = 0; sample <= 20; ++sample) {
      const auto place = moved.edgePlaceAtParameter(edge, sample / 20.0);
      CHECK_THAT(original.nearestTo(place.point).distance, WithinAbs(distance, 1e-6));
    }
  }
}

}  // namespace

TEST_CASE("a sketch on the cap of an extrusion keeps its face when a second region is added to the section") {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 60.0, 20.0));
  document.add("extrude", {{"sketch", 1}, {"end", 5.0}});
  Json boss = rectangle(faceRef("extrude:2:end"), 5.0, 5.0, 15.0, 15.0);
  document.add("sketch", boss);
  document.add("extrude", {{"sketch", 3}, {"end", 3.0}, {"boolean", "unite"}});
  document.add("sketch", circle(faceRef("extrude:4:end"), 10.0, 10.0, 2.0));
  document.add("extrude", {{"sketch", 5}, {"end", -1.0}, {"boolean", "subtract"}});
  const double before = 6000.0 + 300.0 - 4.0 * pi;
  CHECK_THAT(volume(document), WithinRel(before, 1e-9));
  checkPoint(faceCentre(document, "extrude:4:end"), {10.0, 10.0, 8.0}, 1e-6);

  // A second boss is drawn in the same sketch: the first keeps the name of its cap, and what stands on it stays.
  addRectangle(boss, 21, 30.0, 5.0, 40.0, 15.0);
  document.update(3, boss);
  CHECK(errorOf(document, 5).empty());
  CHECK(errorOf(document, 6).empty());
  CHECK_THAT(volume(document), WithinRel(before + 300.0, 1e-9));
  checkPoint(faceCentre(document, "extrude:4:end"), {10.0, 10.0, 8.0}, 1e-6);
  checkPoint(faceCentre(document, "extrude:4:end:loop:31"), {35.0, 10.0, 8.0});
  CHECK(document.solid()->stats().faces == 6 + 5 + 5 + 2);
  checkSound(document);

  // The same on bodies of their own: the cap of the first region keeps its name on the first body.
  Document apart;
  Json section = rectangle(datum("XY"), 0.0, 0.0, 20.0, 10.0);
  apart.add("sketch", section);
  apart.add("extrude", {{"sketch", 1}, {"end", 5.0}});
  apart.add("sketch", circle(faceRef("extrude:2:end"), 5.0, 5.0, 2.0));
  apart.add("extrude", {{"sketch", 3}, {"end", 3.0}, {"boolean", "unite"}});
  addRectangle(section, 21, 30.0, 0.0, 35.0, 10.0);
  apart.update(1, section);
  REQUIRE(apart.bodies().size() == 2);
  CHECK(errorOf(apart, 3).empty());
  CHECK(errorOf(apart, 4).empty());
  CHECK_THAT(volume(apart, "2"), WithinRel(1000.0 + 12.0 * pi, 1e-9));
  CHECK(hasFace(bodyOf(apart, "2:loop:31"), "extrude:2:end:loop:31"));
  CHECK(hasFace(bodyOf(apart, "2:loop:31"), "extrude:2:start:loop:31"));
  checkSound(apart);
  // Undone, the single region is back with the same cap.
  apart.undo();
  CHECK(apart.bodies().size() == 1);
  CHECK(hasFace(apart, "extrude:2:end"));
}

TEST_CASE("a mirrored feature is rebuilt on the mirrored side: its limits are solved there") {
  // A block 20 high whose half beyond x = 20 is raised to 30.
  Document document = block();
  document.add("sketch", rectangle(datum("XY"), 20.0, 0.0, 40.0, 25.0));
  document.add("extrude", {{"sketch", 3}, {"start", 20.0}, {"end", 30.0}, {"boolean", "unite"}});
  const double stepped = blockVolume + 20.0 * 25.0 * 10.0;
  CHECK_THAT(volume(document), WithinRel(stepped, 1e-9));
  document.add("sketch", points(datum("XY"), {{5.0, 12.5}}));
  document.add("hole", {{"sketch", 5}, {"diameter", 4.0}, {"depthLimit", "throughBody"}});
  CHECK_THAT(volume(document), WithinRel(stepped - 4.0 * pi * 20.0, 1e-9));
  document.add("datumPlane", {{"type", "yczc"}, {"distance", 20.0}});
  document.add("mirrorFeature", {{"features", {6}}, {"plane", featureRef(7)}});
  // The copy goes through the 30 of the high side; the reflected tool, 21 long, would leave a blind hole there.
  CHECK_THAT(volume(document), WithinRel(stepped - 4.0 * pi * 20.0 - 4.0 * pi * 30.0, 1e-9));
  CHECK(infoOf(document, 8)["rebuilt"] == Json::array({6}));
  CHECK(hasFace(document, "mirror:8:hole:6:1:wall"));
  CHECK(document.solid()->stats().faces == 10);
  checkPoint(faceCentre(document, "mirror:8:hole:6:1:wall"), {35.0, 12.5, 15.0}, 1e-6);
  checkSound(document);

  // A boss dropped until it lands: 30 long on the low side, 20 on the high side.
  document.add("datumPlane", {{"type", "xcyc"}, {"distance", 50.0}});
  document.add("sketch", circle(featureRef(9), 12.0, 5.0, 2.0));
  document.add("extrude", {{"sketch", 10}, {"direction", "reversed"}, {"end", {{"type", "untilNext"}}}, {"boolean", "unite"}});
  const double pinned = stepped - 4.0 * pi * 50.0 + 4.0 * pi * 30.0;
  CHECK_THAT(volume(document), WithinRel(pinned, 1e-9));
  document.add("mirrorFeature", {{"features", {11}}, {"plane", featureRef(7)}});
  CHECK_THAT(volume(document), WithinRel(pinned + 4.0 * pi * 20.0, 1e-9));
  // The copy ends on the high face instead of running into it.
  CHECK(document.solid()->stats().faces == 14);
  checkSound(document);

  // The step is lowered: both copies follow on their own side.
  document.update(4, {{"sketch", 3}, {"start", 20.0}, {"end", 26.0}, {"boolean", "unite"}});
  const double lower = blockVolume + 20.0 * 25.0 * 6.0;
  CHECK_THAT(volume(document), WithinRel(lower - 4.0 * pi * 46.0 + 4.0 * pi * 30.0 + 4.0 * pi * 24.0, 1e-9));
  document.undo();
  CHECK_THAT(volume(document), WithinRel(pinned + 4.0 * pi * 20.0, 1e-9));

  // A mirrored pattern has no parameters to rebuild from: its instances are reflected.
  Document repeated = block();
  repeated.add("sketch", points(faceRef("extrude:2:end"), {{5.0, 5.0}}));
  repeated.add("hole", {{"sketch", 3}, {"diameter", 2.0}, {"depthLimit", "value"}, {"depth", 5.0}, {"tipAngle", 0.0}});
  repeated.add("pattern", {{"features", {4}}, {"layout", "linear"},
                           {"direction1", {{"direction", axisDatum("Y")}, {"count", 2}, {"pitch", 10.0}}}});
  repeated.add("datumPlane", {{"type", "yczc"}, {"distance", 20.0}});
  repeated.add("mirrorFeature", {{"features", {4, 5}}, {"plane", featureRef(6)}});
  CHECK_THAT(volume(repeated), WithinRel(blockVolume - 4.0 * pi * 5.0, 1e-9));
  CHECK(infoOf(repeated, 7)["rebuilt"] == Json::array({4}));
  checkSound(repeated);

  // Where the mirrored side has no body, the refusal says so.
  CHECK(contains(refusal([&] { document.add("mirrorFeature", {{"features", {6}}, {"plane", faceRef("extrude:2:side:12")}}); }),
                 "the copy cannot be built: on the mirrored side"));
}

TEST_CASE("a spline is offset to its parallel curve, in one piece, to the right of an open curve and outwards for a loop") {
  Document document;
  document.add("spline", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 5.0, 0.0), at(20.0, 0.0, 0.0), at(30.0, 5.0, 0.0)}}});
  document.add("offsetCurve", {{"curve", curveRef(1)}, {"distance", 1.0}});
  CHECK(curveOf(document, 2).edgeNames() == std::vector<std::string>{"curve:1:spline"});
  checkParallel(document, 2, 1, 1.0);
  const auto start = curveOf(document, 1).edgePlaceAtParameter(1, 0.0);
  const Triple right{start.tangent[1], -start.tangent[0], 0.0};
  checkPoint(triple(infoOf(document, 2)["start"]), {start.point[0] + right[0], start.point[1] + right[1], 0.0}, 1e-7);
  document.add("offsetCurve", {{"curve", curveRef(1)}, {"distance", -1.0}});
  checkPoint(triple(infoOf(document, 3)["start"]), {start.point[0] - right[0], start.point[1] - right[1], 0.0}, 1e-7);
  checkParallel(document, 3, 1, 1.0);
  // Reversed is the other side.
  document.add("offsetCurve", {{"curve", curveRef(1)}, {"distance", 1.0}, {"reverse", true}});
  checkPoint(triple(infoOf(document, 4)["start"]), triple(infoOf(document, 3)["start"]), 1e-9);

  // The spline is redrawn: its offsets follow. Suppressed, they say what they lost.
  document.update(1, {{"points", {at(0.0, 0.0, 0.0), at(10.0, 8.0, 0.0), at(20.0, 0.0, 0.0), at(30.0, 8.0, 0.0)}}});
  CHECK(errorOf(document, 2).empty());
  checkParallel(document, 2, 1, 1.0);
  checkSound(document);
  document.setSuppressed(1, true);
  CHECK(contains(errorOf(document, 2), "missing or suppressed"));
  document.setSuppressed(1, false);
  CHECK(errorOf(document, 2).empty());
  // Where the spline bends more tightly than the distance, the parallel curve would fold.
  CHECK(contains(refusal([&] { document.add("offsetCurve", {{"curve", curveRef(1)}, {"distance", 40.0}}); }), "fold back on itself"));
  CHECK(contains(refusal([&] { document.add("offsetCurve", {{"curve", curveRef(1)}, {"distance", -40.0}}); }), "fold back on itself"));
}

TEST_CASE("a closed spline is offset outwards, and its offset is a section like any other") {
  Document document;
  const Json oval = {{"points", {at(12.0, 0.0, 0.0), at(0.0, 8.0, 0.0), at(-12.0, 0.0, 0.0), at(0.0, -8.0, 0.0)}}, {"closed", true}};
  document.add("spline", oval);
  const double around = lengthOf(document, 1);
  document.add("offsetCurve", {{"curve", curveRef(1)}, {"distance", 2.0}});
  // The parallel of a convex loop is longer by the distance times a full turn.
  CHECK_THAT(lengthOf(document, 2), WithinRel(around + 4.0 * pi, 1e-7));
  CHECK(infoOf(document, 2)["closed"] == true);
  checkParallel(document, 2, 1, 2.0);
  CHECK(norm(curveOf(document, 2).edgePlaceAtParameter(1, 0.3).point) > norm(curveOf(document, 1).edgePlaceAtParameter(1, 0.3).point));
  document.add("offsetCurve", {{"curve", curveRef(1)}, {"distance", -2.0}});
  CHECK_THAT(lengthOf(document, 3), WithinRel(around - 4.0 * pi, 1e-7));

  // Drawn the other way round, outwards is still outwards.
  Document turned;
  turned.add("spline", {{"points", {at(12.0, 0.0, 0.0), at(0.0, -8.0, 0.0), at(-12.0, 0.0, 0.0), at(0.0, 8.0, 0.0)}}, {"closed", true}});
  turned.add("offsetCurve", {{"curve", curveRef(1)}, {"distance", 2.0}});
  CHECK_THAT(lengthOf(turned, 2), WithinRel(around + 4.0 * pi, 1e-7));

  // Extruded, the offset loop encloses the area of the loop, plus its length times the distance, plus a disc.
  document.add("extrude", {{"section", curveRef(1)}, {"end", 1.0}});
  document.add("extrude", {{"section", curveRef(2)}, {"end", 1.0}, {"boolean", "none"}});
  double area = 0.0;
  constexpr int samples = 20000;
  for (int k = 0; k < samples; ++k) {
    const auto a = curveOf(document, 1).edgePlaceAtParameter(1, static_cast<double>(k) / samples).point;
    const auto b = curveOf(document, 1).edgePlaceAtParameter(1, static_cast<double>(k + 1) / samples).point;
    area += (a[0] * b[1] - b[0] * a[1]) / 2.0;
  }
  area = std::abs(area);
  CHECK_THAT(volume(document, "4"), WithinRel(area, 1e-6));
  CHECK_THAT(volume(document, "5"), WithinRel(area + around * 2.0 + 4.0 * pi, 1e-6));
  CHECK(hasFace(bodyOf(document, "5"), "extrude:5:side:curve:2:curve:1:spline"));
  CHECK(bodyOf(document, "5").stats().faces == 3);
  checkSound(document);
  CHECK(contains(refusal([&] { document.add("offsetCurve", {{"curve", curveRef(1)}, {"distance", -9.0}}); }), "fold back on itself"));
}

TEST_CASE("a chain of lines, arcs and splines is offset together, cut at its inside corners") {
  Document document;
  // A line, then a spline that leaves it tangentially, then an arc the spline runs into tangentially.
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  document.add("spline", {{"points", {at(10.0, 0.0, 0.0), at(20.0, 4.0, 0.0), at(30.0, 4.0, 0.0)}},
                          {"startTangent", at(1.0, 0.0, 0.0)}, {"endTangent", at(1.0, 0.0, 0.0)}});
  document.add("arc", {{"type", "centre"}, {"center", at(30.0, 9.0, 0.0)}, {"startPoint", at(30.0, 4.0, 0.0)}, {"endPoint", at(35.0, 9.0, 0.0)}});
  document.add("offsetCurve", {{"curve", {curveRef(1), curveRef(2), curveRef(3)}}, {"distance", 1.0}, {"plane", datum("XY")}});
  CHECK(errorOf(document, 4).empty());
  CHECK(curveOf(document, 4).edgeNames() == std::vector<std::string>{"curve:1:line", "curve:2:spline", "curve:3:arc"});
  CHECK(curveOf(document, 4).chained());
  CHECK(curveOf(document, 4).vertexNames().size() == 4);
  checkPoint(triple(infoOf(document, 4)["start"]), {0.0, -1.0, 0.0});
  checkPoint(triple(infoOf(document, 4)["end"]), {36.0, 9.0, 0.0});
  // The line keeps its length, the arc grows with its radius, and both stay what they were.
  CHECK(curveOf(document, 4).edgeGeometry(1).kind == kernel::EdgeGeometry::Kind::Line);
  CHECK_THAT(curveOf(document, 4).edgeGeometry(1).length, WithinRel(10.0, 1e-9));
  CHECK(curveOf(document, 4).edgeGeometry(3).kind == kernel::EdgeGeometry::Kind::Circle);
  CHECK_THAT(curveOf(document, 4).edgeGeometry(3).radius, WithinRel(6.0, 1e-9));
  CHECK_THAT(curveOf(document, 4).edgeGeometry(3).length, WithinRel(3.0 * pi, 1e-9));
  document.add("offsetCurve", {{"curve", {curveRef(1), curveRef(2), curveRef(3)}}, {"distance", -1.0}, {"plane", datum("XY")}});
  checkPoint(triple(infoOf(document, 5)["end"]), {34.0, 9.0, 0.0});
  CHECK(curveOf(document, 5).chained());

  // A corner between a line and a spline: inside it the two offsets are cut where they cross.
  Document corner;
  corner.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  corner.add("spline", {{"points", {at(10.0, 0.0, 0.0), at(8.0, 5.0, 0.0), at(10.0, 10.0, 0.0)}}});
  corner.add("offsetCurve", {{"curve", {curveRef(1), curveRef(2)}}, {"distance", -1.0}, {"plane", datum("XY")}});
  CHECK(curveOf(corner, 3).chained());
  CHECK(curveOf(corner, 3).vertexNames().size() == 3);
  const auto line = curveOf(corner, 3).edgeGeometry(1);
  checkPoint(line.start, {0.0, 1.0, 0.0});
  CHECK(line.end[0] < 10.0);
  CHECK(line.end[0] > 8.0);
  CHECK_THAT(line.end[1], WithinAbs(1.0, 1e-9));
  CHECK_THAT(curveOf(corner, 2).nearestTo(line.end).distance, WithinAbs(1.0, 1e-6));
  CHECK(lengthOf(corner, 3) < lengthOf(corner, 1) + lengthOf(corner, 2));
  // Outside it the spline would have to be prolonged, which nothing defines.
  CHECK(contains(refusal([&] { corner.add("offsetCurve", {{"curve", {curveRef(1), curveRef(2)}}, {"distance", 1.0}, {"plane", datum("XY")}}); }),
                 "a spline cannot be extended"));
  // The spline is redrawn to leave the line tangentially: the corner is gone and the offset is whole.
  corner.update(2, {{"points", {at(10.0, 0.0, 0.0), at(15.0, 2.0, 0.0), at(20.0, 6.0, 0.0)}}, {"startTangent", at(1.0, 0.0, 0.0)}});
  CHECK(errorOf(corner, 3).empty());
  CHECK_THAT(curveOf(corner, 3).edgeGeometry(1).length, WithinRel(10.0, 1e-9));
  checkSound(corner);
}

TEST_CASE("a region given by a point alone is the one the point lies in, a plate with a hole included") {
  Document document;
  Json sketch = rectangle(datum("XY"), 0.0, 0.0, 40.0, 25.0);
  sketch["entities"].push_back(point(5, 20.0, 12.5));
  sketch["entities"].push_back({{"id", 20}, {"type", "circle"}, {"center", 5}, {"radius", 5.0}});
  document.add("sketch", sketch);
  const Json regions = document.regions(1, Json());
  REQUIRE(regions.size() == 2);
  const auto under = [](double x, double y) { return Json{{"sketch", 1}, {"regions", {{{"point", {x, y}}}}}, {"end", 10.0}}; };
  // A point in the plate: the plate with its hole, not the disc.
  document.add("extrude", under(5.0, 5.0));
  CHECK_THAT(volume(document), WithinRel((1000.0 - 25.0 * pi) * 10.0, 1e-9));
  CHECK(document.solid()->stats().faces == 7);
  // Near the hole on every side, and in the disc.
  for (const auto& at : std::vector<std::array<double, 2>>{{26.0, 12.5}, {14.0, 12.5}, {20.0, 18.5}, {20.0, 6.5}, {39.0, 24.0}}) {
    INFO(at[0] << ", " << at[1]);
    document.update(2, under(at[0], at[1]));
    CHECK_THAT(volume(document), WithinRel((1000.0 - 25.0 * pi) * 10.0, 1e-9));
  }
  for (const auto& at : std::vector<std::array<double, 2>>{{20.0, 12.5}, {24.0, 12.5}, {20.0, 9.0}}) {
    INFO(at[0] << ", " << at[1]);
    document.update(2, under(at[0], at[1]));
    CHECK_THAT(volume(document), WithinRel(250.0 * pi, 1e-9));
  }
  // With the curves of the region and the point together, and on a sketch that is not on the XY plane.
  document.update(2, {{"sketch", 1}, {"regions", {{{"curves", {11, 12, 13, 14, 20}}, {"point", {5.0, 5.0}}}}}, {"end", 10.0}});
  CHECK_THAT(volume(document), WithinRel((1000.0 - 25.0 * pi) * 10.0, 1e-9));
  Document turned;
  Json upright = rectangle(datum("XZ"), 0.0, 0.0, 40.0, 25.0);
  upright["entities"].push_back(point(5, 20.0, 12.5));
  upright["entities"].push_back({{"id", 20}, {"type", "circle"}, {"center", 5}, {"radius", 5.0}});
  turned.add("sketch", upright);
  turned.add("extrude", under(5.0, 5.0));
  CHECK_THAT(volume(turned), WithinRel((1000.0 - 25.0 * pi) * 10.0, 1e-9));
  turned.update(2, under(20.0, 12.5));
  CHECK_THAT(volume(turned), WithinRel(250.0 * pi, 1e-9));
  CHECK(contains(refusal([&] { turned.update(2, under(100.0, 100.0)); }), "no region of the sketch lies under the point"));
  checkSound(turned);
}
