// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "assembly_support.hpp"

using namespace assembled;

namespace {

bool contains(const std::string& text, const std::string& part) { return text.find(part) != std::string::npos; }

// Three cylinders of radii 5, 10 and 15 along Z, apart from one another: three bodies.
std::uint32_t threeCylinders(Session& session) {
  const auto doc = newPart(session, "rounds");
  const std::array<double, 3> radii = {5.0, 10.0, 15.0};
  for (std::size_t k = 0; k < radii.size(); ++k) {
    const Json params = {{"point", {60.0 * static_cast<double>(k), 0.0, 0.0}}, {"diameter", 2.0 * radii.at(k)}, {"height", 10.0}};
    REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "cylinder"}, {"params", params}})).empty());
  }
  return doc;
}

std::vector<std::uint32_t> found(Session& session, Json params) {
  const Json result = call(session, "select.query", std::move(params));
  REQUIRE(errorOf(result).empty());
  CHECK(result["count"] == result["ids"].size());
  return result["ids"].get<std::vector<std::uint32_t>>();
}

}  // namespace

TEST_CASE("select.query finds faces by surface type and radius range") {
  Session session{"test"};
  const auto doc = threeCylinders(session);
  const Json state = call(session, "doc.state", {{"doc", doc}});
  REQUIRE(state["bodies"].size() == 3);
  const Json names = call(session, "doc.names", {{"doc", doc}});
  REQUIRE(names["faces"].size() == 9);
  // Each cylinder has two circles and its seam.
  REQUIRE(names["edges"].size() == 9);

  CHECK(found(session, {{"doc", doc}, {"kind", "face"}, {"surface", {"cylinder"}}}).size() == 3);
  CHECK(found(session, {{"doc", doc}, {"kind", "face"}, {"surface", {"plane"}}}).size() == 6);
  const auto middle = found(session, {{"doc", doc}, {"kind", "face"}, {"surface", {"cylinder"}}, {"radius", {{"min", 8.0}, {"max", 12.0}}}});
  REQUIRE(middle.size() == 1);
  // The face found is a face of the second body.
  const std::uint32_t first = state["bodies"][1]["firstFace"].get<std::uint32_t>();
  CHECK(middle[0] >= first);
  CHECK(middle[0] < first + state["bodies"][1]["faceCount"].get<std::uint32_t>());
  CHECK(found(session, {{"doc", doc}, {"kind", "face"}, {"radius", {{"min", 10.0}}}}).size() == 2);
  CHECK(found(session, {{"doc", doc}, {"kind", "edge"}, {"curve", {"circle"}}, {"radius", {{"min", 8.0}, {"max", 12.0}}}}).size() == 2);
  CHECK(found(session, {{"doc", doc}, {"kind", "edge"}, {"curve", {"line"}}}).size() == 3);
}

TEST_CASE("select.query finds bodies, and their faces, by colour, layer and material") {
  Session session{"test"};
  const auto doc = threeCylinders(session);
  const Json state = call(session, "doc.state", {{"doc", doc}});
  const std::string second = state["bodies"][1]["name"].get<std::string>();
  const std::string third = state["bodies"][2]["name"].get<std::string>();
  REQUIRE(errorOf(call(session, "body.setAttributes", {{"doc", doc}, {"body", second}, {"attributes", {{"color", {1.0, 0.0, 0.0}}}}})).empty());
  REQUIRE(errorOf(call(session, "body.setAttributes", {{"doc", doc}, {"body", third}, {"attributes", {{"color", {0.9, 0.05, 0.0}}, {"layer", 7}}}})).empty());

  CHECK(found(session, {{"doc", doc}, {"kind", "body"}, {"color", {1.0, 0.0, 0.0}}}) == std::vector<std::uint32_t>{2});
  CHECK(found(session, {{"doc", doc}, {"kind", "body"}, {"color", {{"rgb", {1.0, 0.0, 0.0}}, {"tolerance", 0.1}}}}) == std::vector<std::uint32_t>{2, 3});
  CHECK(found(session, {{"doc", doc}, {"kind", "face"}, {"color", {1.0, 0.0, 0.0}}}).size() == 3);
  CHECK(found(session, {{"doc", doc}, {"kind", "body"}, {"layers", {7}}}) == std::vector<std::uint32_t>{3});
  CHECK(found(session, {{"doc", doc}, {"kind", "body"}, {"layers", {1, 7}}}).size() == 3);
  CHECK(found(session, {{"doc", doc}, {"kind", "edge"}, {"layers", {7}}}).size() == 3);
  // Every condition given must hold.
  CHECK(found(session, {{"doc", doc}, {"kind", "face"}, {"layers", {7}}, {"surface", {"cylinder"}}, {"radius", {{"max", 12.0}}}}).empty());

  REQUIRE(errorOf(call(session, "material.assign", {{"doc", doc}, {"bodies", Json::array({state["bodies"][0]["name"]})}, {"material", "Aluminium 6061-T6"}})).empty());
  CHECK(found(session, {{"doc", doc}, {"kind", "body"}, {"material", "aluminium 6061-t6"}}) == std::vector<std::uint32_t>{1});
}

