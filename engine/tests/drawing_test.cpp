// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <map>
#include <numbers>
#include <string>
#include <vector>

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include "model/document.hpp"

namespace {

using Catch::Matchers::WithinAbs;
using model::Document;
using model::Json;

constexpr double pi = std::numbers::pi;

// A plate 100 x 60 x 20 with its four vertical edges blended R5 and four through holes D10.
Document plate() {
  Document document;
  document.add("block", {{"dx", 100.0}, {"dy", 60.0}, {"dz", 20.0}});
  document.add("edgeBlend", {{"edges", {"edge(box:1:xmin|box:1:ymin)", "edge(box:1:xmax|box:1:ymin)", "edge(box:1:xmax|box:1:ymax)",
                                         "edge(box:1:xmin|box:1:ymax)"}},
                             {"radius", 5.0}});
  Json sketch = {{"plane", {{"type", "face"}, {"name", "box:1:zmax"}}}, {"entities", Json::array()}, {"constraints", Json::array()}};
  std::uint32_t id = 0;
  for (const auto& [x, y] : {std::pair(20.0, 15.0), std::pair(80.0, 15.0), std::pair(20.0, 45.0), std::pair(80.0, 45.0)}) {
    sketch["entities"].push_back({{"id", ++id}, {"type", "point"}, {"x", x}, {"y", y}});
  }
  document.add("sketch", sketch);
  document.add("hole", {{"sketch", 3}, {"diameter", 10.0}, {"depthLimit", "throughBody"}});
  return document;
}

Document cylinder() {
  Document document;
  document.add("cylinder", {{"diameter", 20.0}, {"height", 30.0}});
  return document;
}

struct Summary {
  std::map<std::string, std::size_t> count;
  std::map<std::string, double> length;
  std::map<std::string, std::size_t> types;
  std::size_t total = 0;
};

Summary summarize(const Json& projection) {
  Summary summary;
  for (const auto& [category, curves] : projection.at("curves").items()) {
    summary.count[category] = curves.size();
    summary.length[category] = 0.0;
    summary.total += curves.size();
    for (const Json& curve : curves) {
      summary.length[category] += curve.at("length").get<double>();
      ++summary.types[curve.at("type").get<std::string>()];
    }
  }
  return summary;
}

Json view(const Document& document, const char* name, bool hidden = false, bool smooth = false) {
  return document.project({{"view", name}, {"options", {{"hidden", hidden}, {"smooth", smooth}}}});
}

void checkBounds(const Json& projection, double x0, double y0, double x1, double y1) {
  const Json& bounds = projection.at("bounds");
  CHECK_THAT(bounds["min"][0].get<double>(), WithinAbs(x0, 1e-6));
  CHECK_THAT(bounds["min"][1].get<double>(), WithinAbs(y0, 1e-6));
  CHECK_THAT(bounds["max"][0].get<double>(), WithinAbs(x1, 1e-6));
  CHECK_THAT(bounds["max"][1].get<double>(), WithinAbs(y1, 1e-6));
}

// A seam would be named after the wall on both of its sides.
bool hasSeam(const Json& projection) {
  for (const auto& [category, curves] : projection.at("curves").items()) {
    for (const Json& curve : curves) {
      const Json& source = curve.at("source");
      if (source.contains("name") && source["name"] == "edge(cylinder:1:wall|cylinder:1:wall)") {
        return true;
      }
      if (source.contains("name") && source["name"].get<std::string>().find("start") == std::string::npos &&
          source["name"].get<std::string>().find("end") == std::string::npos) {
        return true;
      }
    }
  }
  return false;
}

// The length of an ellipse between two parametric angles in degrees, by Simpson's rule.
double ellipseArc(double a, double b, double from, double to) {
  constexpr int steps = 20000;
  const double t0 = from * pi / 180.0;
  const double h = (to - from) * pi / 180.0 / steps;
  const auto speed = [&](double t) { return std::hypot(a * std::sin(t), b * std::cos(t)); };
  double sum = speed(t0) + speed(t0 + steps * h);
  for (int k = 1; k < steps; ++k) {
    sum += (k % 2 == 1 ? 4.0 : 2.0) * speed(t0 + k * h);
  }
  return sum * h / 3.0;
}

const Json* curveOf(const Json& projection, const char* category, const std::string& name) {
  for (const Json& curve : projection.at("curves").at(category)) {
    if (curve["source"].value("name", "") == name) {
      return &curve;
    }
  }
  return nullptr;
}

}  // namespace

