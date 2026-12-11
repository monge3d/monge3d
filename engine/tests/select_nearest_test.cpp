// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "assembly_support.hpp"

#include <cmath>
#include <numbers>

using namespace assembled;

namespace {

bool contains(const std::string& text, const std::string& part) { return text.find(part) != std::string::npos; }

// A block 40 x 30 x 20 with a groove 4 wide and 4 deep across its top along Y at x 18 to 22, which
// cuts the top face in two, a hole of diameter 6 through it at (10, 15), and the vertical edge at
// x 40, y 0 rounded with a radius of 3.
std::uint32_t groovedBlock(Session& session) {
  const auto doc = blockPart(session, "grooved", 40.0, 30.0, 20.0);
  const auto add = [&](const std::string& type, const Json& params) {
    const Json result = call(session, "feature.add", {{"doc", doc}, {"type", type}, {"params", params}});
    REQUIRE(errorOf(result).empty());
  };
  add("block", {{"origin", {18.0, 0.0, 16.0}}, {"dx", 4.0}, {"dy", 30.0}, {"dz", 4.0}, {"boolean", "subtract"}});
  add("cylinder", {{"point", {10.0, 15.0, 0.0}}, {"diameter", 6.0}, {"height", 20.0}, {"boolean", "subtract"}});
  add("edgeBlend", {{"edges", {"edge(box:1:xmax|box:1:ymin)"}}, {"radius", 3.0}});
  return doc;
}

Json nearest(Session& session, std::uint32_t doc, Json hint) {
  hint["doc"] = doc;
  return call(session, "select.nearest", std::move(hint));
}

std::string named(Session& session, std::uint32_t doc, Json hint) {
  const Json result = nearest(session, doc, std::move(hint));
  REQUIRE(errorOf(result).empty());
  return result["name"].get<std::string>();
}

}  // namespace

TEST_CASE("select.nearest names the faces of a part from a point on each") {
  Session session{"test"};
  const auto doc = groovedBlock(session);
  const Json body = call(session, "measure.body", {{"doc", doc}});
  // 40 * 30 * 20 less the groove (4 * 4 * 30), the hole (pi * 9 * 20) and the corner (9 - 9 pi / 4) * 20.
  const double volume = 24000.0 - 480.0 - std::numbers::pi * 9.0 * 20.0 - (9.0 - 9.0 * std::numbers::pi / 4.0) * 20.0;
  CHECK_THAT(body["volume"].get<double>(), WithinAbs(volume, 1e-3));
  const Json names = call(session, "doc.names", {{"doc", doc}});
  // Six faces of the block with its top in two pieces, three of the groove, the hole and the blend.
  REQUIRE(names["faces"].size() == 12);
  std::vector<std::string> tops;
  for (const auto& name : names["faces"]) {
    if (name.get<std::string>().starts_with("box:1:zmax;(")) {
      tops.push_back(name.get<std::string>());
    }
  }
  REQUIRE(tops.size() == 2);

  CHECK(named(session, doc, {{"type", "face"}, {"at", {40.0, 15.0, 10.0}}}) == "box:1:xmax");
  CHECK(named(session, doc, {{"type", "face"}, {"at", {20.0, 15.0, 16.0}}}) == "box:2:zmin");
  CHECK(named(session, doc, {{"type", "face"}, {"at", {13.0, 15.0, 10.0}}}) == "cylinder:3:wall");
  CHECK(named(session, doc, {{"type", "face"}, {"at", {10.0, 18.0, 5.0}}, {"normal", {0.0, -1.0, 0.0}}}) == "cylinder:3:wall");
  const double diagonal = 3.0 / std::numbers::sqrt2;
  CHECK(named(session, doc, {{"type", "face"}, {"at", {37.0 + diagonal, 3.0 - diagonal, 10.0}}}) == "fillet:4:edge(box:1:xmax|box:1:ymin)");
  // Each piece of the top cut by the groove answers for its side.
  const std::string left = named(session, doc, {{"type", "face"}, {"at", {3.0, 25.0, 20.0}}});
  const std::string right = named(session, doc, {{"type", "face"}, {"at", {30.0, 15.0, 20.0}}});
  CHECK(left != right);
  CHECK(std::find(tops.begin(), tops.end(), left) != tops.end());
  CHECK(std::find(tops.begin(), tops.end(), right) != tops.end());

  const Json off = nearest(session, doc, {{"type", "face"}, {"at", {40.004, 15.0, 10.0}}});
  REQUIRE(errorOf(off).empty());
  CHECK(off["name"] == "box:1:xmax");
  CHECK(off["type"] == "face");
  CHECK(off["body"].is_string());
  CHECK_THAT(off["distance"].get<double>(), WithinAbs(0.004, 1e-7));
}

