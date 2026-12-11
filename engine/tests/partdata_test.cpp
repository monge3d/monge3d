// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

using namespace support;

namespace {

Json bodyEntry(const Document& document, std::size_t index = 0) {
  const Json state = document.state();
  return state["bodies"][index];
}

Json featureEntry(const Document& document, std::uint32_t id) {
  const Json state = document.state();
  for (const auto& feature : state["features"]) {
    if (feature["id"] == id) {
      return feature;
    }
  }
  return {};
}

}  // namespace

TEST_CASE("the mass properties of a body give its inertia, its principal axes and its radii of gyration") {
  const Document document = block();
  const double density = 2.0e-6;
  const Json measured = document.measure("body", {{"density", density}});
  const double mass = blockVolume * density;
  CHECK(measured["kind"] == "solid");
  CHECK_THAT(measured["mass"].get<double>(), WithinRel(mass, 1e-12));
  checkPoint(triple(measured["centroid"]), {20.0, 12.5, 10.0}, 1e-9);
  // A block a by b by c: m (b2 + c2) / 12 about the axis along a, and so on.
  const Triple expected{mass * (625.0 + 400.0) / 12.0, mass * (1600.0 + 400.0) / 12.0, mass * (1600.0 + 625.0) / 12.0};
  const auto moments = triple(measured["principalMoments"]);
  for (std::size_t k = 0; k < 3; ++k) {
    INFO(k);
    CHECK_THAT(moments[k], WithinRel(expected[k], 1e-9));
    // Each axis is a unit vector along X, Y or Z, in the order of the moments.
    const auto axis = triple(measured["principalAxes"][k]);
    CHECK_THAT(std::abs(axis[k]), WithinAbs(1.0, 1e-9));
    CHECK_THAT(measured["inertia"][k][k].get<double>(), WithinRel(expected[k], 1e-9));
    CHECK_THAT(measured["inertia"][k][(k + 1) % 3].get<double>(), WithinAbs(0.0, 1e-9 * expected[k]));
  }
  checkPoint(triple(measured["radiiOfGyration"]), {std::sqrt(1025.0 / 12.0), std::sqrt(2000.0 / 12.0), std::sqrt(2225.0 / 12.0)}, 1e-9);
  // About the origin, at a corner of the block: m (b2 + c2) / 3, and the products of inertia, negated.
  CHECK_THAT(measured["inertiaAtOrigin"][0][0].get<double>(), WithinRel(mass * 1025.0 / 3.0, 1e-9));
  CHECK_THAT(measured["inertiaAtOrigin"][2][2].get<double>(), WithinRel(mass * 2225.0 / 3.0, 1e-9));
  CHECK_THAT(measured["inertiaAtOrigin"][0][1].get<double>(), WithinRel(-mass * 20.0 * 12.5, 1e-9));
  CHECK_THAT(measured["inertiaAtOrigin"][1][2].get<double>(), WithinRel(-mass * 12.5 * 10.0, 1e-9));
  CHECK(!measured.contains("material"));
}

