// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "modeling_support.hpp"

using namespace support;

namespace {

using Triple = std::array<double, 3>;

const double root5 = std::sqrt(5.0);

// Sketch 1 on XZ and extrusion 2: a wedge under the line from (40, 0, 0) to
// (0, 0, 20), from y = 0 to y = -25. Lines 11 (bottom), 12 (slope), 13 (back).
Document wedge() {
  Document document;
  Json sketch = emptySketch(datum("XZ"));
  sketch["entities"] = {point(1, 0.0, 0.0), point(2, 40.0, 0.0), point(3, 0.0, 20.0), line(11, 1, 2), line(12, 2, 3),
                        line(13, 3, 1)};
  document.add("sketch", sketch);
  document.add("extrude", {{"sketch", 1}, {"end", 25.0}});
  return document;
}

Triple triple(const Json& value) { return value.get<Triple>(); }

void checkFrame(const Json& frame, const Triple& origin, const Triple& x, const Triple& y, const Triple& normal) {
  INFO(frame.dump());
  checkPoint(triple(frame["origin"]), origin);
  checkPoint(triple(frame["x"]), x);
  checkPoint(triple(frame["y"]), y);
  checkPoint(triple(frame["normal"]), normal);
}

Json withOptions(Json plane, const Json& options) {
  plane.update(options);
  return plane;
}

Json orientation(const char* axis, Json reference, bool reverse = false) {
  Json result = {{"axis", axis}, {"reference", std::move(reference)}};
  if (reverse) {
    result["reverse"] = true;
  }
  return {{"orientation", std::move(result)}};
}

Json edgeRef(const std::string& name) { return {{"type", "edge"}, {"name", name}}; }
Json vertexRef(const std::string& name) { return {{"type", "vertex"}, {"name", name}}; }
Json axisDatum(const char* name) { return {{"type", "datum"}, {"name", name}}; }

kernel::EdgeGeometry edgeNamed(const Document& document, const std::string& name) {
  const kernel::Solid& solid = bodyOf(document, "2");
  const auto id = solid.edgeByName(name);
  REQUIRE(id.has_value());
  return solid.edgeGeometry(id.value_or(0));
}

Triple cross(const Triple& a, const Triple& b) {
  return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]};
}
double dot(const Triple& a, const Triple& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

}  // namespace

TEST_CASE("the frame of a sketch on an inclined face is turned by a reference and moved to an origin") {
  const Document document = wedge();
  CHECK_THAT(volume(document), WithinRel(10000.0, 1e-9));
  const Json slope = faceRef("extrude:2:side:12");
  const Triple normal{1.0 / root5, 0.0, 2.0 / root5};
  const Triple up{-2.0 / root5, 0.0, 1.0 / root5};
  const Triple down{2.0 / root5, 0.0, -1.0 / root5};
  const auto frame = [&](const Json& options) { return document.resolvePlane(withOptions(slope, options))["frame"]; };

  // Without options: the world origin projected, y up the slope.
  checkFrame(frame(Json::object()), {8.0, 0.0, 16.0}, {0.0, 1.0, 0.0}, up, normal);
  checkFrame(frame({{"reverse", true}}), {8.0, 0.0, 16.0}, {0.0, -1.0, 0.0}, up, {-1.0 / root5, 0.0, -2.0 / root5});

  // A line gives its direction projected onto the plane.
  checkFrame(frame(orientation("horizontal", axisDatum("X"))), {8.0, 0.0, 16.0}, down, {0.0, 1.0, 0.0}, normal);
  checkFrame(frame(orientation("vertical", axisDatum("Y"))), {8.0, 0.0, 16.0}, down, {0.0, 1.0, 0.0}, normal);
  checkFrame(frame(orientation("vertical", axisDatum("Y"), true)), {8.0, 0.0, 16.0}, up, {0.0, -1.0, 0.0}, normal);
  checkFrame(frame(orientation("vertical", {{"type", "datum"}, {"name", "Y"}, {"reverse", true}})), {8.0, 0.0, 16.0}, up,
             {0.0, -1.0, 0.0}, normal);

  // A plane gives the line along which it meets the plane of the sketch.
  checkFrame(frame(orientation("horizontal", datum("XY"))), {8.0, 0.0, 16.0}, {0.0, -1.0, 0.0}, down, normal);

  // An edge of the body: the edge that runs up the slope along the start cap.
  const std::string rising = "edge(extrude:2:side:12|extrude:2:start)";
  const Triple along = edgeNamed(document, rising).direction;
  CHECK_THAT(std::abs(dot(along, up)), WithinAbs(1.0, 1e-9));
  checkFrame(frame(orientation("horizontal", edgeRef(rising))), {8.0, 0.0, 16.0}, along, cross(normal, along), normal);
  checkFrame(frame(orientation("horizontal", edgeRef(rising), true)), {8.0, 0.0, 16.0}, {-along[0], -along[1], -along[2]},
             cross(along, normal), normal);

  // An origin: coordinates, projected onto the plane when they are off it, a vertex, the middle of an edge.
  checkFrame(frame({{"origin", {40.0, -10.0, 0.0}}}), {40.0, -10.0, 0.0}, {0.0, 1.0, 0.0}, up, normal);
  checkFrame(frame({{"origin", {40.0 + 3.0 / root5, -10.0, 6.0 / root5}}}), {40.0, -10.0, 0.0}, {0.0, 1.0, 0.0}, up, normal);
  const std::string corner = "vertex(extrude:2:end|extrude:2:side:11|extrude:2:side:12)";
  checkFrame(frame({{"origin", vertexRef(corner)}}), {40.0, -25.0, 0.0}, {0.0, 1.0, 0.0}, up, normal);
  Json middle = edgeRef(rising);
  middle["at"] = "middle";
  Json all = orientation("horizontal", axisDatum("X"));
  all["origin"] = middle;
  all["reverse"] = true;
  checkFrame(frame(all), {20.0, 0.0, 10.0}, down, {0.0, -1.0, 0.0}, {-1.0 / root5, 0.0, -2.0 / root5});
}

