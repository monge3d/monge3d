// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "modeling_support.hpp"

using namespace support;

namespace {

// The block of `driven`: a rectangle 40 x 25 from the origin, its bottom side dimensioned w.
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

// The first curve the edges of the part project to on XY that `wanted` accepts.
template <typename Wanted>
Json projected(const Document& document, Wanted wanted) {
  const std::size_t edges = document.solid()->edgeNames().size();
  for (std::uint32_t id = 1; id <= edges; ++id) {
    const Json found = document.projectOnSketch({{"plane", datum("XY")}, {"objects", {{{"type", "edge"}, {"id", id}}}}});
    for (const Json& curve : found["curves"]) {
      if (wanted(curve)) {
        return curve;
      }
    }
  }
  return {};
}

const Json& entity(const Json& entities, std::uint32_t id) {
  for (const Json& one : entities) {
    if (one["id"] == id) {
      return one;
    }
  }
  FAIL("no entity " << id);
  return entities;
}

}  // namespace

TEST_CASE("a projected edge of a block follows the block, and a line constrained to it follows it") {
  Document document;
  document.add("sketch", driven(40.0));
  document.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  const Json right = projected(document, [](const Json& curve) {
    return curve["type"] == "line" && std::abs(curve["start"][0].get<double>() - 40.0) < 1e-9 && std::abs(curve["end"][0].get<double>() - 40.0) < 1e-9;
  });
  REQUIRE(right.is_object());
  CHECK(right["object"]["type"] == "edge");
  CHECK(right["object"].contains("name"));
  // An edge along the normal of the sketch projects to a point: it is refused with the reason.
  bool refusedOne = false;
  for (std::uint32_t id = 1; id <= document.solid()->edgeNames().size(); ++id) {
    const Json found = document.projectOnSketch({{"plane", datum("XY")}, {"objects", {{{"type", "edge"}, {"id", id}}}}});
    refusedOne = refusedOne || !found["refused"].empty();
  }
  CHECK(refusedOne);

  Json sketch = emptySketch(datum("XY"));
  sketch["entities"] = {point(101, right["start"][0].get<double>(), right["start"][1].get<double>()),
                        point(102, right["end"][0].get<double>(), right["end"][1].get<double>()),
                        {{"id", 103}, {"type", "line"}, {"p1", 101}, {"p2", 102}, {"projected", {{"object", right["object"]}, {"associative", true}}}},
                        point(201, 39.0, 1.0),
                        point(202, 30.0, 10.0),
                        line(203, 201, 202)};
  sketch["constraints"] = {{{"id", 301}, {"type", "coincident"}, {"refs", {201, 101}}},
                           {{"id", 302}, {"type", "perpendicular"}, {"refs", {203, 103}}},
                           {{"id", 303}, {"type", "length"}, {"refs", {203}}, {"value", 10.0}}};
  document.add("sketch", sketch);
  {
    const Json info = document.state()["features"][2]["info"];
    REQUIRE(info["solved"] == true);
    CHECK_FALSE(info.contains("lostProjections"));
    CHECK_THAT(entity(info["solvedEntities"], 201)["x"].get<double>(), WithinAbs(40.0, 1e-9));
    CHECK_THAT(entity(info["solvedEntities"], 202)["x"].get<double>(), WithinAbs(30.0, 1e-6));
  }

  // The block grows: the projection moves with its edge, and the line with the projection.
  document.update(1, driven(60.0));
  CHECK_THAT(volume(document), WithinRel(60.0 * 25.0 * 10.0, 1e-9));
  const Json info = document.state()["features"][2]["info"];
  REQUIRE(info["solved"] == true);
  CHECK_FALSE(info.contains("lostProjections"));
  CHECK_THAT(entity(info["solvedEntities"], 101)["x"].get<double>(), WithinAbs(60.0, 1e-9));
  CHECK_THAT(entity(info["solvedEntities"], 102)["x"].get<double>(), WithinAbs(60.0, 1e-9));
  CHECK_THAT(entity(info["solvedEntities"], 201)["x"].get<double>(), WithinAbs(60.0, 1e-9));
  CHECK_THAT(entity(info["solvedEntities"], 202)["x"].get<double>(), WithinAbs(50.0, 1e-6));
  // The projected line is held, and the line constrained to it has no freedom left.
  CHECK(info["dof"] == 0);
  // The edge is kept by its name, as the projection gave it.
  CHECK(document.state()["features"][2]["params"]["entities"][2]["projected"]["object"] == right["object"]);
}