TEST_CASE("the top view of a plate shows its outline and its holes as exact circles") {
  const Document part = plate();
  const Json top = view(part, "top");
  const Summary summary = summarize(top);
  CHECK(summary.count.at("visibleSharp") == 12);
  CHECK(summary.total == 12);
  CHECK(summary.types.at("circle") == 8);
  CHECK(summary.types.at("line") == 4);
  CHECK_THAT(summary.length.at("visibleSharp"), WithinAbs(2.0 * (90.0 + 50.0) + 2.0 * pi * 5.0 + 4.0 * 2.0 * pi * 5.0, 1e-6));
  checkBounds(top, 0.0, 0.0, 100.0, 60.0);
  std::size_t holes = 0;
  bool named = false;
  for (const Json& curve : top["curves"]["visibleSharp"]) {
    if (curve["type"] == "circle") {
      CHECK_THAT(curve["radius"].get<double>(), WithinAbs(5.0, 1e-9));
      holes += curve["endAngle"].get<double>() - curve["startAngle"].get<double>() > 359.0 ? 1 : 0;
    }
    if (curve["source"] == Json{{"type", "edge"}, {"name", "edge(box:1:zmax|hole:4:1:wall)"}, {"body", "1"}}) {
      named = true;
      CHECK_THAT(curve["center"][0].get<double>(), WithinAbs(20.0, 1e-9));
      CHECK_THAT(curve["center"][1].get<double>(), WithinAbs(15.0, 1e-9));
    }
  }
  CHECK(holes == 4);
  CHECK(named);
  // The bottom edges and the lower rims of the holes lie under the upper ones.
  CHECK(summarize(view(part, "top", true, true)).total == 12);
}

TEST_CASE("the front and right views of a plate show the holes as hidden silhouettes when asked") {
  const Document part = plate();
  const Json front = view(part, "front");
  Summary summary = summarize(front);
  CHECK(summary.count.at("visibleSharp") == 6);
  CHECK(summary.count.at("visibleSilhouette") == 2);
  CHECK(summary.total == 8);
  // The outline once, made of the edges of the top and bottom faces, of the
  // blends seen edge-on, and of the outlines of the blends at the ends.
  CHECK_THAT(summary.length.at("visibleSharp") + summary.length.at("visibleSilhouette"), WithinAbs(240.0, 1e-6));
  CHECK(summary.types.at("line") == 8);
  checkBounds(front, 0.0, 0.0, 100.0, 20.0);
  for (const Json& curve : front["curves"]["visibleSilhouette"]) {
    CHECK(curve["source"]["silhouette"]["face"]["name"].get<std::string>().starts_with("fillet:2:"));
  }

  const Json hidden = view(part, "front", true);
  summary = summarize(hidden);
  CHECK(summary.count.at("hiddenSilhouette") == 4);
  CHECK(summary.count.at("hiddenSharp") == 0);
  CHECK_THAT(summary.length.at("hiddenSilhouette"), WithinAbs(80.0, 1e-6));
  std::vector<double> places;
  for (const Json& curve : hidden["curves"]["hiddenSilhouette"]) {
    CHECK(curve["source"]["silhouette"]["face"]["name"].get<std::string>().starts_with("hole:4:"));
    places.push_back(curve["start"][0].get<double>());
  }
  std::sort(places.begin(), places.end());
  REQUIRE(places.size() == 4);
  CHECK_THAT(places[0], WithinAbs(15.0, 1e-9));
  CHECK_THAT(places[1], WithinAbs(25.0, 1e-9));
  CHECK_THAT(places[2], WithinAbs(75.0, 1e-9));
  CHECK_THAT(places[3], WithinAbs(85.0, 1e-9));

  const Json smooth = view(part, "front", false, true);
  summary = summarize(smooth);
  CHECK(summary.count.at("visibleSmooth") == 2);
  CHECK(summary.count.at("hiddenSilhouette") == 0);
  CHECK_THAT(summary.length.at("visibleSmooth"), WithinAbs(40.0, 1e-6));
  for (const Json& curve : smooth["curves"]["visibleSmooth"]) {
    CHECK(curve["source"]["name"].get<std::string>().starts_with("edge(box:1:ymin|fillet:2:"));
  }

  const Json right = view(part, "right", true);
  summary = summarize(right);
  CHECK(summary.count.at("visibleSharp") == 6);
  CHECK(summary.count.at("visibleSilhouette") == 2);
  CHECK(summary.count.at("hiddenSilhouette") == 4);
  CHECK(summary.total == 12);
  CHECK_THAT(summary.length.at("visibleSharp") + summary.length.at("visibleSilhouette"), WithinAbs(160.0, 1e-6));
  checkBounds(right, 0.0, 0.0, 60.0, 20.0);
}