TEST_CASE("select.nearest refuses a point on two faces, unless a normal tells them apart, and a point far from all") {
  Session session{"test"};
  const auto doc = groovedBlock(session);
  const std::string corner = errorOf(nearest(session, doc, {{"type", "face"}, {"at", {40.0, 15.0, 20.0}}}));
  CHECK(contains(corner, "2 faces lie within 0.01 mm"));
  CHECK(contains(corner, "box:1:xmax"));
  CHECK(contains(corner, "box:1:zmax;("));
  CHECK(named(session, doc, {{"type", "face"}, {"at", {40.0, 15.0, 20.0}}, {"normal", {1.0, 0.0, 0.0}}}) == "box:1:xmax");
  CHECK(named(session, doc, {{"type", "face"}, {"at", {40.0, 15.0, 20.0}}, {"normal", {0.0, 0.0, 2.0}}}).starts_with("box:1:zmax;("));
  // The opposite normal is no face of the point.
  const std::string turned = errorOf(nearest(session, doc, {{"type", "face"}, {"at", {40.0, 15.0, 10.0}}, {"normal", {-1.0, 0.0, 0.0}}}));
  CHECK(contains(turned, "has that normal; near it: box:1:xmax"));
  CHECK(contains(errorOf(nearest(session, doc, {{"type", "face"}, {"at", {100.0, 100.0, 100.0}}})), "no face within 0.01 mm"));
  CHECK(contains(errorOf(nearest(session, doc, {{"type", "face"}, {"at", {40.5, 15.0, 10.0}}})), "no face within"));
  CHECK(named(session, doc, {{"type", "face"}, {"at", {40.5, 15.0, 10.0}}, {"tolerance", 1.0}}) == "box:1:xmax");
  CHECK(contains(errorOf(nearest(session, doc, {{"type", "edge"}, {"at", {0.0, 0.0, 0.0}}, {"normal", {0.0, 0.0, 1.0}}})), "normal goes with a face"));
  CHECK(contains(errorOf(nearest(session, doc, {{"type", "vertex"}, {"at", {0.0, 0.0, 0.0}}})), "type is face or edge"));
  CHECK(contains(errorOf(nearest(session, doc, {{"type", "face"}, {"at", {0.0, 0.0, 0.0}}, {"body", "nobody"}})), "no body nobody"));
}

TEST_CASE("select.nearest names an edge from a point, its ends telling apart the edges of a vertex") {
  Session session{"test"};
  const auto doc = groovedBlock(session);
  // The blend shortened the edge under the face x = 40 to start at y = 3.
  const Json ends = {{40.0, 3.0, 0.0}, {40.0, 30.0, 0.0}};
  CHECK(named(session, doc, {{"type", "edge"}, {"at", {40.0, 15.0, 0.0}}}) == "edge(box:1:xmax|box:1:zmin)");
  CHECK(named(session, doc, {{"type", "edge"}, {"at", {40.0, 15.0, 0.0}}, {"ends", ends}}) == "edge(box:1:xmax|box:1:zmin)");
  CHECK(named(session, doc, {{"type", "edge"}, {"at", {40.0, 15.0, 0.0}}, {"ends", {ends[1], ends[0]}}}) == "edge(box:1:xmax|box:1:zmin)");
  const std::string wrong = errorOf(nearest(session, doc, {{"type", "edge"}, {"at", {40.0, 15.0, 0.0}}, {"ends", {{40.0, 3.0, 0.0}, {40.0, 30.0, 20.0}}}}));
  CHECK(contains(wrong, "has those ends; near it: edge(box:1:xmax|box:1:zmin)"));

  // Three edges meet at the corner (40, 30, 0).
  CHECK(contains(errorOf(nearest(session, doc, {{"type", "edge"}, {"at", {40.0, 30.0, 0.0}}})), "3 edges lie within"));
  CHECK(named(session, doc, {{"type", "edge"}, {"at", {40.0, 30.0, 0.0}}, {"ends", ends}}) == "edge(box:1:xmax|box:1:zmin)");
  CHECK(named(session, doc, {{"type", "edge"}, {"at", {40.0, 30.0, 0.0}}, {"ends", {{40.0, 30.0, 20.0}, {40.0, 30.0, 0.0}}}}) == "edge(box:1:xmax|box:1:ymax)");
  CHECK(named(session, doc, {{"type", "edge"}, {"at", {40.0, 30.0, 0.0}}, {"ends", {{0.0, 30.0, 0.0}, {40.0, 30.0, 0.0}}}}) == "edge(box:1:ymax|box:1:zmin)");

  // The circle where the hole leaves the bottom: closed, its two ends one point.
  const double diagonal = 3.0 / std::numbers::sqrt2;
  const Json onCircle = {10.0 + diagonal, 15.0 + diagonal, 0.0};
  CHECK(named(session, doc, {{"type", "edge"}, {"at", onCircle}}) == "edge(box:1:zmin|cylinder:3:wall)");
  CHECK(named(session, doc, {{"type", "edge"}, {"at", onCircle}, {"ends", {{13.0, 15.0, 0.0}, {13.0, 15.0, 0.0}}}}) == "edge(box:1:zmin|cylinder:3:wall)");
  CHECK(contains(errorOf(nearest(session, doc, {{"type", "edge"}, {"at", onCircle}, {"ends", ends}})), "has those ends"));
  // An edge of the blend, which ends on the faces it replaced.
  CHECK(named(session, doc, {{"type", "edge"}, {"at", {40.0, 3.0, 10.0}}}) == "edge(box:1:xmax|fillet:4:edge(box:1:xmax|box:1:ymin))");
  CHECK(contains(errorOf(nearest(session, doc, {{"type", "edge"}, {"at", {100.0, 0.0, 0.0}}})), "no edge within 0.01 mm"));
}