TEST_CASE("a projected circle keeps the radius of its edge, and follows it, associative or not") {
  Document document;
  document.add("sketch", circle(datum("XY"), 5.0, 5.0, 3.0));
  document.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  const Json round = projected(document, [](const Json& curve) { return curve["type"] == "circle"; });
  REQUIRE(round.is_object());
  CHECK_THAT(round["radius"].get<double>(), WithinAbs(3.0, 1e-9));
  CHECK_THAT(round["center"][0].get<double>(), WithinAbs(5.0, 1e-9));
  CHECK_THAT(round["center"][1].get<double>(), WithinAbs(5.0, 1e-9));

  const auto withProjection = [&](bool associative) {
    Json sketch = emptySketch(datum("XY"));
    // Stored a little off, as a sketch saved before the model changed would be.
    sketch["entities"] = {point(101, 5.5, 5.0),
                          {{"id", 102}, {"type", "circle"}, {"center", 101}, {"radius", 2.5}, {"projected", {{"object", round["object"]}, {"associative", associative}}}},
                          point(201, 20.0, 5.0),
                          {{"id", 202}, {"type", "circle"}, {"center", 201}, {"radius", 1.0}}};
    sketch["constraints"] = {{{"id", 301}, {"type", "equalRadius"}, {"refs", {202, 102}}}};
    return sketch;
  };
  document.add("sketch", withProjection(true));
  Json info = document.state()["features"][2]["info"];
  REQUIRE(info["solved"] == true);
  CHECK_THAT(entity(info["solvedEntities"], 102)["radius"].get<double>(), WithinAbs(3.0, 1e-9));
  CHECK_THAT(entity(info["solvedEntities"], 101)["x"].get<double>(), WithinAbs(5.0, 1e-9));
  CHECK_THAT(entity(info["solvedEntities"], 202)["radius"].get<double>(), WithinAbs(3.0, 1e-9));

  document.update(1, circle(datum("XY"), 5.0, 5.0, 4.0));
  info = document.state()["features"][2]["info"];
  CHECK_THAT(entity(info["solvedEntities"], 102)["radius"].get<double>(), WithinAbs(4.0, 1e-9));
  CHECK_THAT(entity(info["solvedEntities"], 202)["radius"].get<double>(), WithinAbs(4.0, 1e-9));

  // Not associative: a fixed curve that stays as stored, the other circle equal to it.
  document.update(3, withProjection(false));
  info = document.state()["features"][2]["info"];
  REQUIRE(info["solved"] == true);
  CHECK_THAT(entity(info["solvedEntities"], 102)["radius"].get<double>(), WithinAbs(2.5, 1e-9));
  CHECK_THAT(entity(info["solvedEntities"], 101)["x"].get<double>(), WithinAbs(5.5, 1e-9));
  CHECK_THAT(entity(info["solvedEntities"], 202)["radius"].get<double>(), WithinAbs(2.5, 1e-9));
}

namespace {

// The sketch on XY holding only the projected arc `arc`: centre 101, ends 102 and 103, arc 104.
Json withArc(const Json& arc) {
  Json sketch = emptySketch(datum("XY"));
  sketch["entities"] = {point(101, arc["center"][0].get<double>(), arc["center"][1].get<double>()),
                        point(102, arc["start"][0].get<double>(), arc["start"][1].get<double>()),
                        point(103, arc["end"][0].get<double>(), arc["end"][1].get<double>()),
                        {{"id", 104}, {"type", "arc"}, {"center", 101}, {"p1", 102}, {"p2", 103}, {"projected", {{"object", arc["object"]}, {"associative", true}}}}};
  return sketch;
}

Json rightSide(const Document& document) {
  return projected(document, [](const Json& curve) {
    return curve["type"] == "line" && std::abs(curve["start"][0].get<double>() - 40.0) < 1e-9 && std::abs(curve["end"][0].get<double>() - 40.0) < 1e-9;
  });
}

}  // namespace