TEST_CASE("select.query finds faces by normal and by place, in the part or where a placement puts it") {
  Session session{"test"};
  const auto doc = blockPart(session, "block", 40.0, 30.0, 20.0);
  const auto one = [&](Json params) {
    params["doc"] = doc;
    const auto ids = found(session, std::move(params));
    REQUIRE(ids.size() == 1);
    return ids[0];
  };
  const Json names = call(session, "doc.names", {{"doc", doc}});
  const auto nameOf = [&](std::uint32_t id) { return names["faces"][id - 1].get<std::string>(); };

  CHECK(nameOf(one({{"kind", "face"}, {"normal", {0.0, 0.0, 1.0}}})) == "box:1:zmax");
  CHECK(nameOf(one({{"kind", "face"}, {"normal", {{"direction", {-2.0, 0.0, 0.0}}}}})) == "box:1:xmin");
  // 5.7 degrees from the top, 84.3 from the back.
  CHECK(nameOf(one({{"kind", "face"}, {"normal", {{"direction", {0.0, 0.1, 1.0}}, {"tolerance", 80.0}}}})) == "box:1:zmax");
  CHECK(found(session, {{"doc", doc}, {"kind", "face"}, {"normal", {{"direction", {0.0, 0.1, 1.0}}, {"tolerance", 85.0}}}}).size() == 2);
  CHECK(found(session, {{"doc", doc}, {"kind", "face"}, {"normal", {{"direction", {0.0, 0.1, 1.0}}, {"tolerance", 1.0}}}}).empty());

  // The face whose middle lies furthest along a direction: of every face, then of the planes facing down.
  CHECK(nameOf(one({{"kind", "face"}, {"extreme", {0.0, 0.0, 1.0}}})) == "box:1:zmax");
  CHECK(nameOf(one({{"kind", "face"}, {"extreme", {{"direction", {0.0, 0.0, -1.0}}}}})) == "box:1:zmin");
  CHECK(nameOf(one({{"kind", "face"}, {"normal", {0.0, 0.0, -1.0}}, {"extreme", {0.0, 0.0, 1.0}}})) == "box:1:zmin");
  // Within the tolerance every side lies as far along Z as another.
  CHECK(found(session, {{"doc", doc}, {"kind", "face"}, {"normal", {1.0, 0.0, 0.0}}, {"extreme", {{"direction", {0.0, 0.0, 1.0}}, {"tolerance", 0.5}}}}).size() == 1);
  CHECK(found(session, {{"doc", doc}, {"kind", "face"}, {"surface", {"plane"}}, {"extreme", {{"direction", {0.0, 1.0, 0.0}}, {"tolerance", 20.0}}}}).size() == 5);

  // Inside a box: the bottom and its four edges, then nothing smaller than a face.
  const Json bottom = {{"min", {-1.0, -1.0, -1.0}}, {"max", {41.0, 31.0, 0.5}}};
  CHECK(nameOf(one({{"kind", "face"}, {"inside", bottom}})) == "box:1:zmin");
  CHECK(found(session, {{"doc", doc}, {"kind", "edge"}, {"inside", bottom}}).size() == 4);
  CHECK(found(session, {{"doc", doc}, {"kind", "edge"}, {"curve", {"line"}}, {"inside", {{"min", {-1.0, -1.0, -1.0}}, {"max", {41.0, 31.0, 21.0}}}}}).size() == 12);
  CHECK(found(session, {{"doc", doc}, {"kind", "face"}, {"inside", {{"min", {1.0, 1.0, 1.0}}, {"max", {39.0, 29.0, 19.0}}}}}).empty());

  // Turned a quarter about Z and moved 100 along X: X of the part goes along Y, Y against X.
  const Json turned = {0.0, 1.0, 0.0, 0.0, -1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 100.0, 0.0, 0.0, 1.0};
  CHECK(nameOf(one({{"kind", "face"}, {"normal", {0.0, 1.0, 0.0}}, {"placement", turned}})) == "box:1:xmax");
  CHECK(nameOf(one({{"kind", "face"}, {"extreme", {1.0, 0.0, 0.0}}, {"placement", turned}})) == "box:1:ymin");
  CHECK(nameOf(one({{"kind", "face"}, {"inside", {{"min", {69.0, 39.5, -1.0}}, {"max", {101.0, 41.0, 21.0}}}}, {"placement", turned}})) == "box:1:xmax");
}

