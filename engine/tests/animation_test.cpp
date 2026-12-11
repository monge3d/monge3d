// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <set>
#include <string>

#include "assembly_support.hpp"

using namespace assembled;

namespace {

std::uint32_t drivenBlock(Session& session) {
  const auto doc = newPart(session, "Slide");
  REQUIRE(errorOf(call(session, "expression.add", {{"doc", doc}, {"name", "len"}, {"formula", "10"}, {"unit", "length"}})).empty());
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", "len"}, {"dy", 10.0}, {"dz", 5.0}}}}).contains("id"));
  return doc;
}

double volumeOf(Session& session, std::uint32_t doc) { return call(session, "doc.state", {{"doc", doc}})["stats"]["volume"].get<double>(); }

std::string formulaOf(Session& session, std::uint32_t doc, const std::string& name) {
  const Json listed = call(session, "expression.list", {{"doc", doc}});
  for (const Json& expression : listed["expressions"]) {
    if (expression["name"] == name) {
      return expression["formula"].get<std::string>();
    }
  }
  return "";
}

}  // namespace

TEST_CASE("an animated length gives the volume of each frame, one mesh per state, and leaves the part as it was") {
  Session session("test");
  const auto doc = drivenBlock(session);
  const auto stepsBefore = call(session, "doc.steps", {{"doc", doc}});
  Json frames = Json::array();
  for (int k = 0; k <= 10; ++k) {
    frames.push_back(Json::array({10.0 + k}));
  }
  // There and back: the last frames come to states already seen, the first one to the part as it is.
  frames.push_back(Json::array({15.0}));
  frames.push_back(Json::array({10.0}));
  const Json result = call(session, "animation.frames", {{"doc", doc}, {"drives", Json::array({{{"doc", doc}, {"expression", "len"}}})}, {"frames", frames}});
  INFO(result.dump().substr(0, 400));
  REQUIRE(result["frames"].size() == 13);
  std::set<std::string> keys;
  for (int k = 0; k <= 10; ++k) {
    const Json& frame = result["frames"][k];
    CHECK_FALSE(frame.contains("error"));
    if (k == 0) {
      CHECK(frame["parts"].empty());
      continue;
    }
    REQUIRE(frame["parts"].size() == 1);
    CHECK(frame["parts"][0]["doc"] == doc);
    CHECK_THAT(frame["parts"][0]["volume"].get<double>(), WithinAbs(50.0 * (10.0 + k), 1e-6));
    keys.insert(frame["parts"][0]["key"].get<std::string>());
  }
  CHECK(keys.size() == 10);
  CHECK(result["meshes"].size() == 10);
  CHECK(result["frames"][11]["parts"][0]["key"] == result["frames"][5]["parts"][0]["key"]);
  CHECK(result["frames"][12]["parts"].empty());

  CHECK(formulaOf(session, doc, "len") == "10");
  CHECK_THAT(volumeOf(session, doc), WithinAbs(500.0, 1e-6));
  CHECK(call(session, "doc.steps", {{"doc", doc}}) == stepsBefore);

  // A batch that names the states it holds gets no mesh again for them.
  Json known = Json::array();
  for (const auto& [key, mesh] : result["meshes"].items()) {
    known.push_back(key);
  }
  const Json again = call(session, "animation.frames", {{"doc", doc}, {"drives", Json::array({{{"doc", doc}, {"expression", "len"}}})}, {"frames", Json::array({Json::array({12.0}), Json::array({25.0})})}, {"known", known}});
  CHECK(again["meshes"].size() == 1);
  CHECK(again["frames"][0]["parts"][0]["key"] == result["frames"][2]["parts"][0]["key"]);
  CHECK_THAT(again["frames"][1]["parts"][0]["volume"].get<double>(), WithinAbs(1250.0, 1e-6));
}