TEST_CASE("a projected arc of a blend lies on its circle, solves, depends on the blend and is lost with it") {
  Document document;
  document.add("sketch", driven(40.0));
  document.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  // A vertical edge of the block, which projects to a point.
  std::uint32_t vertical = 0;
  for (std::uint32_t id = 1; id <= document.solid()->edgeNames().size() && vertical == 0; ++id) {
    const Json found = document.projectOnSketch({{"plane", datum("XY")}, {"objects", {{{"type", "edge"}, {"id", id}}}}});
    if (!found["refused"].empty()) {
      vertical = id;
    }
  }
  REQUIRE(vertical != 0);
  const auto blend = document.add("edgeBlend", {{"edgeIds", {vertical}}, {"radius", 5.0}});
  const Json arc = projected(document, [](const Json& curve) { return curve["type"] == "arc"; });
  REQUIRE(arc.is_object());
  CHECK_THAT(arc["radius"].get<double>(), WithinAbs(5.0, 1e-9));
  const auto from = [&](const char* end) {
    return std::hypot(arc[end][0].get<double>() - arc["center"][0].get<double>(), arc[end][1].get<double>() - arc["center"][1].get<double>());
  };
  // Exactly on the circle, as the hold of its three points needs.
  CHECK_THAT(from("start"), WithinAbs(5.0, 1e-12));
  CHECK_THAT(from("end"), WithinAbs(5.0, 1e-12));

  const auto sketch = document.add("sketch", withArc(arc));
  Json info = infoOf(document, sketch);
  REQUIRE(info["solved"] == true);
  CHECK(info["dof"] == 0);
  CHECK_FALSE(info.contains("lostProjections"));

  // The edge is named after the blend: the sketch depends on it, and cannot come before it.
  const auto users = document.dependents(blend);
  CHECK(std::find(users.begin(), users.end(), sketch) != users.end());
  CHECK_THROWS(document.reorder(sketch, blend, false));

  // Deleting the blend loses the arc: it stays where it was, listed, and the sketch still solves.
  document.remove(blend);
  info = infoOf(document, sketch);
  REQUIRE(info["solved"] == true);
  CHECK(info["lostProjections"] == Json::array({104}));
  CHECK_THAT(entity(info["solvedEntities"], 102)["x"].get<double>(), WithinAbs(arc["start"][0].get<double>(), 1e-9));
}

TEST_CASE("a projected line stored the other way round keeps its ends when it follows its edge") {
  Document document;
  document.add("sketch", driven(40.0));
  document.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  const Json right = rightSide(document);
  REQUIRE(right.is_object());
  const double startY = right["start"][1].get<double>();
  const double endY = right["end"][1].get<double>();
  REQUIRE(std::abs(startY - endY) > 24.0);
  // p1 at the end of the edge, as after the edge was rebuilt the other way round.
  Json sketch = emptySketch(datum("XY"));
  sketch["entities"] = {point(101, 40.0, endY), point(102, 40.0, startY),
                        {{"id", 103}, {"type", "line"}, {"p1", 101}, {"p2", 102}, {"projected", {{"object", right["object"]}, {"associative", true}}}},
                        point(201, 45.0, endY)};
  sketch["constraints"] = {{{"id", 301}, {"type", "coincident"}, {"refs", {201, 101}}}};
  document.add("sketch", sketch);
  document.update(1, driven(60.0));
  const Json info = infoOf(document, 3);
  REQUIRE(info["solved"] == true);
  CHECK_THAT(entity(info["solvedEntities"], 101)["x"].get<double>(), WithinAbs(60.0, 1e-9));
  CHECK_THAT(entity(info["solvedEntities"], 101)["y"].get<double>(), WithinAbs(endY, 1e-9));
  CHECK_THAT(entity(info["solvedEntities"], 102)["y"].get<double>(), WithinAbs(startY, 1e-9));
  CHECK_THAT(entity(info["solvedEntities"], 201)["y"].get<double>(), WithinAbs(endY, 1e-9));
}

TEST_CASE("a face of a sheet projects to all its edges, free ones included") {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 30.0, 20.0));
  document.add("boundedPlane", {{"sketch", 1}});
  const Json found = document.projectOnSketch({{"plane", datum("XY")}, {"objects", {{{"type", "face"}, {"id", 1}}}}});
  REQUIRE(found["curves"].size() == 4);
  CHECK(found["refused"].empty());
  double perimeter = 0.0;
  for (const Json& curve : found["curves"]) {
    CHECK(curve["type"] == "line");
    perimeter += std::hypot(curve["end"][0].get<double>() - curve["start"][0].get<double>(), curve["end"][1].get<double>() - curve["start"][1].get<double>());
  }
  CHECK_THAT(perimeter, WithinAbs(100.0, 1e-9));
}

TEST_CASE("a constraint against a projected curve is the one blamed when the sketch cannot solve") {
  Document document;
  document.add("sketch", driven(40.0));
  document.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  const Json right = rightSide(document);
  REQUIRE(right.is_object());
  Json sketch = emptySketch(datum("XY"));
  sketch["entities"] = {point(101, right["start"][0].get<double>(), right["start"][1].get<double>()),
                        point(102, right["end"][0].get<double>(), right["end"][1].get<double>()),
                        {{"id", 103}, {"type", "line"}, {"p1", 101}, {"p2", 102}, {"projected", {{"object", right["object"]}, {"associative", true}}}}};
  sketch["constraints"] = {{{"id", 301}, {"type", "horizontal"}, {"refs", {103}}}};
  document.add("sketch", sketch);
  const Json info = infoOf(document, 3);
  CHECK(info["solved"] == false);
  CHECK(info["failed"] == Json::array({301}));
}

