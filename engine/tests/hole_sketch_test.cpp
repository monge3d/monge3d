// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "modeling_support.hpp"

using namespace support;

namespace {

// A rectangle from the origin, its bottom side dimensioned w and its right side 25.
Json driven(double w) {
  Json sketch = rectangle(datum("XY"), 0.0, 0.0, 40.0, 25.0);
  sketch["constraints"] = {{{"id", 1}, {"type", "horizontal"}, {"refs", {11}}},
                           {{"id", 2}, {"type", "horizontal"}, {"refs", {13}}},
                           {{"id", 3}, {"type", "vertical"}, {"refs", {12}}},
                           {{"id", 4}, {"type", "vertical"}, {"refs", {14}}},
                           {{"id", 5}, {"type", "coincident"}, {"refs", {1, 0}}},
                           {{"id", 6}, {"type", "length"}, {"refs", {11}}, {"value", w}},
                           {{"id", 7}, {"type", "length"}, {"refs", {12}}, {"value", 25.0}}};
  return sketch;
}

// The edge of the top face that lies where `at` holds both of its ends, projected on that face.
template <typename At>
Json topEdge(const Document& document, At at) {
  const kernel::Solid& solid = *document.solid();
  for (std::uint32_t id = 1; id <= solid.edgeNames().size(); ++id) {
    const kernel::EdgeGeometry edge = solid.edgeGeometry(id);
    if (edge.kind != kernel::EdgeGeometry::Kind::Line || std::abs(edge.start[2] - height) > 1e-9 || std::abs(edge.end[2] - height) > 1e-9 ||
        !at(edge.start) || !at(edge.end)) {
      continue;
    }
    const Json found = document.projectOnSketch({{"plane", faceRef("extrude:2:end")}, {"objects", {{{"type", "edge"}, {"id", id}}}}});
    REQUIRE(found["curves"].size() == 1);
    return found["curves"][0];
  }
  FAIL("no such edge on the top face");
  return {};
}

// The internal sketch of holes on the top face: points 201 and 202, 10 from the right edge and 8 and 17 from the front one.
Json holeSketch(const Document& document) {
  const Json right = topEdge(document, [](const std::array<double, 3>& p) { return std::abs(p[0] - 40.0) < 1e-9; });
  const Json front = topEdge(document, [](const std::array<double, 3>& p) { return std::abs(p[1]) < 1e-9; });
  const auto at = [](const Json& curve, const char* end) { return std::array{curve[end][0].get<double>(), curve[end][1].get<double>()}; };
  const auto r0 = at(right, "start");
  const auto r1 = at(right, "end");
  const auto f0 = at(front, "start");
  const auto f1 = at(front, "end");
  // From the corner the two edges share, one unit along each of them, into the face.
  const auto near = [](const std::array<double, 2>& a, const std::array<double, 2>& b) { return std::hypot(a[0] - b[0], a[1] - b[1]) < 1e-7; };
  const auto corner = near(r0, f0) || near(r0, f1) ? r0 : r1;
  const auto rightFar = near(corner, r0) ? r1 : r0;
  const auto frontFar = near(corner, f0) ? f1 : f0;
  const auto unit = [&](const std::array<double, 2>& to) {
    const double length = std::hypot(to[0] - corner[0], to[1] - corner[1]);
    return std::array{(to[0] - corner[0]) / length, (to[1] - corner[1]) / length};
  };
  const auto inward = unit(frontFar);
  const auto up = unit(rightFar);
  // Placed a little off where their dimensions put them, as a click would.
  const auto place = [&](double fromRight, double fromFront) {
    return std::array{corner[0] + fromRight * inward[0] + fromFront * up[0], corner[1] + fromRight * inward[1] + fromFront * up[1]};
  };
  const auto a = place(11.0, 7.0);
  const auto b = place(9.0, 18.0);
  Json sketch = emptySketch(faceRef("extrude:2:end"));
  sketch["internal"] = true;
  sketch["entities"] = {point(101, r0[0], r0[1]),
                        point(102, r1[0], r1[1]),
                        {{"id", 103}, {"type", "line"}, {"p1", 101}, {"p2", 102}, {"projected", {{"object", right["object"]}, {"associative", true}}}},
                        point(104, f0[0], f0[1]),
                        point(105, f1[0], f1[1]),
                        {{"id", 106}, {"type", "line"}, {"p1", 104}, {"p2", 105}, {"projected", {{"object", front["object"]}, {"associative", true}}}},
                        point(201, a[0], a[1]),
                        point(202, b[0], b[1])};
  sketch["constraints"] = {{{"id", 301}, {"type", "pointLineDistance"}, {"refs", {201, 103}}, {"value", 10.0}},
                           {{"id", 302}, {"type", "pointLineDistance"}, {"refs", {201, 106}}, {"value", 8.0}},
                           {{"id", 303}, {"type", "pointLineDistance"}, {"refs", {202, 103}}, {"value", 10.0}},
                           {{"id", 304}, {"type", "pointLineDistance"}, {"refs", {202, 106}}, {"value", 17.0}}};
  return sketch;
}

const Json hole = {{"points", {{{"type", "rule"}, {"rule", "sketchPoints"}, {"sketch", 3}}}}, {"diameter", 6.0}, {"depthLimit", "throughBody"}};

Json featureOf(const Document& document, std::uint32_t id) {
  const Json state = document.state();
  for (const Json& feature : state["features"]) {
    if (feature["id"] == id) {
      return feature;
    }
  }
  return {};
}

void checkDrilled(const Document& document, double w) {
  const double drilled = 2.0 * pi * 9.0 * height;
  CHECK_THAT(volume(document), WithinRel(w * depth * height - drilled, 1e-9));
  const auto stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 8);
  CHECK(stats.edges == 18);
  checkPoint(faceCentre(document, "hole:4:201:wall"), {w - 10.0, 8.0, height / 2.0}, 1e-6);
  checkPoint(faceCentre(document, "hole:4:202:wall"), {w - 10.0, 17.0, height / 2.0}, 1e-6);
}

}  // namespace