TEST_CASE("the isometric view of a plate shows its circles as ellipses") {
  const Document part = plate();
  const Json iso = view(part, "isometric");
  const Summary summary = summarize(iso);
  CHECK(summary.count.at("visibleSharp") == 17);
  CHECK(summary.count.at("visibleSilhouette") == 2);
  CHECK(summary.total == 19);
  CHECK(summary.types.at("ellipse") == 11);
  CHECK(summary.types.at("line") == 8);
  // Straight edges along X and Y are shortened by sqrt(2/3); each ellipse is as long as its arc.
  double expected = 3.0 * (90.0 + 50.0) * std::sqrt(2.0 / 3.0);
  for (const Json& curve : iso["curves"]["visibleSharp"]) {
    if (curve["type"] == "ellipse") {
      const double arc = ellipseArc(curve["majorRadius"].get<double>(), curve["minorRadius"].get<double>(), curve["startAngle"].get<double>(),
                                    curve["endAngle"].get<double>());
      CHECK_THAT(curve["length"].get<double>(), WithinAbs(arc, 1e-9));
      expected += arc;
    }
  }
  CHECK_THAT(summary.length.at("visibleSharp"), WithinAbs(expected, 1e-9));
  // Each blend at an end is outlined along its height, 20 seen at the angle of the view.
  CHECK_THAT(summary.length.at("visibleSilhouette"), WithinAbs(2.0 * 20.0 * std::sqrt(2.0 / 3.0), 1e-6));
  checkBounds(iso, 2.0710678, -39.6290975, 111.0660172, 39.6290975);
  std::size_t rims = 0;
  for (const Json& curve : iso["curves"]["visibleSharp"]) {
    if (curve["type"] == "ellipse") {
      CHECK_THAT(curve["majorRadius"].get<double>(), WithinAbs(5.0, 1e-9));
      CHECK_THAT(curve["minorRadius"].get<double>(), WithinAbs(5.0 / std::numbers::sqrt3, 1e-9));
      rims += curve["source"]["name"].get<std::string>().starts_with("edge(box:1:zmax|hole:4:") ? 1 : 0;
    }
  }
  // The upper rim of each hole is seen whole, in one piece.
  CHECK(rims == 4);
  const Summary all = summarize(view(part, "isometric", true, true));
  CHECK(all.count.at("hiddenSharp") > 0);
  CHECK(all.count.at("hiddenSilhouette") > 0);
  CHECK(all.count.at("visibleSmooth") == 4);
}