TEST_CASE("a body keeps a colour, a translucency, a visibility, a layer, a material and a density") {
  Document document = block();
  CHECK(bodyEntry(document)["attributes"] == Json::object());
  document.setBodyAttributes("2", {{"color", {0.8, 0.2, 0.1}}, {"translucency", 40}, {"layer", 12}, {"material", "Aluminium 6061"}, {"density", 2.7e-6}});
  Json attributes = bodyEntry(document)["attributes"];
  CHECK(attributes["color"] == Json::array({0.8, 0.2, 0.1}));
  CHECK(attributes["translucency"] == 40);
  CHECK(attributes["layer"] == 12);
  CHECK(!attributes.contains("visible"));
  // The density of the body is the one its mass is measured with, unless another is asked for.
  Json measured = document.measure("body", Json::object());
  CHECK_THAT(measured["mass"].get<double>(), WithinRel(blockVolume * 2.7e-6, 1e-12));
  CHECK(measured["material"] == "Aluminium 6061");
  CHECK_THAT(document.measure("body", {{"density", 1.0}})["mass"].get<double>(), WithinRel(blockVolume, 1e-12));
  // Merged, not replaced; a null takes one away.
  document.setBodyAttributes("2", {{"visible", false}, {"translucency", nullptr}});
  attributes = bodyEntry(document)["attributes"];
  CHECK(attributes["visible"] == false);
  CHECK(!attributes.contains("translucency"));
  CHECK(attributes["layer"] == 12);
  document.undo();
  CHECK(bodyEntry(document)["attributes"]["translucency"] == 40);
  CHECK(!bodyEntry(document)["attributes"].contains("visible"));
  document.redo();
  CHECK(bodyEntry(document)["attributes"]["visible"] == false);
  // They follow the body through what changes it, and come back with it.
  document.update(2, {{"sketch", 1}, {"end", 30.0}});
  document.add("edgeBlend", {{"edges", {"edge(extrude:2:end|extrude:2:side:12)"}}, {"radius", 2.0}});
  CHECK(bodyEntry(document)["attributes"]["layer"] == 12);
  document.setSuppressed(2, true);
  CHECK(document.bodies().empty());
  document.setSuppressed(2, false);
  CHECK(bodyEntry(document)["attributes"]["material"] == "Aluminium 6061");
  const Document reopened = Document::load(document.save());
  CHECK(bodyEntry(reopened)["attributes"] == bodyEntry(document)["attributes"]);
  CHECK_THAT(reopened.measure("body", Json::object())["mass"].get<double>(), WithinRel(document.measure("body", Json::object())["mass"].get<double>(), 1e-12));
  checkSound(document);

  CHECK(contains(refusal([&] { document.setBodyAttributes("9", {{"layer", 1}}); }), "there is no body named 9"));
  CHECK(contains(refusal([&] { document.setBodyAttributes("2", {{"layer", 300}}); }), "from 1 to 256"));
  CHECK(contains(refusal([&] { document.setBodyAttributes("2", {{"color", {1.0, 2.0, 0.0}}}); }), "three numbers from 0 to 1"));
  CHECK(contains(refusal([&] { document.setBodyAttributes("2", {{"translucency", 140}}); }), "from 0 to 100"));
  CHECK(contains(refusal([&] { document.setBodyAttributes("2", {{"density", 0.0}}); }), "strictly positive"));
  CHECK(contains(refusal([&] { document.setBodyAttributes("2", {{"weight", 3.0}}); }), "unknown attribute of a body"));
  CHECK(bodyEntry(document)["attributes"]["layer"] == 12);
}

TEST_CASE("features are named and gathered in groups") {
  Document document = block();
  document.add("edgeBlend", {{"edges", {"edge(extrude:2:end|extrude:2:side:12)"}}, {"radius", 2.0}});
  CHECK(featureEntry(document, 2)["name"] == "");
  document.rename(2, "Base plate");
  CHECK(featureEntry(document, 2)["name"] == "Base plate");
  const double before = volume(document);
  document.undo();
  CHECK(featureEntry(document, 2)["name"] == "");
  document.redo();
  CHECK(featureEntry(document, 2)["name"] == "Base plate");
  CHECK_THAT(volume(document), WithinRel(before, 1e-12));
  // The name stays through an edit of the feature.
  document.update(2, {{"sketch", 1}, {"end", 30.0}});
  CHECK(featureEntry(document, 2)["name"] == "Base plate");
  CHECK(featureEntry(Document::load(document.save()), 2)["name"] == "Base plate");
  document.rename(2, "");
  CHECK(featureEntry(document, 2)["name"] == "");
  CHECK(featureEntry(Document::load(document.save()), 2)["name"] == "");
  CHECK(!contains(document.save(), "Base plate"));
  CHECK_THROWS(document.rename(9, "nothing"));

  const auto group = document.addGroup("Plate", {1, 2});
  CHECK(document.state()["groups"] == Json::array({{{"id", group}, {"name", "Plate"}, {"features", {1, 2}}}}));
  CHECK(contains(refusal([&] { document.addGroup("Other", {2, 3}); }), "feature 2 is already in the group Plate"));
  CHECK(contains(refusal([&] { document.addGroup("Other", {3, 3}); }), "listed twice"));
  CHECK(contains(refusal([&] { document.addGroup("Other", Json::array().get<std::vector<std::uint32_t>>()); }), "one feature or group at least"));
  CHECK(contains(refusal([&] { document.addGroup("", {3}); }), "a group has a name"));
  CHECK_THROWS(document.addGroup("Other", {7}));
  const auto second = document.addGroup("Finish", {3});
  CHECK(second == group + 1);
  document.updateGroup(group, std::string("Blank"), std::nullopt);
  document.updateGroup(group, std::nullopt, std::vector<std::uint32_t>{2});
  CHECK(document.state()["groups"][0] == Json({{"id", group}, {"name", "Blank"}, {"features", {2}}}));
  document.undo();
  CHECK(document.state()["groups"][0]["features"] == Json::array({1, 2}));
  document.redo();
  const Document reopened = Document::load(document.save());
  CHECK(reopened.state()["groups"] == document.state()["groups"]);
  checkSound(document);
  // A feature deleted leaves its group, which goes with its last feature.
  document.remove(3);
  CHECK(document.state()["groups"].size() == 1);
  document.undo();
  CHECK(document.state()["groups"].size() == 2);
  document.removeGroup(second);
  CHECK(document.state()["groups"].size() == 1);
  CHECK(document.state()["features"].size() == 3);
  CHECK(contains(refusal([&] { document.removeGroup(second); }), "there is no group"));
  // A new group takes a new id even after one was removed.
  CHECK(document.addGroup("Finish", {3}) == second + 1);
}

