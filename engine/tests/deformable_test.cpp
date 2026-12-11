// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <string>

#include "assembly_support.hpp"

using namespace assembled;

namespace {

// A len x 10 x h plate: 500 mm3 as made.
std::uint32_t plate(Session& session) {
  const auto doc = newPart(session, "Plate");
  REQUIRE(errorOf(call(session, "expression.add", {{"doc", doc}, {"name", "len"}, {"formula", "10"}, {"unit", "length"}})).empty());
  REQUIRE(errorOf(call(session, "expression.add", {{"doc", doc}, {"name", "h"}, {"formula", "5"}, {"unit", "length"}})).empty());
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", "len"}, {"dy", 10.0}, {"dz", "h"}}}}).contains("id"));
  return doc;
}

double volumeOf(Session& session, std::uint32_t assembly, std::uint32_t component) {
  const Json measured = call(session, "measure.body", {{"doc", assembly}, {"occurrence", ids({component})}});
  REQUIRE(errorOf(measured).empty());
  return measured["volume"].get<double>();
}

double partVolume(Session& session, std::uint32_t doc) { return call(session, "doc.state", {{"doc", doc}})["stats"]["volume"].get<double>(); }

Json deform(Session& session, std::uint32_t assembly, std::uint32_t component, Json values) {
  return call(session, "component.update", {{"doc", assembly}, {"component", component}, {"deform", std::move(values)}});
}

Json occurrenceOf(const Json& state, std::uint32_t component) {
  for (const Json& occurrence : state["occurrences"]) {
    if (occurrence["path"] == ids({component})) {
      return occurrence;
    }
  }
  FAIL("no occurrence of component " << component);
  return {};
}

}  // namespace

TEST_CASE("two components of one part with values of their own have their own shapes, and the part keeps its own") {
  Session session("test");
  const auto part = plate(session);
  const auto rig = newPart(session, "Rig");
  const auto a = addComponent(session, rig, part);
  const auto b = addComponent(session, rig, part, at(0.0, 40.0, 0.0));
  const auto c = addComponent(session, rig, part, at(0.0, 80.0, 0.0));

  REQUIRE(errorOf(deform(session, rig, a, Json::array({{{"name", "len"}, {"formula", "30"}}}))).empty());
  CHECK_THAT(volumeOf(session, rig, a), WithinAbs(1500.0, 1e-6));
  CHECK_THAT(volumeOf(session, rig, b), WithinAbs(500.0, 1e-6));
  CHECK_THAT(partVolume(session, part), WithinAbs(500.0, 1e-6));

  Json state = stateOf(session, rig);
  const Json shownA = occurrenceOf(state, a);
  CHECK(shownA["doc"] != part);
  CHECK(occurrenceOf(state, b)["doc"] == part);
  int copies = 0;
  for (const Json& listed : state["parts"]) {
    if (listed.contains("deformedFrom")) {
      ++copies;
      CHECK(listed["doc"] == shownA["doc"]);
      CHECK(listed["deformedFrom"] == part);
      CHECK(listed["saved"] == true);
    }
  }
  CHECK(copies == 1);
  const Json node = componentOf(state, a);
  CHECK(node["doc"] == part);
  CHECK(node["deform"] == Json::array({{{"name", "len"}, {"formula", "30"}}}));
  CHECK(node["deformError"] == "");
  CHECK_FALSE(componentOf(state, b).contains("deform"));

  // The same values show the same copy.
  REQUIRE(errorOf(deform(session, rig, c, Json::array({{{"name", "len"}, {"formula", 30}}}))).empty());
  CHECK(occurrenceOf(stateOf(session, rig), c)["doc"] == occurrenceOf(stateOf(session, rig), a)["doc"]);
  CHECK_THAT(volumeOf(session, rig, c), WithinAbs(1500.0, 1e-6));

  // The copy is read, never changed.
  const auto copy = shownA["doc"].get<std::uint32_t>();
  CHECK_THAT(partVolume(session, copy), WithinAbs(1500.0, 1e-6));
  CHECK_FALSE(errorOf(call(session, "feature.add", {{"doc", copy}, {"type", "block"}, {"params", {{"dx", 1.0}, {"dy", 1.0}, {"dz", 1.0}}}})).empty());
  CHECK_FALSE(errorOf(call(session, "assembly.setWorkPart", {{"doc", rig}, {"occurrence", ids({a})}})).empty());

  // A change of the part reaches its copies, with their own values kept.
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", part}, {"name", "h"}, {"formula", "10"}})).empty());
  CHECK_THAT(volumeOf(session, rig, a), WithinAbs(3000.0, 1e-6));
  CHECK_THAT(volumeOf(session, rig, b), WithinAbs(1000.0, 1e-6));

  // Undone and redone as one step of the assembly; null takes the values away.
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", rig}})).empty());
  CHECK_THAT(volumeOf(session, rig, c), WithinAbs(1000.0, 1e-6));
  REQUIRE(errorOf(call(session, "doc.redo", {{"doc", rig}})).empty());
  CHECK_THAT(volumeOf(session, rig, c), WithinAbs(3000.0, 1e-6));
  REQUIRE(errorOf(deform(session, rig, c, nullptr)).empty());
  CHECK_FALSE(componentOf(stateOf(session, rig), c).contains("deform"));
  CHECK_THAT(volumeOf(session, rig, c), WithinAbs(1000.0, 1e-6));
}