TEST_CASE("select.nearest leaves out the seam of a periodic face, which no other modeler records") {
  Session session{"test"};
  const auto doc = groovedBlock(session);
  // The wall of the hole closes on itself along x = 13, where the circles have their vertex.
  CHECK(named(session, doc, {{"type", "edge"}, {"at", {13.0, 15.0, 0.0}}}) == "edge(box:1:zmin|cylinder:3:wall)");
  CHECK(contains(errorOf(nearest(session, doc, {{"type", "edge"}, {"at", {13.0, 15.0, 10.0}}})), "no edge within 0.01 mm"));
  CHECK(named(session, doc, {{"type", "face"}, {"at", {13.0, 15.0, 10.0}}, {"normal", {-1.0, 0.0, 0.0}}}) == "cylinder:3:wall");
}

namespace {

// Simpson's rule over [a, b], for the measures of a chamfer that a plane across the circle ends.
template <typename F>
double integral(F f, double a, double b) {
  const int n = 2000;
  const double h = (b - a) / n;
  double sum = f(a) + f(b);
  for (int k = 1; k < n; ++k) {
    sum += f(a + k * h) * (k % 2 ? 4.0 : 2.0);
  }
  return sum * h / 3.0;
}

}  // namespace

TEST_CASE("select.nearest gives the pieces a seam parts a recorded edge into, which a chamfer takes") {
  Session session{"test"};
  // A cylinder of radius 3 and height 10, whose wall closes along x = 3, and a slot 1.2 wide and 2 deep across
  // its top along Y: the top circle leaves two arcs, the one through (3, 0, 10) parted there by the seam.
  const double radius = 3.0;
  const double height = 10.0;
  const double half = 0.6;
  const double depth = 2.0;
  const auto doc = cylinderPart(session, "slotted", 2.0 * radius, height);
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"origin", {-half, -5.0, height - depth}}, {"dx", 2.0 * half}, {"dy", 10.0}, {"dz", 3.0}, {"boolean", "subtract"}}}})).empty());
  const double reach = std::sqrt(radius * radius - half * half);
  const Json ends = {{half, -reach, height}, {half, reach, height}};
  const Json middle = {radius, 0.0, height};

  const Json whole = nearest(session, doc, {{"type", "edge"}, {"at", middle}, {"ends", ends}});
  CHECK(contains(errorOf(whole), "has those ends"));
  const Json found = nearest(session, doc, {{"type", "edge"}, {"at", middle}, {"ends", ends}, {"pieces", true}});
  REQUIRE(errorOf(found) == "");
  REQUIRE(found["names"].size() == 2);
  CHECK(found["names"][0] != found["names"][1]);
  CHECK(found["name"] == found["names"][0]);
  // Other ends are no chain of those pieces, and the other arc, one edge, answers alone.
  CHECK(contains(errorOf(nearest(session, doc, {{"type", "edge"}, {"at", middle}, {"ends", {{half, -reach, height}, {radius, 0.0, 0.0}}}, {"pieces", true}})), "has those ends"));
  const Json other = nearest(session, doc, {{"type", "edge"}, {"at", {-radius, 0.0, height}}, {"ends", {{-half, -reach, height}, {-half, reach, height}}}, {"pieces", true}});
  REQUIRE(errorOf(other).empty());
  CHECK_FALSE(other.contains("names"));
  CHECK(contains(errorOf(nearest(session, doc, {{"type", "edge"}, {"at", middle}, {"pieces", true}})), "pieces is true or false, with ends"));

  const Json before = call(session, "doc.state", {{"doc", doc}})["stats"];
  const double strip = 2.0 * (half * reach + radius * radius * std::asin(half / radius));
  const double window = 2.0 * radius * std::asin(half / radius) * depth;
  CHECK_THAT(before["volume"].get<double>(), WithinAbs(std::numbers::pi * radius * radius * height - strip * depth, 1e-6));
  const double area = 2.0 * std::numbers::pi * radius * (height + radius) - strip - 2.0 * window + strip + 2.0 * (2.0 * reach * depth);
  CHECK_THAT(before["area"].get<double>(), WithinAbs(area, 1e-6));
  // Bottom, wall, two pieces of the top, the floor and two sides of the slot.
  CHECK(before["faces"] == 7);
  // The bottom circle, the seam, three pieces of the top circle, two lines where the sides meet the top, four
  // where they meet the wall, two where they meet the floor and two arcs where the floor meets the wall.
  CHECK(before["edges"] == 15);

  const double d = 0.5;
  const Json chamfer = call(session, "feature.add", {{"doc", doc}, {"type", "chamfer"}, {"params", {{"edges", found["names"]}, {"distance", d}}}});
  REQUIRE(errorOf(chamfer) == "");
  const Json after = call(session, "doc.state", {{"doc", doc}})["stats"];
  CHECK(after["valid"] == true);
  // The triangle of the chamfer at radius r, r - (R - d) high, swept over the angles where x > half.
  const double inner = radius - d;
  const auto angle = [&](double r) { return 2.0 * std::acos(half / r); };
  const double removed = integral([&](double r) { return angle(r) * r * (r - inner); }, inner, radius);
  CHECK_THAT(after["volume"].get<double>(), WithinAbs(before["volume"].get<double>() - removed, 1e-6));
  const double top = integral([&](double r) { return angle(r) * r; }, inner, radius);
  const double band = angle(radius) * radius * d;
  const double cone = std::numbers::sqrt2 * top;
  const double side = 2.0 * integral([&](double r) { return (r - inner) * r / std::sqrt(r * r - half * half); }, inner, radius);
  CHECK_THAT(after["area"].get<double>(), WithinAbs(before["area"].get<double>() - top - band + cone - side, 1e-5));
  // A face of the chamfer along each piece; each piece of the top circle becomes two, one on the top and one on
  // the wall, with the edge the two faces of the chamfer share and two short ones on the side of the slot.
  CHECK(after["faces"] == 9);
  CHECK(after["edges"] == 20);
}