TEST_CASE("a cylinder is drawn without its seam, its silhouettes named after its wall") {
  const Document part = cylinder();
  const Json wall = {{"silhouette", {{"face", {{"type", "face"}, {"name", "cylinder:1:wall"}, {"body", "1"}}}}}};

  const Json top = view(part, "top", true, true);
  Summary summary = summarize(top);
  CHECK(summary.total == 1);
  REQUIRE(summary.count.at("visibleSharp") == 1);
  CHECK(top["curves"]["visibleSharp"][0]["type"] == "circle");
  CHECK_THAT(top["curves"]["visibleSharp"][0]["radius"].get<double>(), WithinAbs(10.0, 1e-9));
  CHECK_THAT(summary.length.at("visibleSharp"), WithinAbs(20.0 * pi, 1e-9));
  checkBounds(top, -10.0, -10.0, 10.0, 10.0);

  // The seam runs at x = 10, along a silhouette.
  const Json front = view(part, "front", true, true);
  summary = summarize(front);
  CHECK(summary.count.at("visibleSharp") == 2);
  CHECK(summary.count.at("visibleSilhouette") == 2);
  CHECK(summary.total == 4);
  CHECK_THAT(summary.length.at("visibleSharp") + summary.length.at("visibleSilhouette"), WithinAbs(100.0, 1e-6));
  for (const Json& curve : front["curves"]["visibleSilhouette"]) {
    CHECK(curve["source"] == wall);
    CHECK(curve["type"] == "line");
  }
  CHECK_FALSE(hasSeam(front));
  checkBounds(front, -10.0, 0.0, 10.0, 30.0);

  const Json iso = view(part, "isometric", true);
  summary = summarize(iso);
  CHECK(summary.count.at("visibleSharp") == 2);
  CHECK(summary.count.at("visibleSilhouette") == 2);
  CHECK(summary.count.at("hiddenSharp") == 1);
  CHECK(summary.total == 5);
  CHECK(summary.types.at("ellipse") == 3);
  // The upper rim whole, the front half of the lower one, two outlines along the height.
  CHECK_THAT(summary.length.at("visibleSharp") + summary.length.at("visibleSilhouette"),
             WithinAbs(1.5 * ellipseArc(10.0, 10.0 / std::numbers::sqrt3, 0.0, 360.0) + 2.0 * 30.0 * std::sqrt(2.0 / 3.0), 1e-9));
  CHECK_FALSE(hasSeam(iso));
  checkBounds(iso, -10.0, -10.0 / std::numbers::sqrt3, 10.0, 30.2684001);
}

TEST_CASE("a view is given by a direction and an up vector") {
  const Document part = cylinder();
  const Json front = part.project({{"view", {{"direction", {0.0, 1.0, 0.0}}, {"up", {0.0, 0.0, 2.0}}}}});
  CHECK(front["right"] == Json{1.0, 0.0, 0.0});
  checkBounds(front, -10.0, 0.0, 10.0, 30.0);
  CHECK_THROWS(part.project({{"view", {{"direction", {0.0, 0.0, 1.0}}, {"up", {0.0, 0.0, 1.0}}}}}));
  CHECK_THROWS(part.project({{"view", "upside"}}));
}

// The plate of the study: 8 x 8 holes D10, their rims blended R1 on both sides, 198 faces.
TEST_CASE("timing of a projection on a plate of 64 blended holes", "[.timing]") {
  Document document;
  document.add("block", {{"dx", 180.0}, {"dy", 180.0}, {"dz", 10.0}});
  Json sketch = {{"plane", {{"type", "face"}, {"name", "box:1:zmax"}}}, {"entities", Json::array()}, {"constraints", Json::array()}};
  for (int i = 0; i < 8; ++i) {
    for (int j = 0; j < 8; ++j) {
      sketch["entities"].push_back({{"id", 1 + i * 8 + j}, {"type", "point"}, {"x", 20.0 + 20.0 * i}, {"y", 20.0 + 20.0 * j}});
    }
  }
  document.add("sketch", sketch);
  document.add("hole", {{"sketch", 2}, {"diameter", 10.0}, {"depthLimit", "throughBody"}});
  Json rims = Json::array();
  for (int p = 1; p <= 64; ++p) {
    rims.push_back("edge(box:1:zmax|hole:3:" + std::to_string(p) + ":wall)");
    rims.push_back("edge(box:1:zmin|hole:3:" + std::to_string(p) + ":wall)");
  }
  document.add("edgeBlend", {{"edges", rims}, {"radius", 1.0}});
  REQUIRE(document.state()["stats"]["faces"] == 198);
  for (const char* name : {"top", "isometric", "front"}) {
    const auto start = std::chrono::steady_clock::now();
    const Json projection = view(document, name, true, true);
    const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
    std::string counts;
    for (const auto& [category, curves] : projection["curves"].items()) {
      counts += category + "=" + std::to_string(curves.size()) + " ";
    }
    std::fprintf(stderr, "plate %s: %.3f s, %s\n", name, seconds, counts.c_str());
  }
}