TEST_CASE("a value driven by an expression of the assembly follows it") {
  Session session("test");
  const auto part = plate(session);
  const auto rig = newPart(session, "Rig");
  const auto a = addComponent(session, rig, part);
  REQUIRE(errorOf(call(session, "expression.add", {{"doc", rig}, {"name", "span"}, {"formula", "20"}, {"unit", "length"}})).empty());
  REQUIRE(errorOf(deform(session, rig, a, Json::array({{{"name", "len"}, {"formula", "span * 2"}}}))).empty());
  CHECK_THAT(volumeOf(session, rig, a), WithinAbs(2000.0, 1e-6));
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", rig}, {"name", "span"}, {"formula", "35"}})).empty());
  CHECK_THAT(volumeOf(session, rig, a), WithinAbs(3500.0, 1e-6));
  CHECK_THAT(partVolume(session, part), WithinAbs(500.0, 1e-6));
}

TEST_CASE("deformations that cannot be made are refused or said") {
  Session session("test");
  const auto part = plate(session);
  const auto bare = newPart(session, "Bare");
  const auto rig = newPart(session, "Rig");
  const auto a = addComponent(session, rig, part);
  const auto b = addComponent(session, rig, bare, at(50.0, 0.0, 0.0));
  CHECK_FALSE(errorOf(deform(session, rig, a, Json::array({{{"name", "nope"}, {"formula", "3"}}}))).empty());
  CHECK_FALSE(errorOf(deform(session, rig, a, Json::array({{{"name", "len"}, {"formula", "missing + 1"}}}))).empty());
  CHECK_FALSE(errorOf(deform(session, rig, a, Json::array({{{"name", "len"}, {"formula", "3"}}, {{"name", "len"}, {"formula", "4"}}}))).empty());
  CHECK_FALSE(errorOf(deform(session, rig, a, "len=3")).empty());
  CHECK_FALSE(errorOf(deform(session, rig, b, Json::array({{{"name", "len"}, {"formula", "3"}}}))).empty());
  CHECK_FALSE(componentOf(stateOf(session, rig), a).contains("deform"));

  // A value that fails the replay leaves the component showing its part, and says why.
  REQUIRE(errorOf(call(session, "expression.add", {{"doc", rig}, {"name", "gap"}, {"formula", "4"}, {"unit", "length"}})).empty());
  REQUIRE(errorOf(deform(session, rig, a, Json::array({{{"name", "len"}, {"formula", "gap"}}}))).empty());
  REQUIRE(errorOf(call(session, "expression.remove", {{"doc", rig}, {"name", "gap"}})).empty());
  const Json node = componentOf(stateOf(session, rig), a);
  CHECK_FALSE(node["deformError"].get<std::string>().empty());
  CHECK_THAT(volumeOf(session, rig, a), WithinAbs(500.0, 1e-6));
}