TEST_CASE("select.query keeps the faces and edges of the bodies named") {
  Session session{"test"};
  const auto doc = threeCylinders(session);
  const Json state = call(session, "doc.state", {{"doc", doc}});
  const std::string first = state["bodies"][0]["name"].get<std::string>();
  const std::string second = state["bodies"][1]["name"].get<std::string>();
  const std::string third = state["bodies"][2]["name"].get<std::string>();

  const auto walls = found(session, {{"doc", doc}, {"kind", "face"}, {"surface", {"cylinder"}}, {"body", second}});
  REQUIRE(walls.size() == 1);
  const std::uint32_t start = state["bodies"][1]["firstFace"].get<std::uint32_t>();
  CHECK(walls[0] >= start);
  CHECK(walls[0] < start + state["bodies"][1]["faceCount"].get<std::uint32_t>());
  CHECK(found(session, {{"doc", doc}, {"kind", "face"}, {"normal", {0.0, 0.0, 1.0}}}).size() == 3);
  CHECK(found(session, {{"doc", doc}, {"kind", "face"}, {"surface", {"plane"}}, {"body", {first, third}}}).size() == 4);
  CHECK(found(session, {{"doc", doc}, {"kind", "edge"}, {"curve", {"circle"}}, {"body", third}}).size() == 2);
  CHECK(found(session, {{"doc", doc}, {"kind", "body"}, {"body", third}}) == std::vector<std::uint32_t>{3});
  // Bodies by place: the one furthest along X, the one inside a box round the first.
  CHECK(found(session, {{"doc", doc}, {"kind", "body"}, {"extreme", {1.0, 0.0, 0.0}}}) == std::vector<std::uint32_t>{3});
  CHECK(found(session, {{"doc", doc}, {"kind", "body"}, {"inside", {{"min", {-6.0, -6.0, -1.0}}, {"max", {6.0, 6.0, 11.0}}}}}) == std::vector<std::uint32_t>{1});
  // The top of each body, the highest of each: three, as high as one another.
  CHECK(found(session, {{"doc", doc}, {"kind", "face"}, {"extreme", {0.0, 0.0, 1.0}}}).size() == 3);

  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "face"}, {"body", "nothing"}})), "no body nothing; bodies: " + first));
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "face"}, {"body", Json::array()}})), "body is the name"));
}