TEST_CASE("a frame the part refuses is marked and the frames after it still come") {
  Session session("test");
  const auto doc = drivenBlock(session);
  const Json result = call(session, "animation.frames", {{"doc", doc}, {"drives", Json::array({{{"doc", doc}, {"expression", "len"}}})}, {"frames", Json::array({Json::array({12.0}), Json::array({0.0}), Json::array({14.0})})}});
  REQUIRE(result["frames"].size() == 3);
  CHECK_FALSE(result["frames"][0].contains("error"));
  CHECK(result["frames"][1].contains("error"));
  CHECK_THAT(result["frames"][2]["parts"][0]["volume"].get<double>(), WithinAbs(700.0, 1e-6));
  CHECK(formulaOf(session, doc, "len") == "10");
}

TEST_CASE("a driven distance moves the component frame by frame and the assembly comes back") {
  Session session("test");
  const auto plate = blockPart(session, "Plate", 100.0, 100.0, 10.0);
  const auto brick = blockPart(session, "Brick", 10.0, 10.0, 10.0);
  const auto assembly = newPart(session, "Slider");
  const auto base = addComponent(session, assembly, plate);
  const auto moving = addComponent(session, assembly, brick, at(0.0, 0.0, 10.0));
  REQUIRE(errorOf(call(session, "constraint.add", {{"doc", assembly}, {"type", "fix"}, {"a", whole(base)}})).empty());
  REQUIRE(errorOf(call(session, "constraint.add", {{"doc", assembly}, {"type", "touchAlign"}, {"orientation", "touch"}, {"a", on(moving, face("box:1:zmin"))}, {"b", on(base, face("box:1:zmax"))}})).empty());
  REQUIRE(errorOf(call(session, "constraint.add", {{"doc", assembly}, {"type", "touchAlign"}, {"orientation", "align"}, {"a", on(moving, face("box:1:ymin"))}, {"b", on(base, face("box:1:ymin"))}})).empty());
  const Json distance = call(session, "constraint.add", {{"doc", assembly}, {"type", "distance"}, {"a", on(base, face("box:1:xmin"))}, {"b", on(moving, face("box:1:xmin"))}, {"value", 20.0}});
  REQUIRE(distance["status"] == "solved");
  const double before = componentOf(stateOf(session, assembly), moving)["transform"]["origin"][0].get<double>();
  REQUIRE_THAT(std::abs(before), WithinAbs(20.0, 1e-7));
  const double sense = before > 0 ? 1.0 : -1.0;

  Json frames = Json::array();
  for (int k = 0; k <= 4; ++k) {
    frames.push_back(Json::array({20.0 + 10.0 * k}));
  }
  const Json result = call(session, "animation.frames", {{"doc", assembly}, {"drives", Json::array({{{"constraint", distance["id"]}}})}, {"frames", frames}});
  INFO(result.dump().substr(0, 600));
  REQUIRE(result["frames"].size() == 5);
  for (int k = 0; k <= 4; ++k) {
    const Json& frame = result["frames"][k];
    CHECK_FALSE(frame.contains("error"));
    CHECK(frame["parts"].empty());
    bool found = false;
    for (const Json& placement : frame["placements"]) {
      if (placement["path"] == Json::array({moving})) {
        found = true;
        // Column by column: the translation is the last column.
        CHECK_THAT(placement["matrix"][12].get<double>(), WithinAbs(sense * (20.0 + 10.0 * k), 1e-6));
        CHECK_THAT(placement["matrix"][14].get<double>(), WithinAbs(10.0, 1e-6));
      }
    }
    CHECK(found);
  }
  CHECK(result["meshes"].empty());
  const Json after = stateOf(session, assembly);
  CHECK_THAT(componentOf(after, moving)["transform"]["origin"][0].get<double>(), WithinAbs(before, 1e-7));
  CHECK(constraintOf(after, distance["id"].get<std::uint32_t>())["value"] == 20.0);
}