TEST_CASE("the frame of a sketch takes its options on a horizontal face, a vertical face and a datum plane") {
  Document document = block();
  document.add("datumCsys", {{"translation", {5.0, 6.0, 7.0}}});
  const auto frame = [&](const Json& plane, const Json& options) {
    return document.resolvePlane(withOptions(plane, options))["frame"];
  };
  const Json top = faceRef("extrude:2:end");
  checkFrame(frame(top, Json::object()), {0.0, 0.0, 20.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0});
  checkFrame(frame(top, orientation("horizontal", axisDatum("Y"))), {0.0, 0.0, 20.0}, {0.0, 1.0, 0.0}, {-1.0, 0.0, 0.0},
             {0.0, 0.0, 1.0});
  Json turned = orientation("vertical", axisDatum("X"));
  turned["reverse"] = true;
  turned["origin"] = vertexRef("vertex(extrude:2:end|extrude:2:side:12|extrude:2:side:13)");
  checkFrame(frame(top, turned), {40.0, 25.0, 20.0}, {0.0, 1.0, 0.0}, {1.0, 0.0, 0.0}, {0.0, 0.0, -1.0});

  const Json right = faceRef("extrude:2:side:12");
  checkFrame(frame(right, Json::object()), {40.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0}, {1.0, 0.0, 0.0});
  checkFrame(frame(right, orientation("horizontal", datum("XY"))), {40.0, 0.0, 0.0}, {0.0, -1.0, 0.0}, {0.0, 0.0, -1.0},
             {1.0, 0.0, 0.0});
  checkFrame(frame(right, orientation("vertical", edgeRef("edge(extrude:2:end|extrude:2:side:12)"))), {40.0, 0.0, 0.0},
             cross(edgeNamed(document, "edge(extrude:2:end|extrude:2:side:12)").direction, {1.0, 0.0, 0.0}),
             edgeNamed(document, "edge(extrude:2:end|extrude:2:side:12)").direction, {1.0, 0.0, 0.0});

  // The origin of a datum coordinate system, projected onto the datum plane.
  checkFrame(frame(datum("XY"), {{"origin", featureRef(3)}}), {5.0, 6.0, 0.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0});
  checkFrame(frame(datum("XY"), orientation("horizontal", {{"type", "feature"}, {"id", 3}, {"axis", "Y"}})), {0.0, 0.0, 0.0},
             {0.0, 1.0, 0.0}, {-1.0, 0.0, 0.0}, {0.0, 0.0, 1.0});

  CHECK(contains(refusal([&] { frame(top, orientation("horizontal", axisDatum("Z"))); }), "perpendicular to the plane of the sketch"));
  CHECK(contains(refusal([&] { frame(top, orientation("vertical", datum("XY"))); }), "parallel to the plane of the sketch"));
  CHECK(contains(refusal([&] { frame(top, orientation("diagonal", axisDatum("X"))); }), "horizontal or its vertical"));
  CHECK(contains(refusal([&] { frame(top, {{"origin", vertexRef("vertex(nowhere)")}}); }), "the origin of the sketch is lost"));
}

TEST_CASE("the origin and the reference of a sketch follow the body, and say what they lost") {
  Document document = block();
  Json pocket = circle(faceRef("extrude:2:end"), -10.0, -10.0, 3.0);
  pocket["plane"]["origin"] = vertexRef("vertex(extrude:2:end|extrude:2:side:12|extrude:2:side:13)");
  document.add("sketch", pocket);
  document.add("extrude", {{"sketch", 3}, {"end", -5.0}, {"boolean", "subtract"}});
  checkPoint(triple(infoOf(document, 3)["frame"]["origin"]), {40.0, 25.0, 20.0});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 9.0 * 5.0, 1e-9));
  checkPoint(faceCentre(document, "extrude:4:end"), {30.0, 15.0, 15.0});

  // The block grows: the corner moves and the pocket with it.
  document.update(1, rectangle(datum("XY"), 0.0, 0.0, 60.0, 35.0));
  CHECK(errorOf(document, 3).empty());
  checkPoint(triple(infoOf(document, 3)["frame"]["origin"]), {60.0, 35.0, 20.0});
  checkPoint(faceCentre(document, "extrude:4:end"), {50.0, 25.0, 15.0});
  CHECK_THAT(volume(document), WithinRel(60.0 * 35.0 * 20.0 - pi * 9.0 * 5.0, 1e-9));
  checkSound(document);

  // A sketch on a datum plane that takes its origin and its horizontal from the body loses them with it.
  Json loose = circle(datum("XY"), 0.0, 0.0, 3.0);
  loose["plane"]["origin"] = vertexRef("vertex(extrude:2:end|extrude:2:side:12|extrude:2:side:13)");
  document.add("sketch", loose);
  checkPoint(triple(infoOf(document, 5)["frame"]["origin"]), {60.0, 35.0, 0.0});
  Json turned = circle(datum("XY"), 0.0, 0.0, 3.0);
  turned["plane"].update(orientation("horizontal", edgeRef("edge(extrude:2:end|extrude:2:side:12)")));
  document.add("sketch", turned);
  CHECK_THAT(std::abs(infoOf(document, 6)["frame"]["x"][1].get<double>()), WithinAbs(1.0, 1e-9));
  CHECK(document.state()["features"][5]["dependsOn"] == Json::array({2}));
  document.setSuppressed(4, true);
  document.setSuppressed(3, true);
  document.setSuppressed(2, true);
  CHECK(contains(errorOf(document, 5), "the origin of the sketch is lost"));
  CHECK(contains(errorOf(document, 5), "no longer exists"));
  CHECK(contains(errorOf(document, 6), "the horizontal reference of the sketch no longer exists"));
  document.setSuppressed(2, false);
  CHECK(errorOf(document, 5).empty());
  CHECK(errorOf(document, 6).empty());
}