TEST_CASE("select.query finds edges by direction, by thickness and by the faces they bound") {
  Session session{"test"};
  const auto doc = blockPart(session, "block", 40.0, 30.0, 20.0);
  const auto edges = [&](Json params) {
    params["doc"] = doc;
    params["kind"] = "edge";
    return found(session, std::move(params));
  };
  CHECK(edges({{"direction", {0.0, 0.0, 1.0}}}).size() == 4);
  CHECK(edges({{"direction", {0.0, 0.0, -1.0}}}).size() == 4);
  CHECK(edges({{"direction", {1.0, 0.0, 0.0}}}).size() == 4);
  CHECK(edges({{"direction", {{"direction", {0.0, 0.1, 1.0}}, {"tolerance", 1.0}}}}).empty());
  // 5.7 degrees from Z, 84.3 from Y.
  CHECK(edges({{"direction", {{"direction", {0.0, 0.1, 1.0}}, {"tolerance", 6.0}}}}).size() == 4);
  CHECK(edges({{"direction", {{"direction", {0.0, 0.1, 1.0}}, {"tolerance", 85.0}}}}).size() == 8);
  // The shortest side of 40 x 30 x 20 is along Z.
  CHECK(edges({{"direction", "thickness"}}) == edges({{"direction", {0.0, 0.0, 1.0}}}));

  const auto top = found(session, {{"doc", doc}, {"kind", "face"}, {"normal", {0.0, 0.0, 1.0}}});
  REQUIRE(top.size() == 1);
  const auto rim = edges({{"faces", top}});
  CHECK(rim.size() == 4);
  CHECK(edges({{"faces", top}, {"direction", {1.0, 0.0, 0.0}}}).size() == 2);
  CHECK(edges({{"faces", top}, {"direction", {0.0, 0.0, 1.0}}}).empty());
  const auto sides = found(session, {{"doc", doc}, {"kind", "face"}, {"normal", {{"direction", {1.0, 0.0, 0.0}}, {"tolerance", 0.0}}}});
  REQUIRE(sides.size() == 1);
  CHECK(edges({{"faces", {top[0], sides[0]}}}).size() == 7);

  // Turned a quarter about Z: the part's X edges run along Y of the assembly; the thickness stays along Z.
  const Json turned = {0.0, 1.0, 0.0, 0.0, -1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 100.0, 0.0, 0.0, 1.0};
  CHECK(edges({{"direction", {0.0, 1.0, 0.0}}, {"placement", turned}}) == edges({{"direction", {1.0, 0.0, 0.0}}}));
  CHECK(edges({{"direction", "thickness"}, {"placement", turned}}).size() == 4);

  // A hole through the block along Z: its seam is a line along Z and is not taken.
  const Json hole = {{"point", {20.0, 15.0, -1.0}}, {"diameter", 10.0}, {"height", 22.0}, {"boolean", "subtract"}};
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "cylinder"}, {"params", hole}})).empty());
  CHECK(edges({{"curve", {"line"}}}).size() == 13);
  CHECK(edges({{"direction", {0.0, 0.0, 1.0}}}).size() == 4);
  const auto holed = found(session, {{"doc", doc}, {"kind", "face"}, {"normal", {0.0, 0.0, 1.0}}});
  REQUIRE(holed.size() == 1);
  CHECK(edges({{"faces", holed}}).size() == 5);
  CHECK(edges({{"faces", holed}, {"curve", {"line"}}}).size() == 4);
}

TEST_CASE("select.query finds no edge along the axis of cylinders, and no thickness on a cube") {
  Session session{"test"};
  const auto doc = threeCylinders(session);
  CHECK(found(session, {{"doc", doc}, {"kind", "edge"}, {"curve", {"line"}}}).size() == 3);
  CHECK(found(session, {{"doc", doc}, {"kind", "edge"}, {"direction", {0.0, 0.0, 1.0}}}).empty());
  const auto tops = found(session, {{"doc", doc}, {"kind", "face"}, {"normal", {0.0, 0.0, 1.0}}});
  REQUIRE(tops.size() == 3);
  CHECK(found(session, {{"doc", doc}, {"kind", "edge"}, {"faces", tops}, {"curve", {"circle"}}}).size() == 3);

  const auto cube = blockPart(session, "cube", 10.0, 10.0, 10.0);
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", cube}, {"kind", "edge"}, {"direction", "thickness"}})), "has no thickness"));
}