TEST_CASE("an intersection point follows the circle it pierces, an intersection curve the face it cuts") {
  Document document;
  document.add("sketch", circle(datum("XY"), 0.0, 3.0, 10.0));
  document.add("extrude", {{"sketch", 1}, {"end", 20.0}});
  CHECK_THAT(volume(document), WithinRel(std::numbers::pi * 100.0 * 20.0, 1e-9));
  const auto cut = [&](const char* type, std::uint32_t id) {
    return document.projectOnSketch({{"plane", datum("XZ")}, {"objects", {{{"type", type}, {"id", id}}}}, {"intersect", true}});
  };
  const double half = std::sqrt(100.0 - 9.0);
  // The circle at the top crosses XZ twice, at 20 from the base; an edge along the plane is refused.
  Json crossing;
  bool refusedOne = false;
  for (std::uint32_t id = 1; id <= document.solid()->edgeNames().size(); ++id) {
    const Json found = cut("edge", id);
    refusedOne = refusedOne || !found["refused"].empty();
    if (found["curves"].size() == 2 && std::abs(std::abs(found["curves"][0]["start"][1].get<double>()) - 20.0) < 1e-9) {
      crossing = found["curves"][0];
      CHECK(found["curves"][1]["intersect"] == 1);
      for (const Json& point : found["curves"]) {
        CHECK(point["type"] == "point");
        CHECK_THAT(std::abs(point["start"][0].get<double>()), WithinAbs(half, 1e-7));
      }
    }
  }
  CHECK(refusedOne);
  REQUIRE(crossing.is_object());
  CHECK(crossing["intersect"] == 0);
  // The side of the cylinder is cut in two lines 20 long; a cap in one line, its chord.
  Json side;
  for (std::uint32_t id = 1; id <= document.solid()->faceNames().size(); ++id) {
    const Json found = cut("face", id);
    if (found["curves"].size() == 2) {
      side = found["curves"][0];
      for (const Json& curve : found["curves"]) {
        REQUIRE(curve["type"] == "line");
        const double dx = curve["end"][0].get<double>() - curve["start"][0].get<double>();
        const double dy = curve["end"][1].get<double>() - curve["start"][1].get<double>();
        CHECK_THAT(std::hypot(dx, dy), WithinAbs(20.0, 1e-7));
        CHECK_THAT(std::abs(curve["start"][0].get<double>()), WithinAbs(half, 1e-7));
      }
    } else if (found["curves"].size() == 1) {
      const Json& chord = found["curves"][0];
      CHECK_THAT(std::abs(chord["end"][0].get<double>() - chord["start"][0].get<double>()), WithinAbs(2.0 * half, 1e-7));
    }
  }
  REQUIRE(side.is_object());
  CHECK(side["object"]["type"] == "face");

  Json sketch = emptySketch(datum("XZ"));
  const Json pierced = {{"object", crossing["object"]}, {"associative", true}, {"intersect", 0}};
  const Json sided = {{"object", side["object"]}, {"associative", true}, {"intersect", 0}};
  sketch["entities"] = {{{"id", 101}, {"type", "point"}, {"x", crossing["start"][0]}, {"y", crossing["start"][1]}, {"projected", pierced}},
                        point(102, side["start"][0].get<double>(), side["start"][1].get<double>()),
                        point(103, side["end"][0].get<double>(), side["end"][1].get<double>()),
                        {{"id", 104}, {"type", "line"}, {"p1", 102}, {"p2", 103}, {"projected", sided}}};
  document.add("sketch", sketch);
  CHECK(document.state()["features"][2]["info"]["dof"] == 0);

  // The circle grows: the point and the line move to where the model meets the plane now.
  document.update(1, circle(datum("XY"), 0.0, 3.0, 12.0));
  CHECK_THAT(volume(document), WithinRel(std::numbers::pi * 144.0 * 20.0, 1e-9));
  const Json info = document.state()["features"][2]["info"];
  REQUIRE(info["solved"] == true);
  CHECK_FALSE(info.contains("lostProjections"));
  const double wider = std::sqrt(144.0 - 9.0);
  CHECK_THAT(std::abs(entity(info["solvedEntities"], 101)["x"].get<double>()), WithinAbs(wider, 1e-7));
  CHECK_THAT(std::abs(entity(info["solvedEntities"], 101)["y"].get<double>()), WithinAbs(20.0, 1e-7));
  CHECK_THAT(std::abs(entity(info["solvedEntities"], 102)["x"].get<double>()), WithinAbs(wider, 1e-7));
  CHECK_THAT(std::abs(entity(info["solvedEntities"], 103)["x"].get<double>()), WithinAbs(wider, 1e-7));
  CHECK(info["dof"] == 0);
}