TEST_CASE("an extrusion runs along a straight edge, either way, and not along one that lies in its sketch") {
  Document document = wedge();
  const std::string rising = "edge(extrude:2:side:12|extrude:2:start)";
  const Triple along = edgeNamed(document, rising).direction;
  CHECK_THAT(std::abs(along[2]), WithinAbs(1.0 / root5, 1e-9));
  document.add("sketch", rectangle(datum("XY"), 50.0, 0.0, 60.0, 10.0));
  const double length = 10.0 * root5;
  document.add("extrude", {{"sketch", 3}, {"end", length}, {"direction", edgeRef(rising)}});
  // An oblique prism: its base times the height it gains, 10 for a run of 10 root 5 along the slope.
  CHECK_THAT(volume(document, "4"), WithinRel(100.0 * 10.0, 1e-9));
  CHECK(bodyOf(document, "4").stats().faces == 6);
  checkPoint(faceCentre(bodyOf(document, "4"), "extrude:4:start"), {55.0, 5.0, 0.0});
  checkPoint(faceCentre(bodyOf(document, "4"), "extrude:4:end"),
             {55.0 + length * along[0], 5.0, length * along[2]});
  CHECK_THAT(std::abs(faceCentre(bodyOf(document, "4"), "extrude:4:end")[0] - 55.0), WithinAbs(20.0, 1e-7));
  checkSound(document);

  Json reversed = edgeRef(rising);
  reversed["reverse"] = true;
  document.update(4, {{"sketch", 3}, {"end", length}, {"direction", reversed}});
  checkPoint(faceCentre(bodyOf(document, "4"), "extrude:4:end"), {55.0 - length * along[0], 5.0, -length * along[2]});
  CHECK_THAT(volume(document, "4"), WithinRel(1000.0, 1e-9));

  // The slope gets steeper: the extrusion follows its edge.
  Json steeper = emptySketch(datum("XZ"));
  steeper["entities"] = {point(1, 0.0, 0.0), point(2, 40.0, 0.0), point(3, 0.0, 40.0), line(11, 1, 2), line(12, 2, 3),
                         line(13, 3, 1)};
  document.update(1, steeper);
  CHECK(errorOf(document, 4).empty());
  CHECK_THAT(volume(document, "4"), WithinRel(100.0 * length / std::numbers::sqrt2, 1e-9));

  const std::string flat = "edge(extrude:2:side:11|extrude:2:start)";
  CHECK(contains(refusal([&] { document.update(4, {{"sketch", 3}, {"end", length}, {"direction", edgeRef(flat)}}); }),
                 "lies in the plane of its sketch"));
  document.setSuppressed(2, true);
  CHECK(contains(errorOf(document, 4), "no longer exists"));
}

TEST_CASE("an extrusion of separate loops without a boolean gives a body for each, named by its loop") {
  Document document;
  Json sketch = rectangle(datum("XY"), 0.0, 0.0, 20.0, 10.0);
  document.add("sketch", sketch);
  document.add("extrude", {{"sketch", 1}, {"end", 5.0}});
  document.add("sketch", points(datum("XY"), {{10.0, 5.0}}));
  document.add("hole", {{"sketch", 3}, {"diameter", 4.0}, {"depthLimit", "throughBody"}, {"target", "2"}});
  const double drilled = 1000.0 - pi * 4.0 * 5.0;
  REQUIRE(document.bodies().size() == 1);
  CHECK_THAT(volume(document, "2"), WithinRel(drilled, 1e-9));

  // A second loop: a second body, and the first keeps its name and its hole.
  addRectangle(sketch, 21, 30.0, 0.0, 35.0, 10.0);
  document.update(1, sketch);
  REQUIRE(document.bodies().size() == 2);
  CHECK(infoOf(document, 2)["bodies"] == Json::array({"2", "2:loop:31"}));
  CHECK(errorOf(document, 4).empty());
  CHECK_THAT(volume(document, "2"), WithinRel(drilled, 1e-9));
  CHECK_THAT(volume(document, "2:loop:31"), WithinRel(250.0, 1e-9));
  CHECK(bodyOf(document, "2:loop:31").stats().faces == 6);
  CHECK(hasFace(bodyOf(document, "2:loop:31"), "extrude:2:end:loop:31"));
  CHECK(hasFace(bodyOf(document, "2"), "extrude:2:side:11"));
  checkSound(document);

  // A third loop drawn with lower ids than the second: the names of the others do not move.
  addRectangle(sketch, 15, 50.0, 0.0, 52.0, 10.0);
  document.update(1, sketch);
  REQUIRE(document.bodies().size() == 3);
  CHECK(infoOf(document, 2)["bodies"] == Json::array({"2", "2:loop:25", "2:loop:31"}));
  CHECK_THAT(volume(document, "2:loop:25"), WithinRel(100.0, 1e-9));
  CHECK_THAT(volume(document, "2:loop:31"), WithinRel(250.0, 1e-9));
  CHECK_THAT(volume(document, "2"), WithinRel(drilled, 1e-9));
  CHECK(document.state()["bodies"].size() == 3);
  checkSound(document);

  // United with a body, the same section is one tool again.
  document.add("block", {{"origin", {0.0, 0.0, -2.0}}, {"dx", 60.0}, {"dy", 10.0}, {"dz", 2.0}});
  document.reorder(5, 1, false);
  document.update(2, {{"sketch", 1}, {"end", 5.0}, {"boolean", "unite"}, {"target", "5"}});
  CHECK(errorOf(document, 2).empty());
  REQUIRE(document.bodies().size() == 1);
  CHECK(document.bodies().front().name == "5");
}