TEST_CASE("select.query refuses what it does not know") {
  Session session{"test"};
  const auto doc = threeCylinders(session);
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "vertex"}})), "kind is"));
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "face"}, {"surface", {"blob"}}})), "unknown surface"));
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "body"}, {"radius", {{"min", 1.0}}}})), "radius"));
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "body"}, {"layers", {0}}})), "from 1 to 256"));
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "body"}, {"size", 3}})), "does not take"));
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "edge"}, {"normal", {0.0, 0.0, 1.0}}})), "normal goes with faces"));
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "face"}, {"normal", {0.0, 0.0, 0.0}}})), "not [0, 0, 0]"));
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "face"}, {"normal", {{"direction", {0.0, 0.0, 1.0}}, {"tolerance", 90.0}}}})), "from 0 to less than 90"));
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "face"}, {"inside", {{"min", {0.0, 0.0, 0.0}}}}})), "inside is {min"));
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "face"}, {"extreme", "up"}})), "extreme is [x, y, z]"));
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "face"}, {"placement", {1.0, 0.0}}})), "placement is 16 numbers"));
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "face"}, {"direction", {0.0, 0.0, 1.0}}})), "direction goes with edges"));
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "edge"}, {"direction", "up"}})), "direction is [x, y, z] or thickness"));
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "edge"}, {"direction", {{"direction", {0.0, 0.0, 1.0}}, {"tolerance", 90.0}}}})), "from 0 to less than 90"));
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "face"}, {"faces", {1}}})), "faces goes with edges"));
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "edge"}, {"faces", Json::array()}})), "faces is a list of face ids"));
  CHECK(contains(errorOf(call(session, "select.query", {{"doc", doc}, {"kind", "edge"}, {"faces", {10}}})), "no face 10; the part has 9 faces"));
}

namespace {

std::uint32_t edgeId(Session& session, std::uint32_t doc, const std::string& first, const std::string& second) {
  const std::string name = edgeBetween(session, doc, first, second);
  const Json names = call(session, "doc.names", {{"doc", doc}});
  for (std::size_t index = 0; index < names["edges"].size(); ++index) {
    if (names["edges"][index] == name) {
      return static_cast<std::uint32_t>(index + 1);
    }
  }
  FAIL("no edge " << name);
  return 0;
}

std::vector<std::uint32_t> chain(Session& session, Json params) {
  const Json result = call(session, "select.chain", std::move(params));
  INFO(result.dump());
  REQUIRE(errorOf(result).empty());
  CHECK(result["count"] == result["ids"].size());
  return result["ids"].get<std::vector<std::uint32_t>>();
}

bool holds(const std::vector<std::uint32_t>& list, std::uint32_t id) { return std::find(list.begin(), list.end(), id) != list.end(); }

}  // namespace

TEST_CASE("select.chain follows tangent edges through a blend and stops at corners") {
  Session session{"test"};
  const auto doc = blockPart(session, "blended", 20.0, 20.0, 20.0);
  const std::string corner = edgeBetween(session, doc, "xmax", "ymax");
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "edgeBlend"}, {"params", {{"edges", {corner}}, {"radius", 4.0}}}})).empty());
  const Json state = call(session, "doc.state", {{"doc", doc}});
  REQUIRE(state["bodies"].size() == 1);
  CHECK(state["bodies"][0]["stats"]["faces"] == 7);
  CHECK(state["bodies"][0]["stats"]["edges"] == 15);
  CHECK(state["bodies"][0]["stats"]["valid"] == true);
  const auto top = edgeId(session, doc, "ymax", "zmax");
  const auto side = edgeId(session, doc, "xmax", "zmax");
  const auto tangent = chain(session, {{"doc", doc}, {"edges", ids({top})}, {"rule", "tangent"}});
  REQUIRE(tangent.size() == 3);
  CHECK(holds(tangent, top));
  CHECK(holds(tangent, side));
  const auto arcs = found(session, {{"doc", doc}, {"kind", "edge"}, {"curve", {"circle"}}, {"radius", {{"min", 3.9}, {"max", 4.1}}}});
  REQUIRE(arcs.size() == 2);
  CHECK(std::count_if(tangent.begin(), tangent.end(), [&](std::uint32_t id) { return holds(arcs, id); }) == 1);
  // From an edge that meets every neighbour at a right angle, the chain is that edge alone.
  const auto lone = edgeId(session, doc, "xmin", "ymin");
  CHECK(chain(session, {{"doc", doc}, {"edges", ids({lone})}}) == std::vector<std::uint32_t>{lone});
}