TEST_CASE("select.nearest answers names that features take as references") {
  Session session{"test"};
  const auto doc = groovedBlock(session);
  const Json before = call(session, "doc.state", {{"doc", doc}})["stats"];
  const std::string edge = named(session, doc, {{"type", "edge"}, {"at", {0.0, 15.0, 0.0}}, {"ends", {{0.0, 0.0, 0.0}, {0.0, 30.0, 0.0}}}});
  const Json blend = call(session, "feature.add", {{"doc", doc}, {"type", "edgeBlend"}, {"params", {{"edges", {edge}}, {"radius", 2.0}}}});
  REQUIRE(errorOf(blend).empty());
  const Json after = call(session, "doc.state", {{"doc", doc}})["stats"];
  CHECK(after["valid"] == true);
  CHECK(after["faces"].get<int>() == before["faces"].get<int>() + 1);
  // A straight blend of radius 2 along 30 mm takes (4 - pi) square millimetres of section.
  CHECK_THAT(after["volume"].get<double>(), WithinAbs(before["volume"].get<double>() - (4.0 - std::numbers::pi) * 30.0, 1e-3));

  // A piece of the top split by the groove carries a sketch, and an edge of the blend a chamfer.
  const std::string left = named(session, doc, {{"type", "face"}, {"at", {3.0, 25.0, 20.0}}, {"normal", {0.0, 0.0, 1.0}}});
  const Json plane = call(session, "doc.plane", {{"doc", doc}, {"plane", {{"type", "face"}, {"name", left}}}});
  REQUIRE(errorOf(plane).empty());
  CHECK_THAT(plane["frame"]["origin"][2].get<double>(), WithinAbs(20.0, 1e-9));
  const double diagonal = 3.0 / std::numbers::sqrt2;
  const std::string rim = named(session, doc, {{"type", "edge"}, {"at", {37.0 + diagonal, 3.0 - diagonal, 20.0}}});
  const Json chamfer = call(session, "feature.add", {{"doc", doc}, {"type", "chamfer"}, {"params", {{"edges", {rim}}, {"distance", 0.5}}}});
  CHECK(errorOf(chamfer).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["stats"]["valid"] == true);
}