TEST_CASE("a revolution of separate loops gives a body for each, and loops nested in one another stay one body") {
  Document document;
  Json sketch = rectangle(datum("XZ"), 10.0, 0.0, 15.0, 5.0);
  addRectangle(sketch, 21, 20.0, 0.0, 22.0, 5.0);
  document.add("sketch", sketch);
  document.add("revolve", {{"sketch", 1}, {"axis", axisDatum("Z")}});
  REQUIRE(document.bodies().size() == 2);
  CHECK(infoOf(document, 2)["bodies"] == Json::array({"2", "2:loop:31"}));
  CHECK_THAT(volume(document, "2"), WithinRel(pi * (225.0 - 100.0) * 5.0, 1e-9));
  CHECK_THAT(volume(document, "2:loop:31"), WithinRel(pi * (484.0 - 400.0) * 5.0, 1e-9));
  checkSound(document);

  // Repeated, each region of each instance is a body.
  document.add("pattern", {{"features", {2}}, {"direction1", {{"direction", axisDatum("Z")}, {"count", 2}, {"pitch", 10.0}}}});
  REQUIRE(document.bodies().size() == 4);
  CHECK_THAT(volume(document, "3:1,0:1"), WithinRel(pi * (225.0 - 100.0) * 5.0, 1e-9));
  CHECK_THAT(volume(document, "3:1,0:2"), WithinRel(pi * (484.0 - 400.0) * 5.0, 1e-9));
  checkSound(document);

  // Two half discs cut by one line, the lowest curve of both: only their positions tell them apart.
  Document halves;
  Json cut = emptySketch(datum("XY"));
  cut["entities"] = {point(1, -10.0, 0.0), point(2, 50.0, 0.0), line(5, 1, 2), point(3, 0.0, 0.0), point(4, 30.0, 0.0),
                     {{"id", 20}, {"type", "circle"}, {"center", 3}, {"radius", 5.0}},
                     {{"id", 30}, {"type", "circle"}, {"center", 4}, {"radius", 5.0}}};
  halves.add("sketch", cut);
  halves.add("extrude", {{"sketch", 1},
                         {"end", 4.0},
                         {"regions", {{{"curves", {5, 20}}, {"point", {0.0, 2.0}}}, {{"curves", {5, 30}}, {"point", {30.0, 2.0}}}}}});
  CHECK(infoOf(halves, 2)["bodies"] == Json::array({"2", "2:loop:5#2"}));
  CHECK_THAT(volume(halves, "2"), WithinRel(pi * 12.5 * 4.0, 1e-9));
  CHECK_THAT(volume(halves, "2:loop:5#2"), WithinRel(pi * 12.5 * 4.0, 1e-9));
  CHECK(bodyOf(halves, "2").massProperties().centroid[0] < 1.0);
  CHECK(bodyOf(halves, "2:loop:5#2").massProperties().centroid[0] > 29.0);

  Document nested;
  Json frame = rectangle(datum("XY"), 0.0, 0.0, 20.0, 20.0);
  addRectangle(frame, 21, 5.0, 5.0, 15.0, 15.0);
  nested.add("sketch", frame);
  nested.add("extrude", {{"sketch", 1}, {"end", 5.0}});
  REQUIRE(nested.bodies().size() == 1);
  CHECK(infoOf(nested, 2)["bodies"] == Json::array({"2"}));
  CHECK_THAT(volume(nested, "2"), WithinRel((400.0 - 100.0) * 5.0, 1e-9));
}

TEST_CASE("a preview keeps the tool of its feature apart from the bodies it gives") {
  Document document = block();
  document.add("sketch", circle(faceRef("extrude:2:end"), 20.0, 12.0, 5.0));
  const auto tools = [](const model::Preview& preview) {
    double total = 0.0;
    for (const auto& tool : preview.tools) {
      total += tool.solid.volume();
    }
    return total;
  };

  // A pocket: the cylinder removed, whole, and the block with the pocket.
  auto preview = document.previewWithTools(0, "extrude", {{"sketch", 3}, {"end", -8.0}, {"boolean", "subtract"}});
  REQUIRE(preview.tools.size() == 1);
  CHECK(preview.tools.front().name == "tool:1");
  CHECK_THAT(tools(preview), WithinRel(pi * 25.0 * 8.0, 1e-9));
  CHECK(preview.tools.front().solid.stats().faces == 3);
  REQUIRE(preview.bodies.size() == 1);
  CHECK_THAT(preview.bodies.front().solid.volume(), WithinRel(blockVolume - pi * 25.0 * 8.0, 1e-9));
  CHECK_THAT(volume(document), WithinRel(blockVolume, 1e-12));

  // Through all: the tool as it was cut to its limits, past the body by the clearance on each side.
  preview = document.previewWithTools(
      0, "extrude", {{"sketch", 3}, {"start", {{"type", "throughAll"}}}, {"end", {{"type", "throughAll"}}}, {"boolean", "subtract"}});
  CHECK_THAT(tools(preview), WithinRel(pi * 25.0 * (height + 1.0), 1e-9));

  // A boss that becomes a body: the tool is that body.
  preview = document.previewWithTools(0, "extrude", {{"sketch", 3}, {"end", 6.0}, {"boolean", "none"}});
  REQUIRE(preview.bodies.size() == 2);
  CHECK_THAT(tools(preview), WithinRel(pi * 25.0 * 6.0, 1e-9));

  // Holes: a tool for each point. A pattern: its instances. A mirror: its copies.
  document.add("extrude", {{"sketch", 3}, {"end", -8.0}, {"boolean", "subtract"}});
  document.add("sketch", points(faceRef("extrude:2:end"), {{5.0, 5.0}, {35.0, 5.0}}));
  preview = document.previewWithTools(0, "hole", {{"sketch", 5}, {"diameter", 4.0}, {"depthLimit", "value"}, {"depth", 6.0}, {"tipAngle", 0.0}});
  REQUIRE(preview.tools.size() == 2);
  CHECK_THAT(tools(preview), WithinRel(2.0 * pi * 4.0 * 6.0, 1e-9));
  document.add("hole", {{"sketch", 5}, {"diameter", 4.0}, {"depthLimit", "value"}, {"depth", 6.0}, {"tipAngle", 0.0}});
  preview = document.previewWithTools(
      0, "pattern", {{"features", {6}}, {"direction1", {{"direction", axisDatum("Y")}, {"count", 3}, {"pitch", 7.0}}}});
  REQUIRE(preview.tools.size() == 4);
  CHECK_THAT(tools(preview), WithinRel(4.0 * pi * 4.0 * 6.0, 1e-9));
  document.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("XZ")}, {"distance", -12.5}});
  preview = document.previewWithTools(0, "mirrorFeature", {{"features", {6}}, {"plane", featureRef(7)}});
  REQUIRE(preview.tools.size() == 2);
  CHECK_THAT(tools(preview), WithinRel(2.0 * pi * 4.0 * 6.0, 1e-9));

  // A trim: the side removed. An edited feature: its tool with the new values.
  preview = document.previewWithTools(0, "trimBody", {{"plane", featureRef(7)}});
  REQUIRE(preview.tools.size() == 1);
  CHECK_THAT(tools(preview) + preview.bodies.front().solid.volume(), WithinRel(volume(document), 1e-9));
  CHECK(tools(preview) > 9000.0);
  CHECK(tools(preview) < 10000.0);
  preview = document.previewWithTools(4, "extrude", {{"sketch", 3}, {"end", -3.0}, {"boolean", "subtract"}});
  CHECK_THAT(tools(preview), WithinRel(pi * 25.0 * 3.0, 1e-9));

  // A blend has no tool, and a feature that cannot be built has no preview.
  preview = document.previewWithTools(0, "edgeBlend", {{"edges", {"edge(extrude:2:end|extrude:2:side:12)"}}, {"radius", 2.0}});
  CHECK(preview.tools.empty());
  CHECK(preview.bodies.size() == 1);
  CHECK(contains(refusal([&] { document.previewWithTools(0, "extrude", {{"sketch", 3}, {"end", 5.0}, {"boolean", "subtract"}}); }),
                 "nothing would be removed"));
}