TEST_CASE("arcs are counterclockwise from their start angle, seen from above or below") {
  const Document part = plate();
  const Json topView = view(part, "top");
  const Json* top = curveOf(topView, "visibleSharp", "edge(box:1:zmax|fillet:2:edge(box:1:xmin|box:1:ymin))");
  REQUIRE(top != nullptr);
  CHECK((*top)["type"] == "circle");
  CHECK_THAT((*top)["startAngle"].get<double>(), WithinAbs(180.0, 1e-9));
  CHECK_THAT((*top)["endAngle"].get<double>(), WithinAbs(270.0, 1e-9));
  CHECK_THAT((*top)["start"][0].get<double>(), WithinAbs(0.0, 1e-9));
  CHECK_THAT((*top)["start"][1].get<double>(), WithinAbs(5.0, 1e-9));
  CHECK_THAT((*top)["end"][0].get<double>(), WithinAbs(5.0, 1e-9));
  CHECK_THAT((*top)["end"][1].get<double>(), WithinAbs(0.0, 1e-9));
  // From below, y runs along -Y: the arc turns the other way round its edge.
  const Json bottomView = view(part, "bottom");
  const Json* bottom = curveOf(bottomView, "visibleSharp", "edge(box:1:zmin|fillet:2:edge(box:1:xmin|box:1:ymin))");
  REQUIRE(bottom != nullptr);
  CHECK_THAT((*bottom)["center"][0].get<double>(), WithinAbs(5.0, 1e-9));
  CHECK_THAT((*bottom)["center"][1].get<double>(), WithinAbs(-5.0, 1e-9));
  CHECK_THAT((*bottom)["startAngle"].get<double>(), WithinAbs(90.0, 1e-9));
  CHECK_THAT((*bottom)["endAngle"].get<double>(), WithinAbs(180.0, 1e-9));
  CHECK_THAT((*bottom)["start"][0].get<double>(), WithinAbs(5.0, 1e-9));
  CHECK_THAT((*bottom)["start"][1].get<double>(), WithinAbs(0.0, 1e-9));
}

TEST_CASE("an ellipse gives the angle of its major axis") {
  const Document part = plate();
  // Looking down at 45 degrees from the front, the view turned 30 degrees.
  const double s = std::sqrt(0.5);
  const Json up = {0.5, std::sqrt(0.75) * s, std::sqrt(0.75) * s};
  const Json turned = part.project({{"view", {{"direction", {0.0, s, -s}}, {"up", up}}}});
  const Json* rim = curveOf(turned, "visibleSharp", "edge(box:1:zmax|hole:4:1:wall)");
  REQUIRE(rim != nullptr);
  CHECK((*rim)["type"] == "ellipse");
  CHECK_THAT(std::abs((*rim)["rotation"].get<double>()), WithinAbs(30.0, 1e-9));
  CHECK_THAT((*rim)["majorRadius"].get<double>(), WithinAbs(5.0, 1e-9));
  CHECK_THAT((*rim)["minorRadius"].get<double>(), WithinAbs(5.0 * s, 1e-9));
  CHECK_THAT((*rim)["endAngle"].get<double>() - (*rim)["startAngle"].get<double>(), WithinAbs(360.0, 1e-9));
  CHECK_THAT((*rim)["length"].get<double>(), WithinAbs(ellipseArc(5.0, 5.0 * s, 0.0, 360.0), 1e-9));
}

TEST_CASE("a part without bodies projects to nothing, and a body is listed once") {
  Document empty;
  empty.add("sketch", {{"plane", {{"type", "datum"}, {"name", "XY"}}},
                       {"entities", {{{"id", 1}, {"type", "point"}, {"x", 1.0}, {"y", 2.0}}}},
                       {"constraints", Json::array()}});
  const Document part = cylinder();
  for (const Json& projection : {view(empty, "front", true, true), part.project({{"view", "top"}, {"bodies", Json::array()}})}) {
    CHECK(summarize(projection).total == 0);
    CHECK(projection["bounds"] == Json{{"min", {0.0, 0.0}}, {"max", {0.0, 0.0}}});
  }
  CHECK_THROWS(part.project({{"view", "top"}, {"bodies", {"1", "1"}}}));
  CHECK_THROWS(part.project({{"view", "top"}, {"bodies", {-1}}}));
  CHECK_THROWS(part.project({{"view", "top"}, {"bodies", {1.5}}}));
  CHECK(summarize(part.project({{"view", "top"}, {"bodies", {1}}})).total == 1);
}