TEST_CASE("groups hold groups, never themselves, and give their members up to the group above") {
  Document document = block();
  document.add("edgeBlend", {{"edges", {"edge(extrude:2:end|extrude:2:side:12)"}}, {"radius", 2.0}});
  const double before = volume(document);
  const Json faces = document.state()["stats"]["faces"];
  const auto inner = document.addGroup("Sketch", {1});
  const auto middle = document.addGroup("Blank", {2}, {inner});
  const auto outer = document.addGroup("Part", {3}, {middle});
  const auto groupsOf = [&](const Document& from) {
    std::map<std::uint32_t, std::pair<Json, Json>> held;
    const Json state = from.state();
    for (const auto& group : state["groups"]) {
      held[group["id"].get<std::uint32_t>()] = {group["features"], group.value("groups", Json::array())};
    }
    return held;
  };
  auto held = groupsOf(document);
  CHECK(held[middle] == std::pair(Json::array({2}), Json::array({inner})));
  CHECK(held[outer] == std::pair(Json::array({3}), Json::array({middle})));
  CHECK(document.state()["groups"][0] == Json({{"id", inner}, {"name", "Sketch"}, {"features", {1}}}));
  CHECK_THAT(volume(document), WithinRel(before, 1e-12));
  CHECK(document.state()["stats"]["faces"] == faces);
  CHECK(groupsOf(Document::load(document.save())) == held);

  CHECK(contains(refusal([&] { document.updateGroup(inner, std::nullopt, std::nullopt, std::vector<std::uint32_t>{outer}); }), "the group Part holds the group Sketch: it cannot go inside it"));
  CHECK(contains(refusal([&] { document.updateGroup(middle, std::nullopt, std::nullopt, std::vector<std::uint32_t>{middle}); }), "cannot hold itself"));
  CHECK(contains(refusal([&] { document.addGroup("Other", {}, {inner}); }), "the group Sketch is already in the group Blank"));
  CHECK(contains(refusal([&] { document.addGroup("Other", {}, {9}); }), "there is no group 9"));
  CHECK(contains(refusal([&] { document.addGroup("Other", {}, {}); }), "one feature or group at least"));
  CHECK(contains(refusal([&] { document.updateGroup(outer, std::nullopt, std::nullopt, std::vector<std::uint32_t>{middle, middle}); }), "listed twice"));
  CHECK(groupsOf(document) == held);

  // Made inside a group, a group takes from it the members it lists.
  const auto made = document.addGroup("Blend", {3}, {}, outer);
  CHECK(groupsOf(document)[outer] == std::pair(Json::array(), Json::array({middle, made})));
  CHECK(groupsOf(document)[made] == std::pair(Json::array({3}), Json::array()));
  document.undo();
  CHECK(contains(refusal([&] { document.addGroup("Other", {}, {outer}, inner); }), "the group Part holds the group Sketch: it cannot go inside it"));
  CHECK(contains(refusal([&] { document.addGroup("Other", {3}, {}, 9); }), "there is no group 9 to make the group in"));
  CHECK(contains(refusal([&] { document.addGroup("Other", {3}, {}, middle); }), "feature 3 is already in the group Part"));

  // A group of groups alone is a group.
  document.updateGroup(outer, std::nullopt, std::vector<std::uint32_t>{}, std::nullopt);
  CHECK(groupsOf(document)[outer] == std::pair(Json::array(), Json::array({middle})));
  document.undo();
  CHECK(groupsOf(document) == held);

  // Ungrouping the middle group moves its feature and its group up into the outer one.
  document.removeGroup(middle);
  held = groupsOf(document);
  CHECK(held.size() == 2);
  CHECK(held[outer] == std::pair(Json::array({3, 2}), Json::array({inner})));
  document.undo();
  CHECK(groupsOf(document).size() == 3);
  // Ungrouping the outer one leaves the middle one at the top.
  document.removeGroup(outer);
  CHECK(groupsOf(document).size() == 2);
  CHECK(document.addGroup("Part", {3}, {middle}) > outer);
  document.undo();

  // A group emptied by a deletion goes, and so does the group left holding only it.
  const auto alone = document.addGroup("Blend", {3});
  const auto wrapper = document.addGroup("Wrapper", {}, {alone});
  CHECK(groupsOf(document).size() == 4);
  document.remove(3);
  held = groupsOf(document);
  CHECK(held.size() == 2);
  CHECK(!held.contains(alone));
  CHECK(!held.contains(wrapper));
  checkSound(document);
}
