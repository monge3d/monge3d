// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <functional>
#include <string>
#include <vector>

#include "assembly_support.hpp"

using namespace assembled;

namespace {

std::vector<std::string> listedNames(Session& session, std::uint32_t drawing, std::uint32_t list) {
  const Json listed = call(session, "drawingAnnotation.list", {{"doc", drawing}});
  std::vector<std::string> names;
  for (const Json& one : listed["annotations"]) {
    if (one["id"] == list) {
      for (const Json& row : one["parts"]) {
        names.push_back(row["name"].get<std::string>());
      }
    }
  }
  return names;
}

}  // namespace

TEST_CASE("the display overrides and Reference Only of a component are stored, undone, saved and leave the parts list", "[assembly]") {
  Session session{"test"};
  const std::uint32_t brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const std::uint32_t cube = blockPart(session, "cube", 20.0, 20.0, 20.0);
  const std::uint32_t row = newPart(session, "row");
  const std::uint32_t a = addComponent(session, row, brick);
  const std::uint32_t b = addComponent(session, row, cube, at(40.0, 0.0, 0.0));

  Json first = componentOf(stateOf(session, row), a);
  CHECK(first["referenceOnly"] == false);
  CHECK_FALSE(first.contains("color"));
  CHECK_FALSE(first.contains("translucency"));

  // One change, one step of undo.
  REQUIRE(errorOf(call(session, "component.update", {{"doc", row}, {"component", a}, {"color", {1.0, 0.5, 0.0}}, {"translucency", 40}, {"referenceOnly", true}})).empty());
  first = componentOf(stateOf(session, row), a);
  CHECK(first["color"] == Json::array({1.0, 0.5, 0.0}));
  CHECK(first["translucency"] == 40);
  CHECK(first["referenceOnly"] == true);
  CHECK(componentOf(stateOf(session, row), b)["referenceOnly"] == false);
  CHECK(call(session, "doc.undo", {{"doc", row}}).empty());
  first = componentOf(stateOf(session, row), a);
  CHECK(first["referenceOnly"] == false);
  CHECK_FALSE(first.contains("color"));
  CHECK(call(session, "doc.redo", {{"doc", row}}).empty());
  first = componentOf(stateOf(session, row), a);
  CHECK(first["color"] == Json::array({1.0, 0.5, 0.0}));
  CHECK(first["referenceOnly"] == true);

  // Measured as any other component: the brick weighs in whatever it is flagged.
  const Json weighed = call(session, "measure.body", {{"doc", row}, {"occurrence", ids({a})}});
  CHECK_THAT(weighed["volume"].get<double>(), WithinAbs(6000.0, 1e-6));

  // Refused values change nothing.
  for (const Json& wrong : {Json{{"color", {1.0, 2.0, 0.0}}}, Json{{"color", "red"}}, Json{{"translucency", 120}}, Json{{"translucency", -5}}, Json{{"referenceOnly", "yes"}}}) {
    Json request = wrong;
    request["doc"] = row;
    request["component"] = a;
    CHECK_FALSE(errorOf(call(session, "component.update", request)).empty());
  }
  CHECK(componentOf(stateOf(session, row), a)["translucency"] == 40);

  // Saved and read back.
  const Json saved = call(session, "doc.save", {{"doc", row}});
  Session other{"other"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  const Json read = componentOf(stateOf(other, opened["doc"].get<std::uint32_t>()), a);
  CHECK(read["color"] == Json::array({1.0, 0.5, 0.0}));
  CHECK(read["translucency"] == 40);
  CHECK(read["referenceOnly"] == true);

  // Null and 0 take the overrides away, false the flag, as one step.
  REQUIRE(errorOf(call(session, "component.update", {{"doc", row}, {"component", a}, {"color", nullptr}, {"translucency", 0}, {"referenceOnly", false}})).empty());
  first = componentOf(stateOf(session, row), a);
  CHECK_FALSE(first.contains("color"));
  CHECK_FALSE(first.contains("translucency"));
  CHECK(first["referenceOnly"] == false);
  const Json file = Json::parse(call(session, "doc.save", {{"doc", row}, {"alone", true}})["content"].get<std::string>());
  CHECK_FALSE(file["assembly"]["components"][0].contains("referenceOnly"));
  CHECK(call(session, "doc.undo", {{"doc", row}}).empty());
  CHECK(componentOf(stateOf(session, row), a)["referenceOnly"] == true);

  // A file where they have another form is refused.
  const Json flagged = Json::parse(call(session, "doc.save", {{"doc", row}, {"alone", true}})["content"].get<std::string>());
  Session reader{"reader"};
  for (const auto& spoil : std::vector<std::function<void(Json&)>>{
           [](Json& c) { c["color"] = Json::array({0.1, 0.2}); },
           [](Json& c) { c["translucency"] = "half"; },
           [](Json& c) { c["referenceOnly"] = 1; },
       }) {
    Json spoiled = flagged;
    spoil(spoiled["assembly"]["components"][0]);
    CHECK(errorOf(call(reader, "doc.load", {{"content", spoiled.dump()}})).find("cannot be read") != std::string::npos);
  }

  // A parts list leaves the Reference Only component out, and takes it back when the flag goes.
  const Json created = call(session, "drawing.create", {{"part", row}});
  REQUIRE(errorOf(created).empty());
  const auto drawing = created["doc"].get<std::uint32_t>();
  const Json list = call(session, "drawingAnnotation.add", {{"doc", drawing}, {"kind", "partsList"}, {"sheet", created["sheet"]}});
  REQUIRE(errorOf(list).empty());
  const auto listId = list["id"].get<std::uint32_t>();
  CHECK(listedNames(session, drawing, listId) == std::vector<std::string>{"cube"});
  REQUIRE(errorOf(call(session, "component.update", {{"doc", row}, {"component", a}, {"referenceOnly", false}})).empty());
  CHECK(listedNames(session, drawing, listId) == std::vector<std::string>{"brick", "cube"});
}

namespace {

std::vector<std::string> listedRows(Session& session, std::uint32_t drawing, std::uint32_t list) {
  std::vector<std::string> out;
  const Json listed = call(session, "drawingAnnotation.list", {{"doc", drawing}});
  for (const Json& one : listed["annotations"]) {
    if (one["id"] == list) {
      for (const Json& row : one["parts"]) {
        out.push_back(row["name"].get<std::string>() + " " + (row["quantity"].is_string() ? row["quantity"].get<std::string>() : row["quantity"].dump()));
      }
    }
  }
  return out;
}

// A base and a subassembly of a pin and a cap, with a parts list of its drawing.
struct Listed {
  Session session{"test"};
  std::uint32_t base = blockPart(session, "base", 100.0, 60.0, 10.0);
  std::uint32_t pin = cylinderPart(session, "pin", 10.0, 30.0);
  std::uint32_t cap = blockPart(session, "cap", 20.0, 20.0, 5.0);
  std::uint32_t sub = newPart(session, "sub");
  std::uint32_t top = newPart(session, "top");
  std::uint32_t drawing = 0;
  std::uint32_t list = 0;

  Listed() {
    addComponent(session, sub, pin, at(20.0, 30.0, 10.0));
    addComponent(session, sub, cap, at(40.0, 20.0, 10.0));
    addComponent(session, top, base);
    addComponent(session, top, sub);
    const Json created = call(session, "drawing.create", {{"part", top}});
    REQUIRE(errorOf(created).empty());
    drawing = created["doc"].get<std::uint32_t>();
    const Json added = call(session, "drawingAnnotation.add", {{"doc", drawing}, {"kind", "partsList"}, {"sheet", created["sheet"]}});
    REQUIRE(errorOf(added).empty());
    list = added["id"].get<std::uint32_t>();
  }
  std::vector<std::string> names(const std::string& scope) {
    REQUIRE(errorOf(call(session, "drawingAnnotation.update", {{"doc", drawing}, {"id", list}, {"scope", scope}})).empty());
    return listedNames(session, drawing, list);
  }
};

}  // namespace

TEST_CASE("a Reference Only subassembly leaves the parts list with its leaves, in every scope", "[assembly]") {
  Listed l;
  CHECK(l.names("allLevels") == std::vector<std::string>{"base", "sub", "pin", "cap"});
  REQUIRE(errorOf(call(l.session, "component.update", {{"doc", l.top}, {"component", 2}, {"referenceOnly", true}})).empty());
  CHECK(l.names("allLevels") == std::vector<std::string>{"base"});
  CHECK(l.names("topLevelOnly") == std::vector<std::string>{"base"});
  CHECK(l.names("leavesOnly") == std::vector<std::string>{"base"});
  // A leaf flagged inside the subassembly leaves alone.
  REQUIRE(errorOf(call(l.session, "component.update", {{"doc", l.top}, {"component", 2}, {"referenceOnly", false}})).empty());
  REQUIRE(errorOf(call(l.session, "component.update", {{"doc", l.sub}, {"component", 2}, {"referenceOnly", true}})).empty());
  CHECK(l.names("allLevels") == std::vector<std::string>{"base", "sub", "pin"});
  CHECK(l.names("leavesOnly") == std::vector<std::string>{"base", "pin"});
  CHECK(l.names("topLevelOnly") == std::vector<std::string>{"base", "sub"});
}

TEST_CASE("the instances of a pattern follow their seed for the overrides and Reference Only", "[assembly]") {
  Session session{"test"};
  const std::uint32_t pin = cylinderPart(session, "pin", 10.0, 30.0);
  const std::uint32_t base = blockPart(session, "base", 100.0, 60.0, 10.0);
  const std::uint32_t top = newPart(session, "top");
  addComponent(session, top, base);
  const std::uint32_t seed = addComponent(session, top, pin);
  const Json pattern = call(session, "componentPattern.add",
                            {{"doc", top}, {"seed", seed}, {"layout", "linear"}, {"direction1", {{"direction", {1.0, 0.0, 0.0}}, {"count", 3}, {"pitch", 20}}}});
  REQUIRE(errorOf(pattern).empty());
  const auto patternId = pattern["id"].get<std::uint32_t>();
  const auto instance = pattern["components"][0].get<std::uint32_t>();
  const Json created = call(session, "drawing.create", {{"part", top}});
  REQUIRE(errorOf(created).empty());
  const auto drawing = created["doc"].get<std::uint32_t>();
  const auto list = call(session, "drawingAnnotation.add", {{"doc", drawing}, {"kind", "partsList"}, {"sheet", created["sheet"]}})["id"].get<std::uint32_t>();
  CHECK(listedRows(session, drawing, list) == std::vector<std::string>{"base 1", "pin 3"});

  // An instance refuses them alone; set on the seed, every instance takes them, and the pattern leaves the list.
  CHECK(errorOf(call(session, "component.update", {{"doc", top}, {"component", instance}, {"color", {0.0, 0.0, 1.0}}})).find("follow its seed") != std::string::npos);
  REQUIRE(errorOf(call(session, "component.update", {{"doc", top}, {"component", seed}, {"color", {0.0, 0.0, 1.0}}, {"translucency", 20}, {"referenceOnly", true}})).empty());
  Json state = stateOf(session, top);
  for (const Json& id : pattern["components"]) {
    const Json each = componentOf(state, id.get<std::uint32_t>());
    CHECK(each["color"] == Json::array({0.0, 0.0, 1.0}));
    CHECK(each["translucency"] == 20);
    CHECK(each["referenceOnly"] == true);
  }
  CHECK(listedRows(session, drawing, list) == std::vector<std::string>{"base 1"});

  // Retired and recreated instances take them too; taken from the seed, they go from every instance.
  REQUIRE(errorOf(call(session, "componentPattern.update", {{"doc", top}, {"id", patternId}, {"direction1", {{"direction", {1.0, 0.0, 0.0}}, {"count", 2}, {"pitch", 20}}}})).empty());
  REQUIRE(errorOf(call(session, "component.update", {{"doc", top}, {"component", seed}, {"color", {1.0, 0.0, 0.0}}})).empty());
  REQUIRE(errorOf(call(session, "componentPattern.update", {{"doc", top}, {"id", patternId}, {"direction1", {{"direction", {1.0, 0.0, 0.0}}, {"count", 4}, {"pitch", 20}}}})).empty());
  int coloured = 0;
  state = stateOf(session, top);
  for (const Json& each : state["components"]) {
    coloured += each.value("color", Json()) == Json::array({1.0, 0.0, 0.0}) && each["referenceOnly"] == true ? 1 : 0;
  }
  CHECK(coloured == 4);
  REQUIRE(errorOf(call(session, "component.update", {{"doc", top}, {"component", seed}, {"color", nullptr}, {"referenceOnly", false}})).empty());
  CHECK(listedRows(session, drawing, list) == std::vector<std::string>{"base 1", "pin 4"});
  state = stateOf(session, top);
  for (const Json& each : state["components"]) {
    CHECK_FALSE(each.contains("color"));
  }
}

TEST_CASE("Replace Component and Make Unique keep the overrides and Reference Only of a component", "[assembly]") {
  Session session{"test"};
  const std::uint32_t brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const std::uint32_t tall = blockPart(session, "tall brick", 10.0, 20.0, 50.0);
  const std::uint32_t row = newPart(session, "row");
  const std::uint32_t a = addComponent(session, row, brick);
  REQUIRE(errorOf(call(session, "component.update", {{"doc", row}, {"component", a}, {"color", {0.0, 1.0, 0.0}}, {"translucency", 50}, {"referenceOnly", true}})).empty());
  const auto kept = [&] {
    const Json each = componentOf(stateOf(session, row), a);
    CHECK(each["color"] == Json::array({0.0, 1.0, 0.0}));
    CHECK(each["translucency"] == 50);
    CHECK(each["referenceOnly"] == true);
  };
  REQUIRE(errorOf(call(session, "component.replace", {{"doc", row}, {"component", a}, {"part", tall}})).empty());
  kept();
  REQUIRE(errorOf(call(session, "component.makeUnique", {{"doc", row}, {"component", a}, {"name", "own brick"}})).empty());
  kept();

  // A translucency of 0 in a file reads as none; a Reference Only that is not a boolean is refused plainly.
  Json file = Json::parse(call(session, "doc.save", {{"doc", row}, {"alone", true}})["content"].get<std::string>());
  file["assembly"]["components"][0]["translucency"] = 0;
  Session reader{"reader"};
  CHECK(errorOf(call(reader, "doc.load", {{"content", file.dump()}})).empty());
  CHECK(errorOf(call(session, "component.update", {{"doc", row}, {"component", a}, {"referenceOnly", 1}})) == "referenceOnly: give true or false");
}

TEST_CASE("Edit Object Display on components: line font and width with colour and translucency, several in one step, the part untouched", "[assembly]") {
  Session session{"test"};
  const std::uint32_t brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const std::uint32_t row = newPart(session, "row");
  const std::uint32_t a = addComponent(session, row, brick);
  const std::uint32_t b = addComponent(session, row, brick, at(40.0, 0.0, 0.0));
  const Json partSteps = call(session, "doc.steps", {{"doc", brick}});

  REQUIRE(errorOf(call(session, "component.update", {{"doc", row}, {"components", ids({a, b})}, {"color", {0.2, 0.4, 0.6}}, {"translucency", 30}, {"font", "dashed"}, {"width", 0.5}})).empty());
  for (const std::uint32_t id : {a, b}) {
    const Json shown = componentOf(stateOf(session, row), id);
    CHECK(shown["color"] == Json::array({0.2, 0.4, 0.6}));
    CHECK(shown["translucency"] == 30);
    CHECK(shown["font"] == "dashed");
    CHECK(shown["width"] == 0.5);
  }
  CHECK(call(session, "doc.steps", {{"doc", brick}}) == partSteps);

  // One step of undo for both.
  CHECK(call(session, "doc.undo", {{"doc", row}}).empty());
  for (const std::uint32_t id : {a, b}) {
    const Json shown = componentOf(stateOf(session, row), id);
    CHECK_FALSE(shown.contains("color"));
    CHECK_FALSE(shown.contains("font"));
    CHECK_FALSE(shown.contains("width"));
  }
  CHECK(call(session, "doc.redo", {{"doc", row}}).empty());

  // A value refused changes nothing, not even the valid values beside it.
  for (const Json& wrong : {Json{{"font", "wavy"}}, Json{{"width", 0.3}}, Json{{"width", "thick"}}}) {
    Json request = wrong;
    request["doc"] = row;
    request["component"] = a;
    request["color"] = Json::array({1.0, 0.0, 0.0});
    CHECK_FALSE(errorOf(call(session, "component.update", request)).empty());
  }
  CHECK(componentOf(stateOf(session, row), a)["color"] == Json::array({0.2, 0.4, 0.6}));

  // Saved and read back.
  const Json saved = call(session, "doc.save", {{"doc", row}});
  Session other{"other"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  const Json read = componentOf(stateOf(other, opened["doc"].get<std::uint32_t>()), b);
  CHECK(read["font"] == "dashed");
  CHECK(read["width"] == 0.5);

  // The defaults are no override; null takes each away (Reset, Remove Component Display Override).
  REQUIRE(errorOf(call(session, "component.update", {{"doc", row}, {"component", a}, {"font", "solid"}, {"width", 0.18}})).empty());
  const Json first = componentOf(stateOf(session, row), a);
  CHECK_FALSE(first.contains("font"));
  CHECK_FALSE(first.contains("width"));
  CHECK(first["color"] == Json::array({0.2, 0.4, 0.6}));
  REQUIRE(errorOf(call(session, "component.update", {{"doc", row}, {"components", ids({a, b})}, {"color", nullptr}, {"translucency", nullptr}, {"font", nullptr}, {"width", nullptr}})).empty());
  for (const std::uint32_t id : {a, b}) {
    const Json shown = componentOf(stateOf(session, row), id);
    for (const char* key : {"color", "translucency", "font", "width"}) {
      CHECK_FALSE(shown.contains(key));
    }
  }
  CHECK_FALSE(errorOf(call(session, "component.update", {{"doc", row}, {"components", ids({a, b})}, {"name", "x"}})).empty());
}

TEST_CASE("Edit Object Display on a component of a subassembly: kept in the displayed assembly by path, the subassembly untouched", "[assembly]") {
  Session session{"test"};
  const std::uint32_t brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const std::uint32_t sub = newPart(session, "sub");
  const std::uint32_t q = addComponent(session, sub, brick);
  const std::uint32_t top = newPart(session, "top");
  const std::uint32_t p = addComponent(session, top, brick, at(-40.0, 0.0, 0.0));
  const std::uint32_t s = addComponent(session, top, sub, at(40.0, 0.0, 0.0));
  const Json subSteps = call(session, "doc.steps", {{"doc", sub}});
  const auto update = [&](const Json& entries) { return call(session, "component.update", {{"doc", top}, {"occurrences", entries}}); };
  const auto nested = [&](const Json& state) { return componentOf(state, s)["children"][0]; };

  // The first level in the component, the nested one by its path; one step of undo for both.
  REQUIRE(errorOf(update(Json::array({{{"path", ids({p})}, {"color", {1.0, 0.0, 0.0}}},
                                      {{"path", ids({s, q})}, {"color", {0.0, 0.0, 1.0}}, {"translucency", 40}, {"font", "dashed"}, {"width", 0.7}}})))
              .empty());
  Json state = stateOf(session, top);
  CHECK(componentOf(state, p)["color"] == Json::array({1.0, 0.0, 0.0}));
  CHECK_FALSE(componentOf(state, s).contains("color"));
  CHECK_FALSE(componentOf(state, s).contains("occurrenceDisplay"));
  CHECK(nested(state)["occurrenceDisplay"] == Json{{"color", {0.0, 0.0, 1.0}}, {"translucency", 40}, {"font", "dashed"}, {"width", 0.7}});
  CHECK_FALSE(nested(state).contains("color"));
  CHECK(call(session, "doc.steps", {{"doc", sub}}) == subSteps);
  CHECK_FALSE(componentOf(stateOf(session, sub), q).contains("color"));
  CHECK(state["occurrences"].size() == 4);

  CHECK(call(session, "doc.undo", {{"doc", top}}).empty());
  state = stateOf(session, top);
  CHECK_FALSE(componentOf(state, p).contains("color"));
  CHECK_FALSE(nested(state).contains("occurrenceDisplay"));
  CHECK(call(session, "doc.redo", {{"doc", top}}).empty());
  CHECK(nested(stateOf(session, top))["occurrenceDisplay"]["width"] == 0.7);

  // Changed again, only the settings given; a default takes one away.
  REQUIRE(errorOf(update(Json::array({{{"path", ids({s, q})}, {"font", "solid"}, {"color", {0.0, 1.0, 0.0}}}}))).empty());
  CHECK(nested(stateOf(session, top))["occurrenceDisplay"] == Json{{"color", {0.0, 1.0, 0.0}}, {"translucency", 40}, {"width", 0.7}});

  // Saved and read back, in the file of the displayed assembly only.
  const Json alone = Json::parse(call(session, "doc.save", {{"doc", top}, {"alone", true}})["content"].get<std::string>());
  REQUIRE(alone["assembly"]["occurrenceDisplay"].size() == 1);
  CHECK(alone["assembly"]["occurrenceDisplay"][0]["path"] == ids({s, q}));
  CHECK_FALSE(Json::parse(call(session, "doc.save", {{"doc", sub}, {"alone", true}})["content"].get<std::string>())["assembly"].contains("occurrenceDisplay"));
  const Json saved = call(session, "doc.save", {{"doc", top}});
  Session other{"other"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  CHECK(nested(stateOf(other, opened["doc"].get<std::uint32_t>()))["occurrenceDisplay"]["translucency"] == 40);

  // Refused, nothing changed: a value out of range, a path that leads nowhere, an entry that sets nothing.
  CHECK_FALSE(errorOf(update(Json::array({{{"path", ids({s, q})}, {"width", 0.3}}}))).empty());
  CHECK(errorOf(update(Json::array({{{"path", ids({s, 9})}, {"color", {1.0, 1.0, 1.0}}}}))).find("unknown component") != std::string::npos);
  CHECK_FALSE(errorOf(update(Json::array({{{"path", ids({s, q})}, {"name", "x"}}}))).empty());
  CHECK(nested(stateOf(session, top))["occurrenceDisplay"]["width"] == 0.7);

  // A file where an entry has another form is refused.
  Json wrong = alone;
  wrong["assembly"]["occurrenceDisplay"][0]["font"] = "wavy";
  wrong.erase("id");
  CHECK(errorOf(call(session, "doc.load", {{"content", wrong.dump()}})) == "the components and constraints of this file cannot be read");

  // Reset: null takes every setting away and the entry with them; the same change again is no step.
  REQUIRE(errorOf(update(Json::array({{{"path", ids({s, q})}, {"color", nullptr}, {"translucency", nullptr}, {"font", nullptr}, {"width", nullptr}}}))).empty());
  CHECK_FALSE(nested(stateOf(session, top)).contains("occurrenceDisplay"));
  CHECK_FALSE(Json::parse(call(session, "doc.save", {{"doc", top}, {"alone", true}})["content"].get<std::string>())["assembly"].contains("occurrenceDisplay"));
  CHECK(update(Json::array({{{"path", ids({s, q})}, {"color", nullptr}}})) == Json::object());
}

TEST_CASE("Edit Object Display on a face of a component: kept in the displayed assembly by occurrence and face name, the part untouched", "[assembly]") {
  Session session{"test"};
  const std::uint32_t brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const std::uint32_t sub = newPart(session, "sub");
  const std::uint32_t q = addComponent(session, sub, brick);
  const std::uint32_t top = newPart(session, "top");
  const std::uint32_t p = addComponent(session, top, brick, at(-40.0, 0.0, 0.0));
  const std::uint32_t s = addComponent(session, top, sub, at(40.0, 0.0, 0.0));
  const Json faces = call(session, "doc.names", {{"doc", brick}})["faces"];
  REQUIRE(faces.size() == 6);
  const std::string f0 = faces[0].get<std::string>();
  const std::string f1 = faces[1].get<std::string>();
  const std::string f2 = faces[2].get<std::string>();
  const Json brickSteps = call(session, "doc.steps", {{"doc", brick}});
  const Json subSteps = call(session, "doc.steps", {{"doc", sub}});
  const auto update = [&](const Json& entries) { return call(session, "component.update", {{"doc", top}, {"occurrences", entries}}); };
  const auto nested = [&](const Json& state) { return componentOf(state, s)["children"][0]; };

  REQUIRE(errorOf(update(Json::array({{{"path", ids({p})}, {"faces", Json::array({f0})}, {"color", {1.0, 0.0, 0.0}}},
                                      {{"path", ids({s, q})}, {"faces", Json::array({f1, f2})}, {"color", {0.0, 0.0, 1.0}}, {"translucency", 40}}})))
              .empty());
  Json state = stateOf(session, top);
  CHECK(componentOf(state, p)["faceDisplay"] == Json{{f0, {{"color", {1.0, 0.0, 0.0}}}}});
  CHECK_FALSE(componentOf(state, p).contains("color"));
  CHECK(nested(state)["occurrenceDisplay"]["faceDisplay"].size() == 2);
  CHECK(nested(state)["occurrenceDisplay"]["faceDisplay"][f2]["translucency"] == 40);
  CHECK_FALSE(nested(state)["occurrenceDisplay"].contains("color"));
  CHECK_FALSE(nested(state).contains("faceDisplay"));
  CHECK(call(session, "doc.steps", {{"doc", brick}}) == brickSteps);
  CHECK(call(session, "doc.steps", {{"doc", sub}}) == subSteps);

  // One step of undo; saved and read back.
  CHECK(call(session, "doc.undo", {{"doc", top}}).empty());
  CHECK_FALSE(componentOf(stateOf(session, top), p).contains("faceDisplay"));
  CHECK_FALSE(nested(stateOf(session, top)).contains("occurrenceDisplay"));
  CHECK(call(session, "doc.redo", {{"doc", top}}).empty());
  const Json saved = call(session, "doc.save", {{"doc", top}});
  Session other{"other"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  const Json back = stateOf(other, opened["doc"].get<std::uint32_t>());
  CHECK(componentOf(back, p)["faceDisplay"][f0]["color"] == Json::array({1.0, 0.0, 0.0}));
  CHECK(nested(back)["occurrenceDisplay"]["faceDisplay"][f1]["color"] == Json::array({0.0, 0.0, 1.0}));

  // Refused, nothing changed: a line font on faces, faces given nothing, a translucency out of range.
  CHECK_FALSE(errorOf(update(Json::array({{{"path", ids({p})}, {"faces", Json::array({f0})}, {"font", "dashed"}}}))).empty());
  CHECK_FALSE(errorOf(update(Json::array({{{"path", ids({p})}, {"faces", Json::array({f0})}}}))).empty());
  CHECK_FALSE(errorOf(update(Json::array({{{"path", ids({p})}, {"faces", Json::array({f0})}, {"translucency", 120}}}))).empty());
  CHECK(componentOf(stateOf(session, top), p)["faceDisplay"].size() == 1);

  // Reset takes the faces' settings away, the entry with them.
  REQUIRE(errorOf(update(Json::array({{{"path", ids({p})}, {"faces", Json::array({f0})}, {"color", nullptr}, {"translucency", nullptr}},
                                      {{"path", ids({s, q})}, {"faces", Json::array({f1, f2})}, {"color", nullptr}, {"translucency", nullptr}}})))
              .empty());
  state = stateOf(session, top);
  CHECK_FALSE(componentOf(state, p).contains("faceDisplay"));
  CHECK_FALSE(nested(state).contains("occurrenceDisplay"));
}

TEST_CASE("The colours of faces of a component: followed by its pattern, copied with it, taken away with its override, kept across edits of its part", "[assembly]") {
  Session session{"test"};
  const std::uint32_t brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const std::uint32_t top = newPart(session, "top");
  const std::uint32_t seed = addComponent(session, top, brick);
  const Json red = {{"box:1:zmax", {{"color", {1.0, 0.0, 0.0}}}}};
  REQUIRE(errorOf(call(session, "component.update", {{"doc", top}, {"occurrences", Json::array({{{"path", ids({seed})}, {"faces", {"box:1:zmax"}}, {"color", {1.0, 0.0, 0.0}}}})}})).empty());
  const Json pattern = call(session, "componentPattern.add",
                            {{"doc", top}, {"seed", seed}, {"layout", "linear"}, {"direction1", {{"direction", {1.0, 0.0, 0.0}}, {"count", 3}, {"pitch", 20}}}});
  REQUIRE(errorOf(pattern).empty());
  const auto instance = pattern["components"][0].get<std::uint32_t>();
  CHECK(componentOf(stateOf(session, top), instance)["faceDisplay"] == red);
  CHECK(errorOf(call(session, "component.update", {{"doc", top}, {"component", instance}, {"faceDisplay", nullptr}})).find("follow its seed") != std::string::npos);

  const Json clipboard = call(session, "component.copy", {{"doc", top}, {"components", ids({seed})}})["clipboard"];
  const Json pasted = call(session, "component.paste", {{"doc", top}, {"clipboard", clipboard}});
  REQUIRE(errorOf(pasted).empty());
  int coloured = 0;
  const Json withCopy = stateOf(session, top);
  for (const Json& each : withCopy["components"]) {
    coloured += each.value("faceDisplay", Json()) == red ? 1 : 0;
  }
  CHECK(coloured == 4);

  // A face gone from the part leaves the override unused, and it applies again when the face comes back.
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", brick}, {"id", 1}, {"params", {{"dx", 15.0}, {"dy", 20.0}, {"dz", 30.0}}}})).empty());
  CHECK(call(session, "doc.names", {{"doc", brick}})["faces"].size() == 6);
  REQUIRE(errorOf(call(session, "feature.remove", {{"doc", brick}, {"id", 1}})).empty());
  CHECK(call(session, "doc.names", {{"doc", brick}})["faces"].empty());
  CHECK(componentOf(stateOf(session, top), seed)["faceDisplay"] == red);
  const Json saved = call(session, "doc.save", {{"doc", top}});
  Session other{"other"};
  CHECK(errorOf(call(other, "doc.load", {{"content", saved["content"]}})).empty());
  CHECK(call(session, "doc.undo", {{"doc", brick}}).empty());

  // Remove Component Display Override takes them away with the colour of the whole component, in one step.
  CHECK_FALSE(errorOf(call(session, "component.update", {{"doc", top}, {"component", seed}, {"faceDisplay", Json::object()}})).empty());
  REQUIRE(errorOf(call(session, "component.update", {{"doc", top}, {"component", seed}, {"faceDisplay", nullptr}, {"color", nullptr}})).empty());
  Json state = stateOf(session, top);
  CHECK_FALSE(componentOf(state, seed).contains("faceDisplay"));
  CHECK_FALSE(componentOf(state, instance).contains("faceDisplay"));
  CHECK(call(session, "doc.undo", {{"doc", top}}).empty());
  CHECK(componentOf(stateOf(session, top), seed)["faceDisplay"] == red);
}

TEST_CASE("A body hidden in a component at any depth is kept in the assembly where it was hidden, the part and other assemblies untouched", "[assembly]") {
  Session session{"test"};
  const std::uint32_t brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const std::uint32_t sub = newPart(session, "sub");
  const std::uint32_t q = addComponent(session, sub, brick);
  const std::uint32_t top = newPart(session, "top");
  const std::uint32_t p = addComponent(session, top, brick, at(-40.0, 0.0, 0.0));
  const std::uint32_t s = addComponent(session, top, sub, at(40.0, 0.0, 0.0));
  const std::uint32_t elsewhere = newPart(session, "elsewhere");
  const std::uint32_t e = addComponent(session, elsewhere, sub);
  const Json brickSteps = call(session, "doc.steps", {{"doc", brick}});
  const Json subSteps = call(session, "doc.steps", {{"doc", sub}});
  const auto update = [&](const Json& entries) { return call(session, "component.update", {{"doc", top}, {"occurrences", entries}}); };
  const auto hiddenIn = [&](const Json& state, const std::vector<std::uint32_t>& path) {
    for (const Json& occurrence : state["occurrences"]) {
      if (occurrence["path"] == Json(path)) {
        return occurrence.value("hiddenBodies", Json::array());
      }
    }
    FAIL("no occurrence " << Json(path).dump());
    return Json();
  };

  REQUIRE(errorOf(update(Json::array({{{"path", ids({s, q})}, {"hiddenBodies", {"Body (2)", "Body (1)"}}}, {{"path", ids({p})}, {"hiddenBodies", Json::array({"Body (1)"})}}}))).empty());
  const Json state = stateOf(session, top);
  CHECK(hiddenIn(state, {s, q}) == Json::array({"Body (1)", "Body (2)"}));
  CHECK(hiddenIn(state, {p}) == Json::array({"Body (1)"}));
  CHECK(hiddenIn(state, {s}).empty());
  CHECK(hiddenIn(stateOf(session, sub), {q}).empty());
  CHECK(hiddenIn(stateOf(session, elsewhere), {e, q}).empty());
  CHECK(call(session, "doc.steps", {{"doc", brick}}) == brickSteps);
  CHECK(call(session, "doc.steps", {{"doc", sub}}) == subSteps);

  // One step of undo; the same change again is none.
  CHECK(call(session, "doc.undo", {{"doc", top}}).empty());
  CHECK(hiddenIn(stateOf(session, top), {s, q}).empty());
  CHECK(call(session, "doc.redo", {{"doc", top}}).empty());
  const Json topSteps = call(session, "doc.steps", {{"doc", top}});
  REQUIRE(errorOf(update(Json::array({{{"path", ids({p})}, {"hiddenBodies", Json::array({"Body (1)"})}}}))).empty());
  CHECK(call(session, "doc.steps", {{"doc", top}}) == topSteps);

  // Saved in the file of the assembly where it was hidden only, and read back.
  const Json alone = Json::parse(call(session, "doc.save", {{"doc", top}, {"alone", true}})["content"].get<std::string>());
  REQUIRE(alone["assembly"]["occurrenceBodies"].size() == 2);
  for (const std::uint32_t doc : {sub, brick, elsewhere}) {
    const Json file = Json::parse(call(session, "doc.save", {{"doc", doc}, {"alone", true}})["content"].get<std::string>());
    CHECK_FALSE(file.value("assembly", Json::object()).contains("occurrenceBodies"));
  }
  Session other{"other"};
  const Json opened = call(other, "doc.load", {{"content", call(session, "doc.save", {{"doc", top}})["content"]}});
  REQUIRE(errorOf(opened).empty());
  CHECK(hiddenIn(stateOf(other, opened["doc"].get<std::uint32_t>()), {s, q}) == Json::array({"Body (1)", "Body (2)"}));

  // Refused: a path that leads nowhere, names that are not names; a file of another form.
  CHECK(errorOf(update(Json::array({{{"path", ids({s, 9})}, {"hiddenBodies", Json::array({"Body (1)"})}}}))).find("unknown component") != std::string::npos);
  CHECK_FALSE(errorOf(update(Json::array({{{"path", ids({p})}, {"hiddenBodies", Json::array({1})}}}))).empty());
  Json wrong = alone;
  wrong["assembly"]["occurrenceBodies"][0]["hidden"] = "Body (1)";
  wrong.erase("id");
  CHECK(errorOf(call(session, "doc.load", {{"content", wrong.dump()}})) == "the components and constraints of this file cannot be read");

  // Shown again: an empty list takes the entry away.
  REQUIRE(errorOf(update(Json::array({{{"path", ids({s, q})}, {"hiddenBodies", Json::array()}}, {{"path", ids({p})}, {"hiddenBodies", Json::array()}}}))).empty());
  CHECK_FALSE(Json::parse(call(session, "doc.save", {{"doc", top}, {"alone", true}})["content"].get<std::string>())["assembly"].contains("occurrenceBodies"));
}

TEST_CASE("a visual material on a component, at any depth, is a display override kept in the displayed assembly", "[assembly]") {
  Session session{"test"};
  const std::uint32_t brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const std::uint32_t sub = newPart(session, "sub");
  const std::uint32_t q = addComponent(session, sub, brick);
  const std::uint32_t top = newPart(session, "top");
  const std::uint32_t p = addComponent(session, top, brick, at(-40.0, 0.0, 0.0));
  const std::uint32_t s = addComponent(session, top, sub, at(40.0, 0.0, 0.0));
  const Json brickSteps = call(session, "doc.steps", {{"doc", brick}});
  const Json glass = {{"name", "Blue Glass"}, {"category", "Glass"}, {"color", {0.2, 0.4, 0.9}}, {"transmission", 0.8}, {"texture", "brushed"}};
  const auto update = [&](const Json& entries) { return call(session, "component.update", {{"doc", top}, {"occurrences", entries}}); };

  REQUIRE(errorOf(update(Json::array({{{"path", ids({p})}, {"visualMaterial", glass}}, {{"path", ids({s, q})}, {"visualMaterial", glass}}}))).empty());
  Json state = stateOf(session, top);
  // Kept with its finish defaulted, as a part keeps a record.
  const Json kept = componentOf(state, p)["visualMaterial"];
  CHECK(kept["name"] == "Blue Glass");
  CHECK(kept["roughness"] == 0.5);
  CHECK(kept["transmission"] == 0.8);
  CHECK(kept["texture"] == "brushed");
  CHECK(componentOf(state, s)["children"][0]["occurrenceDisplay"]["visualMaterial"] == kept);
  CHECK(call(session, "doc.steps", {{"doc", brick}}) == brickSteps);
  CHECK(call(session, "doc.state", {{"doc", brick}}).value("visualMaterials", Json::array()).empty());

  const Json saved = call(session, "doc.save", {{"doc", top}});
  Session other{"other"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  CHECK(componentOf(stateOf(other, opened["doc"].get<std::uint32_t>()), p)["visualMaterial"] == kept);

  // A record without a colour, or a bare name, is refused; null takes it away, one step of undo.
  CHECK_FALSE(errorOf(update(Json::array({{{"path", ids({p})}, {"visualMaterial", {{"name", "x"}}}}}))).empty());
  CHECK_FALSE(errorOf(update(Json::array({{{"path", ids({p})}, {"visualMaterial", "Brushed Steel"}}}))).empty());
  CHECK(componentOf(stateOf(session, top), p)["visualMaterial"] == kept);
  REQUIRE(errorOf(call(session, "component.update", {{"doc", top}, {"component", p}, {"visualMaterial", nullptr}})).empty());
  CHECK_FALSE(componentOf(stateOf(session, top), p).contains("visualMaterial"));
  CHECK(call(session, "doc.undo", {{"doc", top}}).empty());
  CHECK(componentOf(stateOf(session, top), p)["visualMaterial"] == kept);

  // Followed by a pattern of the component, carried by copy and paste.
  const Json pattern = call(session, "componentPattern.add",
                            {{"doc", top}, {"seed", p}, {"layout", "linear"}, {"direction1", {{"direction", {0.0, 1.0, 0.0}}, {"count", 2}, {"pitch", 40}}}});
  REQUIRE(errorOf(pattern).empty());
  CHECK(componentOf(stateOf(session, top), pattern["components"][0].get<std::uint32_t>())["visualMaterial"] == kept);
  const Json clipboard = call(session, "component.copy", {{"doc", top}, {"components", ids({p})}})["clipboard"];
  REQUIRE(errorOf(call(session, "component.paste", {{"doc", top}, {"clipboard", clipboard}})).empty());
  int looked = 0;
  const Json pastedState = stateOf(session, top);
  for (const Json& each : pastedState["components"]) {
    looked += each.value("visualMaterial", Json()) == kept ? 1 : 0;
  }
  CHECK(looked == 3);
}