TEST_CASE("deformed components are saved with the assembly and read back") {
  Session session("test");
  const auto part = plate(session);
  const auto rig = newPart(session, "Rig");
  const auto a = addComponent(session, rig, part);
  const auto b = addComponent(session, rig, part, at(0.0, 40.0, 0.0));
  REQUIRE(errorOf(deform(session, rig, a, Json::array({{{"name", "len"}, {"formula", "25"}}, {{"name", "h"}, {"formula", "4"}}}))).empty());
  const Json saved = call(session, "doc.save", {{"doc", rig}});
  REQUIRE(errorOf(saved).empty());

  Session other{"other"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  const auto read = opened["doc"].get<std::uint32_t>();
  CHECK(componentOf(stateOf(other, read), a)["deform"].size() == 2);
  CHECK_THAT(volumeOf(other, read, a), WithinAbs(1000.0, 1e-6));
  CHECK_THAT(volumeOf(other, read, b), WithinAbs(500.0, 1e-6));
}

TEST_CASE("a renamed expression is renamed in the deform values and the references of the loaded files that read it") {
  Session session("test");
  const auto part = plate(session);
  const auto rig = newPart(session, "Rig");
  const auto a = addComponent(session, rig, part);
  REQUIRE(errorOf(deform(session, rig, a, Json::array({{{"name", "len"}, {"formula", "30"}}}))).empty());
  const auto reader = newPart(session, "Reader");
  REQUIRE(errorOf(call(session, "expression.add", {{"doc", reader}, {"name", "l"}, {"formula", R"("Plate"::len * 2)"}, {"unit", "length"}})).empty());

  const Json renamed = call(session, "expression.rename", {{"doc", part}, {"name", "len"}, {"to", "plateLength"}});
  REQUIRE(errorOf(renamed).empty());
  CHECK(renamed["followed"] == 2);
  CHECK_FALSE(renamed.contains("warning"));
  const Json node = componentOf(stateOf(session, rig), a);
  CHECK(node["deform"] == Json::array({{{"name", "plateLength"}, {"formula", "30"}}}));
  CHECK(node["deformError"] == "");
  CHECK_THAT(volumeOf(session, rig, a), WithinAbs(1500.0, 1e-6));
  const Json read = call(session, "doc.state", {{"doc", reader}});
  REQUIRE(read["interpart"].size() == 1);
  CHECK(read["interpart"][0]["expression"] == "plateLength");
  for (const Json& expression : read["expressions"]) {
    if (expression["name"] == "l") {
      CHECK(expression["formula"] == R"("Plate"::plateLength * 2)");
      CHECK(expression["value"] == 20.0);
    }
  }

  // Undone and redone in the part, the rename takes the files that followed it back and forth, without a step of their own.
  const auto stepsOf = [&](std::uint32_t doc) { return call(session, "doc.steps", {{"doc", doc}})["steps"].get<std::size_t>(); };
  const std::size_t rigSteps = stepsOf(rig);
  const std::size_t readerSteps = stepsOf(reader);
  const auto follows = [&](const std::string& name) {
    const Json deformed = componentOf(stateOf(session, rig), a);
    CHECK(deformed["deform"] == Json::array({{{"name", name}, {"formula", "30"}}}));
    CHECK(deformed["deformError"] == "");
    CHECK_THAT(volumeOf(session, rig, a), WithinAbs(1500.0, 1e-6));
    const Json reference = call(session, "doc.state", {{"doc", reader}})["interpart"];
    REQUIRE(reference.size() == 1);
    CHECK(reference[0]["expression"] == name);
    CHECK(reference[0]["state"] == "upToDate");
  };
  call(session, "doc.undo", {{"doc", part}});
  follows("len");
  call(session, "doc.redo", {{"doc", part}});
  follows("plateLength");
  CHECK(stepsOf(rig) == rigSteps);
  CHECK(stepsOf(reader) == readerSteps);

  // A file not loaded cannot be followed: the rename says so.
  const auto other = newPart(session, "Other");
  REQUIRE(call(session, "feature.add", {{"doc", other}, {"type", "block"}, {"params", {{"dx", 1.0}, {"dy", 1.0}, {"dz", 1.0}}}}).contains("id"));
  addComponent(session, rig, other, at(0.0, 40.0, 0.0));
  REQUIRE(errorOf(call(session, "doc.close", {{"doc", other}})).empty());
  const Json again = call(session, "expression.rename", {{"doc", part}, {"name", "h"}, {"to", "thickness"}});
  REQUIRE(errorOf(again).empty());
  CHECK(again["followed"] == 0);
  CHECK(again.value("warning", "").starts_with("1 file is not loaded"));
}