TEST_CASE("a part driven inside an assembly sends its new meshes with the placements") {
  Session session("test");
  const auto slide = drivenBlock(session);
  const auto assembly = newPart(session, "Holder");
  addComponent(session, assembly, slide);
  const Json result = call(session, "animation.frames", {{"doc", assembly}, {"drives", Json::array({{{"doc", slide}, {"expression", "len"}}})}, {"frames", Json::array({Json::array({30.0})})}});
  REQUIRE(result["frames"][0]["parts"].size() == 1);
  CHECK(result["frames"][0]["parts"][0]["doc"] == slide);
  CHECK_THAT(result["frames"][0]["parts"][0]["volume"].get<double>(), WithinAbs(1500.0, 1e-6));
  CHECK(result["meshes"].size() == 1);
  CHECK(formulaOf(session, slide, "len") == "10");
}

TEST_CASE("an animation study is kept with the part by name, undone in one step, and checked") {
  Session session("test");
  const auto doc = drivenBlock(session);
  const Json study = {{"name", "Stroke"}, {"fps", 24}, {"duration", 2.0}, {"tracks", Json::array({{{"doc", doc}, {"expression", "len"}, {"from", 10.0}, {"to", 20.0}, {"start", 0.0}, {"duration", 2.0}}})}};
  REQUIRE(errorOf(call(session, "animation.save", {{"doc", doc}, {"study", study}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["animations"].size() == 1);
  CHECK_FALSE(errorOf(call(session, "animation.save", {{"doc", doc}, {"study", {{"name", "Bad"}, {"fps", 0}, {"duration", 1.0}, {"tracks", Json::array()}}}})).empty());
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", doc}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["animations"].empty());
}

TEST_CASE("an animation study keeps its camera keys and effects as given, and refuses ones that do not read") {
  Session session("test");
  const auto doc = drivenBlock(session);
  const Json key = {{"time", 1.0}, {"orientation", {0.0, 0.0, 0.0, 1.0}}, {"centre", {1.0, 2.0, 3.0}}, {"half", 40.0}, {"easing", "easeInOut"}};
  const Json move = {{"kind", "move"}, {"component", 2}, {"direction", {0.0, 0.0, 1.0}}, {"distance", 50.0}, {"spin", 90.0}, {"start", 0.0}, {"duration", 1.0}};
  const Json fade = {{"kind", "translucency"}, {"component", 3}, {"from", 0.0}, {"to", 80.0}, {"start", 0.5}, {"duration", 1.0}, {"backAndForth", true}};
  Json study = {{"name", "Show"}, {"fps", 24}, {"duration", 2.0}, {"tracks", Json::array()}, {"camera", Json::array({key})}, {"effects", Json::array({move, fade})}};
  REQUIRE(errorOf(call(session, "animation.save", {{"doc", doc}, {"study", study}})).empty());
  const Json kept = call(session, "doc.state", {{"doc", doc}})["animations"][0];
  CHECK(kept["camera"] == study["camera"]);
  CHECK(kept["effects"] == study["effects"]);
  Json opaque = fade;
  opaque["to"] = 120.0;
  Json still = move;
  still.erase("direction");
  Json flat = key;
  flat["half"] = 0.0;
  Json named = move;
  named["kind"] = 4;
  for (const Json& bad : {Json{{"effects", Json::array({opaque})}}, Json{{"effects", Json::array({still})}}, Json{{"camera", Json::array({flat})}}, Json{{"effects", Json::array({named})}}, Json{{"camera", Json::object()}}}) {
    Json wrong = study;
    wrong["name"] = "Wrong";
    wrong.update(bad);
    CHECK_FALSE(errorOf(call(session, "animation.save", {{"doc", doc}, {"study", wrong}})).empty());
  }
  CHECK(call(session, "doc.state", {{"doc", doc}})["animations"].size() == 1);
}

TEST_CASE("the user lights are kept with the part as a whole, undone in one step, saved and checked") {
  Session session("test");
  const auto doc = drivenBlock(session);
  const Json spot = {{"name", "Spot 1"}, {"kind", "spot"}, {"on", true}, {"color", {255, 240, 220}}, {"intensity", 0.8}, {"fixed", "part"}, {"position", {0.0, 0.0, 100.0}}, {"target", {5.0, 5.0, 0.0}}, {"cone", 40.0}};
  const Json distant = {{"name", "Key"}, {"kind", "distant"}, {"on", false}, {"color", {255, 255, 255}}, {"intensity", 1.0}, {"fixed", "observer"}, {"position", {1.0, 1.0, 1.0}}, {"target", {0.0, 0.0, 0.0}}};
  REQUIRE(errorOf(call(session, "lights.set", {{"doc", doc}, {"lights", Json::array({spot, distant})}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["lights"].size() == 2);
  Json noCone = spot;
  noCone.erase("cone");
  Json twice = distant;
  twice["name"] = "spot 1";
  Json bright = distant;
  bright["intensity"] = 1.5;
  Json flat = {{"name", "Panel"}, {"kind", "area"}, {"on", true}, {"color", {255, 255, 255}}, {"intensity", 0.5}, {"fixed", "part"}, {"position", {0.0, 0.0, 50.0}}, {"target", {0.0, 0.0, 0.0}}, {"width", 0.0}, {"height", 10.0}};
  for (const Json& bad : {noCone, bright, flat}) {
    CHECK_FALSE(errorOf(call(session, "lights.set", {{"doc", doc}, {"lights", Json::array({bad})}})).empty());
  }
  CHECK_FALSE(errorOf(call(session, "lights.set", {{"doc", doc}, {"lights", Json::array({spot, twice})}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["lights"].size() == 2);

  const Json saved = call(session, "doc.save", {{"doc", doc}});
  Session other{"other"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  const Json lights = call(other, "doc.state", {{"doc", opened["doc"]}})["lights"];
  REQUIRE(lights.size() == 2);
  CHECK(lights[0] == spot);
  CHECK(lights[1] == distant);

  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", doc}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["lights"].empty());
}

TEST_CASE("the floor of Studio is kept with the part, undone in one step, saved and checked") {
  Session session("test");
  const auto doc = drivenBlock(session);
  CHECK(call(session, "doc.state", {{"doc", doc}})["floor"].is_null());
  const Json mirror = {{"on", true}, {"plane", "face"}, {"normal", {0.0, -1.0, 0.0}}, {"offset", 2.5}, {"material", "mirror"}, {"roughness", 0.1}, {"color", {200, 200, 210}}};
  REQUIRE(errorOf(call(session, "floor.set", {{"doc", doc}, {"floor", mirror}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["floor"] == mirror);

  Json unnormal = mirror;
  unnormal["normal"] = {0.0, 0.0, 0.0};
  Json axisWithNormal = mirror;
  axisWithNormal["plane"] = "xy";
  Json rough = mirror;
  rough["roughness"] = 1.5;
  Json marble = mirror;
  marble["material"] = "marble";
  Json extra = mirror;
  extra["size"] = 10.0;
  for (const Json& bad : {unnormal, axisWithNormal, rough, marble, extra}) {
    CHECK_FALSE(errorOf(call(session, "floor.set", {{"doc", doc}, {"floor", bad}})).empty());
  }
  CHECK(call(session, "doc.state", {{"doc", doc}})["floor"] == mirror);

  const Json saved = call(session, "doc.save", {{"doc", doc}});
  Session other{"other"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  CHECK(call(other, "doc.state", {{"doc", opened["doc"]}})["floor"] == mirror);

  const Json under = {{"on", false}, {"plane", "xz"}, {"normal", nullptr}, {"offset", nullptr}, {"material", "shadowCatcher"}, {"roughness", 0.2}, {"color", {190, 190, 190}}};
  REQUIRE(errorOf(call(session, "floor.set", {{"doc", doc}, {"floor", under}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["floor"] == under);
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", doc}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["floor"] == mirror);
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", doc}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["floor"].is_null());

  // The face a floor was laid on is kept as given with it, saved and opened; only a floor on a face takes one.
  Json onFace = mirror;
  onFace["ref"] = {{"type", "face"}, {"name", "Block(1):Face(3)"}};
  REQUIRE(errorOf(call(session, "floor.set", {{"doc", doc}, {"floor", onFace}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["floor"] == onFace);
  const Json savedOnFace = call(session, "doc.save", {{"doc", doc}});
  const Json openedOnFace = call(other, "doc.load", {{"content", savedOnFace["content"]}});
  CHECK(call(other, "doc.state", {{"doc", openedOnFace["doc"]}})["floor"]["ref"] == onFace["ref"]);
  Json textRef = onFace;
  textRef["ref"] = "Face(3)";
  Json vectorRef = onFace;
  vectorRef["plane"] = "vector";
  for (const Json& bad : {textRef, vectorRef}) {
    CHECK_FALSE(errorOf(call(session, "floor.set", {{"doc", doc}, {"floor", bad}})).empty());
  }
  CHECK(call(session, "doc.state", {{"doc", doc}})["floor"] == onFace);
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", doc}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["floor"].is_null());

  // A part saved before floors were kept opens with the default floor.
  Json older = Json::parse(saved["content"].get<std::string>());
  older.erase("floor");
  const Json reopened = call(other, "doc.load", {{"content", older.dump()}});
  CHECK(call(other, "doc.state", {{"doc", reopened["doc"]}})["floor"].is_null());
}

TEST_CASE("the scene of Studio is kept with the part, undone in one step, saved and checked") {
  Session session("test");
  const auto doc = drivenBlock(session);
  CHECK(call(session, "doc.state", {{"doc", doc}})["scene"].is_null());
  CHECK_FALSE(Json::parse(call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>()).contains("scene"));

  const Json sunset = {{"map", "venice_sunset"}, {"environment", 1.5}, {"background", "environment"}, {"groundShadow", false}, {"rotation", 90.0}};
  REQUIRE(errorOf(call(session, "scene.set", {{"doc", doc}, {"scene", sunset}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["scene"] == sunset);

  Json dark = sunset;
  dark["environment"] = 0.0;
  Json turned = sunset;
  turned["rotation"] = 360.0;
  Json wall = sunset;
  wall["background"] = "wall";
  Json nameless = sunset;
  nameless["map"] = "";
  Json extra = sunset;
  extra["floor"] = true;
  Json shadowless = sunset;
  shadowless.erase("groundShadow");
  for (const Json& bad : {dark, turned, wall, nameless, extra, shadowless, Json(3)}) {
    CHECK_FALSE(errorOf(call(session, "scene.set", {{"doc", doc}, {"scene", bad}})).empty());
  }
  CHECK(call(session, "doc.state", {{"doc", doc}})["scene"] == sunset);

  const Json saved = call(session, "doc.save", {{"doc", doc}});
  Session other{"other"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  CHECK(call(other, "doc.state", {{"doc", opened["doc"]}})["scene"] == sunset);
  CHECK(call(other, "doc.state", {{"doc", opened["doc"]}})["floor"].is_null());

  // A scene the program no longer reads opens the part as one saved without a scene.
  Json content = Json::parse(saved["content"].get<std::string>());
  content["scene"]["background"] = "wall";
  const Json lenient = call(other, "doc.load", {{"content", content.dump()}});
  REQUIRE(errorOf(lenient).empty());
  CHECK(call(other, "doc.state", {{"doc", lenient["doc"]}})["scene"].is_null());

  const Json studio = {{"map", "room"}, {"environment", 1.0}, {"background", "window"}, {"groundShadow", true}, {"rotation", 0.0}};
  REQUIRE(errorOf(call(session, "scene.set", {{"doc", doc}, {"scene", studio}})).empty());
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", doc}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["scene"] == sunset);
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", doc}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["scene"].is_null());
}

TEST_CASE("an animation study keeps body, colour, path and section effects, and refuses a target that does not fit") {
  Session session("test");
  const auto doc = drivenBlock(session);
  const Json lift = {{"kind", "move"}, {"body", "Body 1"}, {"direction", {0.0, 0.0, 1.0}}, {"distance", 20.0}, {"spin", 0.0}, {"start", 0.0}, {"duration", 1.0}};
  const Json tint = {{"kind", "colour"}, {"component", 2}, {"from", "#ff0000"}, {"to", "#00Aa00"}, {"start", 0.0}, {"duration", 1.0}};
  const Json carry = {{"kind", "path"}, {"body", "Body 1"}, {"points", {{0.0, 0.0, 0.0}, {10.0, 0.0, 0.0}, {10.0, 10.0, 0.0}}}, {"orientation", "follow"}, {"start", 1.0}, {"duration", 2.0}};
  const Json cut = {{"kind", "section"}, {"direction", {1.0, 0.0, 0.0}}, {"from", -5.0}, {"to", 5.0}, {"start", 0.0}, {"duration", 3.0}, {"easing", "easeIn"}};
  const Json study = {{"name", "Effects"}, {"fps", 10}, {"duration", 3.0}, {"tracks", Json::array()}, {"effects", Json::array({lift, tint, carry, cut})}};
  REQUIRE(errorOf(call(session, "animation.save", {{"doc", doc}, {"study", study}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["animations"][0]["effects"] == study["effects"]);

  Json both = lift;
  both["component"] = 2;
  Json aimless = tint;
  aimless.erase("component");
  Json aimed = cut;
  aimed["body"] = "Body 1";
  Json grey = tint;
  grey["to"] = "grey";
  Json dot = carry;
  dot["points"] = Json::array({Json::array({0.0, 0.0, 0.0})});
  Json loose = carry;
  loose["orientation"] = "spin";
  Json bent = carry;
  bent["orientation"] = 3;
  for (const Json& bad : {both, aimless, aimed, grey, dot, loose, bent}) {
    Json wrong = study;
    wrong["name"] = "Wrong";
    wrong["effects"] = Json::array({bad});
    CHECK_FALSE(errorOf(call(session, "animation.save", {{"doc", doc}, {"study", wrong}})).empty());
  }
  CHECK(call(session, "doc.state", {{"doc", doc}})["animations"].size() == 1);
}

TEST_CASE("an animation study is renamed in one step of undo, and not onto another one") {
  Session session("test");
  const auto doc = drivenBlock(session);
  for (const char* name : {"First", "Second"}) {
    REQUIRE(errorOf(call(session, "animation.save", {{"doc", doc}, {"study", {{"name", name}, {"fps", 10}, {"duration", 1.0}, {"tracks", Json::array()}}}})).empty());
  }
  REQUIRE(errorOf(call(session, "animation.rename", {{"doc", doc}, {"name", "first"}, {"to", " Opening "}})).empty());
  const Json renamed = call(session, "doc.state", {{"doc", doc}})["animations"];
  CHECK(renamed[0]["name"] == "Opening");
  CHECK(renamed[1]["name"] == "Second");
  CHECK_FALSE(errorOf(call(session, "animation.rename", {{"doc", doc}, {"name", "Opening"}, {"to", "SECOND"}})).empty());
  CHECK_FALSE(errorOf(call(session, "animation.rename", {{"doc", doc}, {"name", "Missing"}, {"to", "Other"}})).empty());
  CHECK_FALSE(errorOf(call(session, "animation.rename", {{"doc", doc}, {"name", "Opening"}, {"to", "  "}})).empty());
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", doc}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["animations"][0]["name"] == "First");
}