TEST_CASE("previews repeated while a limit is dragged give what the feature gives once made") {
  Document document = block();
  document.add("sketch", circle(faceRef("extrude:2:end"), 12.0, 12.0, 4.0));
  document.add("extrude", {{"sketch", 3}, {"end", -6.0}, {"boolean", "subtract"}});
  document.add("sketch", circle(faceRef("extrude:2:end"), 28.0, 12.0, 6.0));
  const auto boss = [](double end) { return Json{{"sketch", 5}, {"end", end}, {"boolean", "unite"}}; };
  const auto same = [](const model::Preview& preview, const Document& made) {
    REQUIRE(preview.bodies.size() == made.bodies().size());
    const auto shown = preview.bodies.front().solid.stats();
    const auto built = made.bodies().front().solid.stats();
    CHECK(shown.valid);
    CHECK_THAT(shown.volume, WithinRel(built.volume, 1e-9));
    CHECK_THAT(shown.area, WithinRel(built.area, 1e-9));
    CHECK(shown.faces == built.faces);
    CHECK(shown.edges == built.edges);
    CHECK(model::namesOf(preview.bodies) == model::namesOf(made.bodies()));
  };

  for (const double end : {7.0, 8.0, 9.0}) {
    const auto preview = document.previewWithTools(0, "extrude", boss(end));
    CHECK_THAT(preview.tools.front().solid.volume(), WithinRel(pi * 36.0 * end, 1e-9));
    Document made = block();
    made.add("sketch", circle(faceRef("extrude:2:end"), 12.0, 12.0, 4.0));
    made.add("extrude", {{"sketch", 3}, {"end", -6.0}, {"boolean", "subtract"}});
    made.add("sketch", circle(faceRef("extrude:2:end"), 28.0, 12.0, 6.0));
    made.add("extrude", boss(end));
    same(preview, made);
    CHECK_THAT(made.solid()->volume(), WithinRel(blockVolume - pi * 16.0 * 6.0 + pi * 36.0 * end, 1e-9));
  }

  // A change before the feature previewed is seen by the next preview.
  document.update(4, {{"sketch", 3}, {"end", -10.0}, {"boolean", "subtract"}});
  auto preview = document.previewWithTools(0, "extrude", boss(9.0));
  CHECK_THAT(preview.bodies.front().solid.volume(), WithinRel(blockVolume - pi * 16.0 * 10.0 + pi * 36.0 * 9.0, 1e-9));
  document.setSuppressed(4, true);
  preview = document.previewWithTools(0, "extrude", boss(9.0));
  CHECK_THAT(preview.bodies.front().solid.volume(), WithinRel(blockVolume + pi * 36.0 * 9.0, 1e-9));
  document.setSuppressed(4, false);

  // An edited feature, previewed again and again, then made.
  for (const double end : {-3.0, -4.0}) {
    preview = document.previewWithTools(4, "extrude", {{"sketch", 3}, {"end", end}, {"boolean", "subtract"}});
    CHECK_THAT(preview.bodies.front().solid.volume(), WithinRel(blockVolume + pi * 16.0 * end, 1e-9));
  }
  document.update(4, {{"sketch", 3}, {"end", -4.0}, {"boolean", "subtract"}});
  same(preview, document);
}

namespace {

// A boss tangent to two sides of the block, and a section beside it whose side is tangent to it and
// flush with three sides of the block, the boss as high as the expression `lift`: sketch 3 the circle, sketch 4 the rectangle, extrusion 5 the boss.
Document touching() {
  Document document = block();
  document.addExpression({"lift", "5", "length"});
  document.add("sketch", circle(faceRef("extrude:2:end"), 8.0, 8.0, 8.0));
  document.add("sketch", rectangle(faceRef("extrude:2:end"), 16.0, 0.0, width, depth));
  document.add("extrude", {{"sketch", 3}, {"end", "lift"}, {"boolean", "unite"}});
  return document;
}

Json beside(double end) { return {{"sketch", 4}, {"end", end}, {"boolean", "unite"}}; }

void sameAsMade(const model::Preview& preview, const Document& made) {
  REQUIRE(preview.bodies.size() == made.bodies().size());
  const auto shown = preview.bodies.front().solid.stats();
  const auto built = made.bodies().front().solid.stats();
  CHECK(shown.valid);
  CHECK_THAT(shown.volume, WithinRel(built.volume, 1e-9));
  CHECK_THAT(preview.bodies.front().solid.maxTolerance(), WithinAbs(made.bodies().front().solid.maxTolerance(), 1e-12));
  CHECK(model::namesOf(preview.bodies) == model::namesOf(made.bodies()));
}

}  // namespace

TEST_CASE("previews resumed again and again on touching geometry stay those of the feature made") {
  Document document = touching();
  for (int step = 0; step < 20; ++step) {
    const double end = 3.0 + 0.25 * step;
    INFO("end " << end);
    const auto preview = document.previewWithTools(0, "extrude", beside(end));
    Document made = touching();
    made.add("extrude", beside(end));
    sameAsMade(preview, made);
  }

  const auto previewVolume = [&] { return document.previewWithTools(0, "extrude", beside(6.0)).bodies.front().solid.volume(); };
  const auto expected = [](double lift) { return width * depth * height + pi * 64.0 * lift + (width - 16.0) * depth * 6.0; };
  CHECK_THAT(previewVolume(), WithinRel(expected(5.0), 1e-9));

  // An expression an earlier feature reads is seen by the next preview.
  document.updateExpression("lift", "9", "");
  CHECK_THAT(previewVolume(), WithinRel(expected(9.0), 1e-9));

  // Undo and redo of that change.
  document.undo();
  CHECK_THAT(previewVolume(), WithinRel(expected(5.0), 1e-9));
  document.redo();
  CHECK_THAT(previewVolume(), WithinRel(expected(9.0), 1e-9));

  // Rolled back to before the boss: the preview is inserted after the sketches, without it.
  document.makeCurrent(4);
  CHECK_THAT(previewVolume(), WithinRel(expected(0.0), 1e-9));
  document.makeCurrent(0);
  CHECK_THAT(previewVolume(), WithinRel(expected(9.0), 1e-9));
}