TEST_CASE("a hidden edge behind a narrow gap in the edges in front of it is kept") {
  // Two blocks in front with a gap of 2 between them, a narrow wall in front
  // of the gap, and a long block behind, whose top edge is hidden all along.
  Document document;
  document.add("block", {{"origin", {0.0, 0.0, 0.0}}, {"dx", 52.1}, {"dy", 10.0}, {"dz", 10.0}, {"boolean", "none"}});
  document.add("block", {{"origin", {54.1, 0.0, 0.0}}, {"dx", 45.9}, {"dy", 10.0}, {"dz", 10.0}, {"boolean", "none"}});
  document.add("block", {{"origin", {51.6, -5.0, 0.0}}, {"dx", 3.0}, {"dy", 1.0}, {"dz", 20.0}, {"boolean", "none"}});
  document.add("block", {{"origin", {0.0, 20.0, 0.0}}, {"dx", 100.0}, {"dy", 10.0}, {"dz", 10.0}, {"boolean", "none"}});
  REQUIRE(document.bodies().size() == 4);
  const Json front = view(document, "front", true);
  double behind = 0.0;
  for (const Json& curve : front["curves"]["hiddenSharp"]) {
    if (curve["source"] == Json{{"type", "edge"}, {"name", "edge(box:4:ymin|box:4:zmax)"}, {"body", "4"}}) {
      behind += curve["length"].get<double>();
      CHECK_THAT(curve["start"][1].get<double>(), WithinAbs(10.0, 1e-9));
    }
  }
  CHECK_THAT(behind, WithinAbs(100.0, 1e-9));
  // Alone, the block behind is seen whole.
  const Json alone = document.project({{"view", "front"}, {"bodies", {"4"}}, {"options", {{"hidden", true}}}});
  const Summary summary = summarize(alone);
  CHECK(summary.count.at("visibleSharp") == 4);
  CHECK(summary.total == 4);
  CHECK(curveOf(alone, "visibleSharp", "edge(box:4:ymin|box:4:zmax)") != nullptr);
}

TEST_CASE("the outline of a rounded rim stays visible, and the profile of a blend inside a hole is hidden") {
  // A cylinder whose top edge is blended R3: a convex torus.
  Document round = cylinder();
  round.add("edgeBlend", {{"edges", {"edge(cylinder:1:end|cylinder:1:wall)"}}, {"radius", 3.0}});
  const auto outlined = [&](const char* name) {
    double length = 0.0;
    const Json projection = view(round, name);
    for (const Json& curve : projection["curves"]["visibleSilhouette"]) {
      if (curve["source"]["silhouette"]["face"]["name"].get<std::string>().starts_with("fillet:2:")) {
        length += curve["length"].get<double>();
      }
    }
    return length;
  };
  // Seen from the front, the blend is outlined by two quarter circles R3.
  CHECK_THAT(outlined("front"), WithinAbs(3.0 * pi, 1e-3));
  CHECK(outlined("isometric") > 2.0 * pi * 7.0 / 2.0);

  // A block with one hole whose rims are blended R1: seen from the front, the
  // profiles of the blends lie behind the material in front of the hole.
  Document holed;
  holed.add("block", {{"dx", 40.0}, {"dy", 40.0}, {"dz", 10.0}});
  holed.add("sketch", {{"plane", {{"type", "face"}, {"name", "box:1:zmax"}}},
                       {"entities", {{{"id", 1}, {"type", "point"}, {"x", 20.0}, {"y", 20.0}}}},
                       {"constraints", Json::array()}});
  holed.add("hole", {{"sketch", 2}, {"diameter", 10.0}, {"depthLimit", "throughBody"}});
  holed.add("edgeBlend", {{"edges", {"edge(box:1:zmax|hole:3:1:wall)", "edge(box:1:zmin|hole:3:1:wall)"}}, {"radius", 1.0}});
  const Json front = view(holed, "front", true);
  const Summary summary = summarize(front);
  CHECK(summary.count.at("visibleSilhouette") == 0);
  CHECK_THAT(summary.length.at("visibleSharp"), WithinAbs(100.0, 1e-6));
  std::size_t arcs = 0;
  for (const Json& curve : front["curves"]["hiddenSilhouette"]) {
    if (curve["source"]["silhouette"]["face"]["name"].get<std::string>().starts_with("fillet:4:")) {
      ++arcs;
      CHECK_THAT(curve["length"].get<double>(), WithinAbs(pi / 2.0, 1e-3));
    }
  }
  CHECK(arcs == 4);
}