TEST_CASE("the points of a hole in its internal sketch keep their dimensions to the edges of the face when the part changes") {
  Document document;
  document.add("sketch", driven(40.0));
  document.add("extrude", {{"sketch", 1}, {"end", height}});
  document.add("sketch", holeSketch(document));
  CHECK(!featureOf(document, 3).contains("owner"));
  document.add("hole", hole);
  CHECK(errorOf(document, 4).empty());
  CHECK(featureOf(document, 3)["owner"] == 4);
  CHECK(featureOf(document, 3)["info"]["dof"] == 0);
  checkDrilled(document, 40.0);
  checkSound(document);

  // The block grows by 20 along x: the holes stay 10 from its right side.
  document.update(1, driven(60.0));
  CHECK(errorOf(document, 3).empty());
  CHECK(errorOf(document, 4).empty());
  checkDrilled(document, 60.0);
  checkSound(document);
}

TEST_CASE("an internal sketch serves its feature only, and is suppressed and deleted with it") {
  Document document;
  document.add("sketch", driven(40.0));
  document.add("extrude", {{"sketch", 1}, {"end", height}});
  document.add("sketch", holeSketch(document));
  document.add("hole", hole);
  const double drilled = volume(document);

  CHECK(contains(refusal([&] { document.add("hole", hole); }), "sketch 3 is internal to feature 4 (hole)"));
  CHECK(document.state()["features"].size() == 4);

  document.setSuppressed(4, true);
  CHECK(featureOf(document, 3)["suppressed"] == true);
  CHECK_THAT(volume(document), WithinRel(blockVolume, 1e-9));
  document.setSuppressed(4, false);
  CHECK(featureOf(document, 3)["suppressed"] == false);
  CHECK_THAT(volume(document), WithinRel(drilled, 1e-9));

  document.remove(4);
  CHECK(document.state()["features"].size() == 2);
  CHECK_THAT(volume(document), WithinRel(blockVolume, 1e-9));
  const auto stats = document.solid()->stats();
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  document.undo();
  CHECK(document.state()["features"].size() == 4);
  CHECK(featureOf(document, 3)["owner"] == 4);
  CHECK_THAT(volume(document), WithinRel(drilled, 1e-9));

  // Made external, the sketch is a feature of its own: a second hole may use it, and it outlives the first.
  Json external = featureOf(document, 3)["params"];
  external.erase("internal");
  document.update(3, external);
  CHECK(!featureOf(document, 3).contains("owner"));
  document.add("hole", {{"sketch", 3}, {"diameter", 8.0}, {"depthLimit", "throughBody"}});
  CHECK(errorOf(document, 5).empty());
  Json internal = external;
  internal["internal"] = true;
  CHECK(contains(refusal([&] { document.update(3, internal); }), "sketch 3 is used by feature 4 (hole) and feature 5 (hole): it cannot be made internal"));
  CHECK(!featureOf(document, 3)["params"].contains("internal"));
  document.remove(4);
  CHECK(document.state()["features"].size() == 4);
  CHECK_THAT(volume(document), WithinRel(blockVolume - 2.0 * pi * 16.0 * height, 1e-9));
  checkSound(document);
}

TEST_CASE("a new internal sketch is accepted whatever uses the absolute coordinate system") {
  Document document;
  document.add("sketch", driven(40.0));
  document.add("sketch", driven(30.0));
  Json sketch = driven(20.0);
  sketch["internal"] = true;
  CHECK_NOTHROW(document.add("sketch", sketch));
  CHECK(document.state()["features"].size() == 3);
}