TEST_CASE("a datum plane stands on a curve at a place along it, normal to it") {
  Document document = block();
  const std::string name = "edge(extrude:2:end|extrude:2:side:12)";
  const auto edge = edgeNamed(document, name);
  const auto frameOf = [&] { return infoOf(document, 3)["frame"]; };
  const auto at = [&](double along) {
    return Triple{edge.start[0] + along * edge.direction[0], edge.start[1] + along * edge.direction[1],
                  edge.start[2] + along * edge.direction[2]};
  };
  document.add("datumPlane", {{"type", "onCurve"}, {"curve", edgeRef(name)}});
  checkPoint(triple(frameOf()["origin"]), {40.0, 12.5, 20.0});
  checkPoint(triple(frameOf()["normal"]), edge.direction);
  CHECK_THAT(std::abs(edge.direction[1]), WithinAbs(1.0, 1e-12));

  document.update(3, {{"type", "onCurve"}, {"curve", edgeRef(name)}, {"location", {{"type", "arcLength"}, {"value", 5.0}}}});
  checkPoint(triple(frameOf()["origin"]), at(5.0));
  document.update(3, {{"type", "onCurve"}, {"curve", edgeRef(name)}, {"location", {{"type", "percent"}, {"value", 20.0}}},
                      {"fromEnd", true}, {"reverse", true}});
  checkPoint(triple(frameOf()["origin"]), at(20.0));
  checkPoint(triple(frameOf()["normal"]), {-edge.direction[0], -edge.direction[1], -edge.direction[2]});
  document.update(3, {{"type", "onCurve"}, {"curve", edgeRef(name)}, {"location", {{"type", "arcLength"}, {"value", 25.0}}}});
  checkPoint(triple(frameOf()["origin"]), at(25.0));

  // It follows the edge when the block is made longer.
  document.update(3, {{"type", "onCurve"}, {"curve", edgeRef(name)}});
  document.update(1, rectangle(datum("XY"), 0.0, 0.0, width, 45.0));
  checkPoint(triple(frameOf()["origin"]), {40.0, 22.5, 20.0});

  CHECK(contains(refusal([&] {
                   document.update(3, {{"type", "onCurve"}, {"curve", edgeRef(name)}, {"location", {{"type", "arcLength"}, {"value", 60.0}}}});
                 }),
                 "off the curve"));
  CHECK(contains(refusal([&] {
                   document.update(3, {{"type", "onCurve"}, {"curve", edgeRef(name)}, {"location", {{"type", "turns"}, {"value", 1.0}}}});
                 }),
                 "arcLength or a percent"));

  // On a circular edge: a quarter of the way round, the plane holds the axis of the circle.
  Document round;
  round.add("cylinder", {{"diameter", 20.0}, {"height", 8.0}});
  const std::string rim = "edge(cylinder:1:end|cylinder:1:wall)";
  round.add("datumPlane", {{"type", "onCurve"}, {"curve", edgeRef(rim)}, {"location", {{"type", "percent"}, {"value", 25.0}}}});
  const Triple origin = triple(infoOf(round, 2)["frame"]["origin"]);
  const Triple normal = triple(infoOf(round, 2)["frame"]["normal"]);
  CHECK_THAT(std::hypot(origin[0], origin[1]), WithinAbs(10.0, 1e-9));
  CHECK_THAT(origin[2], WithinAbs(8.0, 1e-9));
  CHECK_THAT(dot(normal, origin) - normal[2] * origin[2], WithinAbs(0.0, 1e-9));
  CHECK_THAT(normal[2], WithinAbs(0.0, 1e-9));
}

TEST_CASE("a datum plane holds two lines, or the first of two that do not meet") {
  Document document = block();
  const std::string right = "edge(extrude:2:end|extrude:2:side:12)";
  const std::string back = "edge(extrude:2:end|extrude:2:side:13)";
  const std::string left = "edge(extrude:2:end|extrude:2:side:14)";
  const std::string lowLeft = "edge(extrude:2:side:14|extrude:2:start)";
  const std::string lowFront = "edge(extrude:2:side:11|extrude:2:start)";
  const auto normal = [&] { return triple(infoOf(document, 3)["frame"]["normal"]); };
  const auto level = [&] { return dot(triple(infoOf(document, 3)["frame"]["origin"]), normal()); };

  // Two edges that meet at a corner of the top face, then two parallel ones: the top plane.
  document.add("datumPlane", {{"type", "twoLines"}, {"line", edgeRef(right)}, {"line2", edgeRef(back)}});
  CHECK_THAT(std::abs(normal()[2]), WithinAbs(1.0, 1e-9));
  CHECK_THAT(std::abs(level()), WithinAbs(20.0, 1e-9));
  document.update(3, {{"type", "twoLines"}, {"line", edgeRef(right)}, {"line2", edgeRef(left)}});
  CHECK_THAT(std::abs(normal()[2]), WithinAbs(1.0, 1e-9));
  CHECK_THAT(std::abs(level()), WithinAbs(20.0, 1e-9));

  // Two parallel edges across the block: the plane leans from the bottom left to the top right.
  document.update(3, {{"type", "twoLines"}, {"line", edgeRef(right)}, {"line2", edgeRef(lowLeft)}});
  CHECK_THAT(std::abs(normal()[0]), WithinAbs(1.0 / root5, 1e-9));
  CHECK_THAT(std::abs(normal()[2]), WithinAbs(2.0 / root5, 1e-9));
  CHECK_THAT(normal()[0] * normal()[2], WithinAbs(-2.0 / 5.0, 1e-9));
  CHECK_THAT(level(), WithinAbs(0.0, 1e-9));

  // Two edges that neither meet nor are parallel: through the first, parallel to the second.
  document.update(3, {{"type", "twoLines"}, {"line", edgeRef(right)}, {"line2", edgeRef(lowFront)}});
  CHECK_THAT(std::abs(normal()[2]), WithinAbs(1.0, 1e-9));
  CHECK_THAT(std::abs(level()), WithinAbs(20.0, 1e-9));

  document.update(3, {{"type", "twoLines"}, {"line", axisDatum("X")}, {"line2", axisDatum("Y")}});
  checkPoint(normal(), {0.0, 0.0, 1.0});
  document.update(3, {{"type", "twoLines"}, {"line", axisDatum("X")}, {"line2", axisDatum("Y")}, {"reverse", true}});
  checkPoint(normal(), {0.0, 0.0, -1.0});

  CHECK(contains(refusal([&] { document.update(3, {{"type", "twoLines"}, {"line", edgeRef(right)}, {"line2", edgeRef(right)}}); }),
                 "the same line"));
  CHECK(contains(refusal([&] { document.update(3, {{"type", "twoLines"}, {"line", edgeRef(right)}}); }), "line2"));
}