TEST_CASE("select.chain joins two edges by the fewest connected edges") {
  Session session{"test"};
  const auto doc = blockPart(session, "plain", 20.0, 20.0, 20.0);
  const auto back = edgeId(session, doc, "ymax", "zmax");
  const auto front = edgeId(session, doc, "ymin", "zmin");
  const auto path = chain(session, {{"doc", doc}, {"edges", ids({back, front})}, {"rule", "connected"}});
  CHECK(path.size() == 4);
  CHECK(holds(path, back));
  CHECK(holds(path, front));
  // Every vertex of a block joins three edges: end to end, one edge goes nowhere.
  CHECK(chain(session, {{"doc", doc}, {"edges", ids({back})}, {"rule", "connected"}}).size() == 1);
  CHECK(contains(errorOf(call(session, "select.chain", {{"doc", doc}, {"edges", ids({99})}})), "no edge 99"));
  CHECK(contains(errorOf(call(session, "select.chain", {{"doc", doc}, {"edges", ids({back})}, {"rule", "loop"}})), "rule"));
  CHECK(contains(errorOf(call(session, "select.chain", {{"doc", doc}, {"edges", Json::array()}})), "edges"));
}

TEST_CASE("Attributes of the user on a part and on a component: kept, undone, saved and checked") {
  Session session{"test"};
  const auto part = blockPart(session, "bracket", 10.0, 10.0, 10.0);
  const Json attributes = {{"Supplier", "ACME"}, {"Revision", 3}, {"Purchased", true}};
  REQUIRE(errorOf(call(session, "doc.setAttributes", {{"doc", part}, {"attributes", {{" Supplier ", "ACME"}, {"Revision", 3}, {"Purchased", true}}}})).empty());
  CHECK(call(session, "doc.state", {{"doc", part}})["userAttributes"] == attributes);
  REQUIRE(errorOf(call(session, "doc.setAttributes", {{"doc", part}, {"attributes", Json::object()}})).empty());
  CHECK(call(session, "doc.state", {{"doc", part}})["userAttributes"].empty());
  call(session, "doc.undo", {{"doc", part}});
  CHECK(call(session, "doc.state", {{"doc", part}})["userAttributes"] == attributes);
  const Json saved = call(session, "doc.save", {{"doc", part}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  CHECK(call(other, "doc.state", {{"doc", opened["doc"]}})["userAttributes"] == attributes);
  CHECK(contains(errorOf(call(session, "doc.setAttributes", {{"doc", part}, {"attributes", {{"", 1}}}})), "title"));
  CHECK(contains(errorOf(call(session, "doc.setAttributes", {{"doc", part}, {"attributes", {{"Mass", {1, 2}}}}})), "Mass"));
  CHECK(contains(errorOf(call(session, "doc.setAttributes", {{"doc", part}, {"attributes", {{"A", 1}, {" A", 2}}}})), "two attributes"));

  const auto assembly = newPart(session, "assembly");
  const auto component = addComponent(session, assembly, part);
  const Json own = {{"Position", "A1"}, {"Quantity", 2}};
  REQUIRE(errorOf(call(session, "component.update", {{"doc", assembly}, {"component", component}, {"attributes", own}})).empty());
  CHECK(componentOf(stateOf(session, assembly), component)["attributes"] == own);
  REQUIRE(errorOf(call(session, "component.update", {{"doc", assembly}, {"component", component}, {"attributes", Json::object()}})).empty());
  CHECK_FALSE(componentOf(stateOf(session, assembly), component).contains("attributes"));
  call(session, "doc.undo", {{"doc", assembly}});
  CHECK(componentOf(stateOf(session, assembly), component)["attributes"] == own);
  Session restarted{"test"};
  REQUIRE(errorOf(call(restarted, "session.restore", call(session, "session.save"))).empty());
  CHECK(componentOf(stateOf(restarted, assembly), component)["attributes"] == own);
  CHECK(contains(errorOf(call(session, "component.update", {{"doc", assembly}, {"component", component}, {"attributes", "A1"}})), "attributes"));
}