TEST_CASE("a hole placed inside the body is carried back to its surface when its start is extended") {
  Document document = block();
  document.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("XY")}, {"distance", 10.0}});
  document.add("sketch", points(featureRef(3), {{20.0, 12.0}}));
  const Json simple = {{"sketch", 4}, {"diameter", 6.0}, {"depthLimit", "value"}, {"depth", 4.0}, {"tipAngle", 0.0}, {"direction", -1}};
  const auto extended = [](Json params) {
    params["extendStart"] = true;
    return params;
  };
  // From the middle of the block downwards: a closed cavity, then a hole open at the top.
  document.add("hole", simple);
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 9.0 * 4.0, 1e-9));
  document.update(5, extended(simple));
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 9.0 * 14.0, 1e-9));
  CHECK(hasFace(document, "hole:5:1:wall"));
  CHECK(!bodyOf(document, "2").faceByName("hole:5:1:extension").has_value());
  checkPoint(faceCentre(document, "hole:5:1:end"), {20.0, 12.0, 6.0});
  checkSound(document);

  // A counterbore is carried back at its own diameter.
  Json counterbored = extended(simple);
  counterbored.update({{"form", "counterbored"}, {"depth", 6.0}, {"cboreDiameter", 10.0}, {"cboreDepth", 2.0}});
  document.update(5, counterbored);
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * (25.0 * 12.0 + 9.0 * 4.0), 1e-9));
  checkSound(document);

  // A countersink and a taper get a cylinder of their widest diameter above them.
  Json countersunk = extended(simple);
  countersunk.update({{"form", "countersunk"}, {"depth", 6.0}, {"csinkDiameter", 10.0}, {"csinkAngle", 90.0}});
  document.update(5, countersunk);
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * (25.0 * 10.0 + 98.0 / 3.0 + 9.0 * 4.0), 1e-9));
  CHECK(hasFace(document, "hole:5:1:extension"));
  CHECK(hasFace(document, "hole:5:1:csink"));
  checkSound(document);

  // With nothing behind the point there is nothing to extend.
  document.update(3, {{"type", "atDistance"}, {"plane", datum("XY")}, {"distance", 20.0}});
  document.update(5, extended(simple));
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 9.0 * 4.0, 1e-9));
  document.update(5, simple);
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 9.0 * 4.0, 1e-9));
}

TEST_CASE("a copy of a chamfered hole that starts inside the material drills a bare cavity") {
  Document document = block();
  // A step: the block is cut down to z = 15 over x from 0 to 20 (features 3 to 5).
  document.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("XY")}, {"distance", 20.0}});
  document.add("sketch", rectangle(featureRef(3), 0.0, -1.0, 20.0, 26.0));
  document.add("extrude", {{"sketch", 4}, {"end", -5.0}, {"boolean", "subtract"}});
  const double stepped = blockVolume - 20.0 * depth * 5.0;
  CHECK_THAT(volume(document), WithinRel(stepped, 1e-9));
  CHECK(document.solid()->stats().faces == 8);

  // A hole on the floor of the step, its start extended and chamfered.
  document.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("XY")}, {"distance", 15.0}});
  document.add("sketch", points(featureRef(6), {{10.0, 12.0}}));
  document.add("hole", {{"sketch", 7},
                        {"diameter", 6.0},
                        {"depthLimit", "value"},
                        {"depth", 4.0},
                        {"tipAngle", 0.0},
                        {"direction", -1},
                        {"extendStart", true},
                        {"startChamfer", {{"offset", 0.5}}}});
  const double chamfered = pi * (36.0 + 0.5 / 3.0 * (3.5 * 3.5 + 3.5 * 3.0 + 9.0) - 0.5 * 9.0);
  CHECK_THAT(volume(document), WithinRel(stepped - chamfered, 1e-9));
  CHECK(document.solid()->stats().faces == 11);
  const double area = document.solid()->stats().area;

  // Its copy 20 further lies under the raised part: the cylinder alone, closed in the material.
  document.add("pattern", {{"features", {8}}, {"direction1", {{"direction", axisDatum("X")}, {"count", 2}, {"pitch", 20.0}}}});
  CHECK_THAT(volume(document), WithinRel(stepped - chamfered - pi * 36.0, 1e-9));
  CHECK(document.solid()->stats().faces == 14);
  CHECK_THAT(document.solid()->stats().area, WithinRel(area + pi * 42.0, 1e-9));
  CHECK(document.solid()->stats().valid);
  checkSound(document);
}

TEST_CASE("an extrusion stops on the plane of a face taken beyond its edges") {
  // The block with a 20 wide step raised by 10 over its left half: features 3 and 4.
  Document document = block();
  document.add("sketch", rectangle(faceRef("extrude:2:end"), 0.0, 0.0, 20.0, depth));
  document.add("extrude", {{"sketch", 3}, {"end", 10.0}, {"boolean", "unite"}});
  const double stepped = blockVolume + 20.0 * depth * 10.0;
  document.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("XY")}, {"distance", 50.0}});
  // A section that hangs over the edge of the step, half above it and half above the lower top.
  document.add("sketch", rectangle(featureRef(5), 10.0, 5.0, 30.0, 15.0));
  const Json top = faceRef("extrude:4:end");
  const auto down = [](const char* type, const Json& face) {
    return Json{{"sketch", 6}, {"direction", "reversed"}, {"end", {{"type", type}, {"face", face}}}, {"boolean", "unite"}};
  };
  CHECK(contains(refusal([&] { document.add("extrude", down("untilSelected", top)); }), "must land entirely on it"));
  document.add("extrude", down("untilExtended", top));
  CHECK_THAT(volume(document), WithinRel(stepped + 20.0 * 10.0 * 20.0, 1e-9));
  checkPoint(faceCentre(document, "extrude:7:start"), {20.0, 10.0, 50.0});
  checkSound(document);

  // The step is raised: the limit follows its plane.
  document.update(4, {{"sketch", 3}, {"end", 15.0}, {"boolean", "unite"}});
  CHECK(errorOf(document, 7).empty());
  CHECK_THAT(volume(document), WithinRel(blockVolume + 20.0 * depth * 15.0 + 20.0 * 10.0 * 15.0, 1e-9));
  document.update(4, {{"sketch", 3}, {"end", 10.0}, {"boolean", "unite"}});

  // A datum plane has no edge: extended or not, the same.
  document.update(7, down("untilExtended", datum("XY")));
  CHECK_THAT(volume(document), WithinRel(stepped + 10.0 * 10.0 * 20.0 + 10.0 * 10.0 * 30.0, 1e-9));

  document.add("cylinder", {{"point", {100.0, 0.0, 0.0}}, {"diameter", 20.0}, {"height", 8.0}});
  document.reorder(8, 7, false);
  CHECK(errorOf(document, 7).empty());
  CHECK(contains(refusal([&] { document.update(7, down("untilExtended", faceRef("cylinder:8:wall"))); }),
                 "only a planar face can be extended"));
  CHECK(contains(refusal([&] { document.update(7, down("untilExtended", faceRef("extrude:2:side:12"))); }), "parallel to the plane"));
}

TEST_CASE("an extrusion whose extended plane lies behind its sketch sweeps back to it") {
  // A pocket 12 deep from the top: its floor, at z = 8, is the plane the second pocket stops at.
  Document document = block();
  document.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("XY")}, {"distance", height}});
  document.add("sketch", rectangle(featureRef(3), 5.0, 5.0, 15.0, 20.0));
  document.add("extrude", {{"sketch", 4}, {"direction", "reversed"}, {"end", 12.0}, {"boolean", "subtract"}});
  const double pocket = 10.0 * 15.0 * 12.0;
  CHECK_THAT(volume(document), WithinRel(blockVolume - pocket, 1e-9));

  // Swept along the sketch normal, away from the body, up to a plane below the sketch.
  document.add("sketch", rectangle(featureRef(3), 22.0, 5.0, 32.0, 20.0));
  document.add("extrude", {{"sketch", 6},
                           {"start", 0.0},
                           {"end", {{"type", "untilExtended"}, {"face", faceRef("extrude:5:end")}}},
                           {"boolean", "subtract"}});
  CHECK(errorOf(document, 7).empty());
  const auto stats = document.solid()->stats();
  CHECK_THAT(stats.volume, WithinRel(blockVolume - 2.0 * pocket, 1e-9));
  const double walls = 2.0 * (10.0 + 15.0) * 12.0;
  CHECK_THAT(stats.area, WithinRel(2.0 * (width * depth + width * height + depth * height) + 2.0 * walls, 1e-9));
  CHECK(stats.faces == 16);
  CHECK(stats.edges == 36);
  CHECK(stats.valid);
  checkPoint(faceCentre(document, "extrude:7:end"), {27.0, 12.5, 8.0});
  checkSound(document);
}

TEST_CASE("the offset of a sketch line is driven by an expression, and the status of the sketch is in its info") {
  Document document;
  document.addExpression({"gap", "4", "length"});
  Json sketch = emptySketch(datum("XY"));
  sketch["entities"] = {point(1, 0.5, 0.5), point(2, 38.0, 1.0), point(3, 39.0, 6.0), point(4, 1.0, 5.0), line(11, 1, 2),
                        line(12, 2, 3), line(13, 4, 3),      line(14, 4, 1)};
  sketch["constraints"] = {{{"id", 1}, {"type", "coincident"}, {"refs", {1, 0}}},
                           {{"id", 2}, {"type", "horizontal"}, {"refs", {11}}},
                           {{"id", 3}, {"type", "length"}, {"refs", {11}}, {"value", 40.0}},
                           {{"id", 4}, {"type", "offset"}, {"refs", {11, 13}}, {"value", "gap"}, {"ends", "both"}}};
  document.add("sketch", sketch);
  document.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  Json info = infoOf(document, 1);
  CHECK(info["solved"] == true);
  CHECK(info["dof"] == 0);
  CHECK(info["values"]["constraint.4"] == 4.0);
  REQUIRE(info["status"]["points"].size() == 4);
  REQUIRE(info["status"]["curves"].size() == 4);
  for (const auto& entry : info["status"]["points"]) {
    CHECK(entry["dof"] == 0);
    CHECK(!entry.contains("direction"));
  }
  for (const auto& entry : info["status"]["curves"]) {
    CHECK(entry["constrained"] == true);
  }
  CHECK_THAT(volume(document), WithinRel(40.0 * 4.0 * 10.0, 1e-9));

  document.updateExpression("gap", "7", "");
  CHECK_THAT(volume(document), WithinRel(40.0 * 7.0 * 10.0, 1e-9));
  CHECK(infoOf(document, 1)["values"]["constraint.4"] == 7.0);

  // Without the length, the right side slides: its points are free along x, and three curves are not held.
  sketch["constraints"].erase(2);
  document.update(1, sketch);
  info = infoOf(document, 1);
  CHECK(info["dof"] == 1);
  CHECK(info["status"]["points"][1] == Json{{"id", 2}, {"dof", 1}, {"state", "partially"}, {"direction", {1.0, 0.0}}});
  CHECK(info["status"]["points"][3] == Json{{"id", 4}, {"dof", 0}, {"state", "fully"}});
  CHECK(info["status"]["curves"][0] == Json{{"id", 11}, {"constrained", false}, {"dof", 1}, {"state", "partially"}});
  CHECK(info["status"]["curves"][3] == Json{{"id", 14}, {"constrained", true}, {"dof", 0}, {"state", "fully"}});
  checkSound(document);
}
