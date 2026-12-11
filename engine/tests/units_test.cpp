// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <numbers>
#include <regex>
#include <span>
#include <string>
#include <vector>

#include <catch2/matchers/catch_matchers_string.hpp>

#include "assembly_support.hpp"
#include "kernel/solid.hpp"
#include "model/expressions.hpp"

using namespace assembled;
using Catch::Matchers::WithinRel;

namespace {

constexpr double inch = 25.4;
const double cubicInch = std::pow(inch, 3);

std::uint32_t inchPart(Session& session, const std::string& name) {
  const Json made = call(session, "doc.create", {{"name", name}, {"units", "in"}});
  REQUIRE(errorOf(made).empty());
  return made["doc"].get<std::uint32_t>();
}

double volumeOf(Session& session, std::uint32_t doc) { return call(session, "doc.state", {{"doc", doc}})["stats"]["volume"].get<double>(); }

std::string exported(Session& session, std::uint32_t doc, std::uint32_t schema = 0) {
  protocol::Writer body;
  body.u32(doc);
  body.u32(schema);
  std::uint16_t status = 0;
  const auto response = exchange(session, std::move(body), protocol::Opcode::ExportStep, status);
  REQUIRE(status == 0);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  const auto text = reader.array<char>();
  return {text.begin(), text.end()};
}

}  // namespace

TEST_CASE("a unit in brackets makes a length in millimetres, and plain numbers beside a length read in the unit around them") {
  const model::Expressions table({{"a", "(2)[in]", "length"},
                                  {"b", "(a + 1)[in]", "length"},
                                  {"c", "25[mm] + 1[in]", "length"},
                                  {"n", "4", "none"},
                                  {"d", "(a / n * 2 + 0.5)[in]", "length"},
                                  {"e", "(max(a, 3))[in]", "length"},
                                  {"old", "20", "length"},
                                  {"f", "old + 1[cm]", "length"}});
  CHECK_THAT(table.valueOf("a"), WithinRel(50.8, 1e-12));
  CHECK_THAT(table.valueOf("b"), WithinRel(76.2, 1e-12));
  CHECK_THAT(table.valueOf("c"), WithinRel(50.4, 1e-12));
  CHECK_THAT(table.valueOf("d"), WithinRel(25.4 + 12.7, 1e-12));
  CHECK_THAT(table.valueOf("e"), WithinRel(76.2, 1e-12));
  CHECK_THAT(table.valueOf("f"), WithinRel(30.0, 1e-12));
  CHECK_THAT(table.evaluate("(a * 2)[in]"), WithinRel(101.6, 1e-12));
  CHECK_THAT(table.evaluate("sqrt(a * a)"), WithinRel(50.8, 1e-12));
  // Without a unit a formula reads as it always did.
  CHECK(table.evaluate("10") == 10.0);
  CHECK(table.evaluate("old * 2 + 1") == 41.0);
  CHECK(table.evaluate("(10)[mm]") == 10.0);
  CHECK(table.evaluate("2[ft]") == 609.6);
  CHECK(model::Expressions::references("(a + 1)[in]") == std::vector<std::string>{"a"});
  CHECK(model::Expressions::renamed("(a + 1)[in]", "a", "width") == "(width + 1)[in]");
  CHECK_THROWS_WITH(table.evaluate("2[yd]"), Catch::Matchers::ContainsSubstring("a unit is written"));
  CHECK_THROWS(table.evaluate("2[in"));
}

TEST_CASE("a conditional formula takes one branch and drives a block") {
  const model::Expressions table({{"d", "8", "length"},
                                  {"side", "if (d == 4) 1 else if (d == 8) 2 else 3", "length"},
                                  {"safe", "if (d > 100) 1 / (d - 8) else (d - 3)", "length"},
                                  {"inches", "(if (d < 0.1) 2 else 3)[in]", "length"}});
  CHECK(table.valueOf("side") == 2.0);
  CHECK(table.valueOf("safe") == 5.0);
  CHECK_THAT(table.valueOf("inches"), WithinRel(3 * inch, 1e-12));
  CHECK(table.evaluate("10 + (if (d != 8) 1 else 2)") == 12.0);
  CHECK(table.evaluate("max(if (d <= 8) 4 else 9, if (d >= 9) 7 else 1)") == 4.0);
  CHECK(model::Expressions::references("if (d > 1) a else b") == std::vector<std::string>{"d", "a", "b"});
  CHECK(model::Expressions::renamed("if (d > 1) a else d", "d", "w") == "if (w > 1) a else w");
  CHECK_FALSE(model::Expressions::validName("else"));
  CHECK_THROWS_WITH(table.evaluate("if (d > 1) 2"), Catch::Matchers::ContainsSubstring("needs an else"));
  CHECK_THROWS_WITH(table.evaluate("if (d) 2 else 3"), Catch::Matchers::ContainsSubstring("compares two values"));

  Session session{"test"};
  const std::uint32_t part = call(session, "doc.create", {{"name", "block"}})["doc"].get<std::uint32_t>();
  REQUIRE(errorOf(call(session, "expression.add", {{"doc", part}, {"name", "d"}, {"formula", "8"}, {"unit", "length"}})).empty());
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "block"}, {"params", {{"dx", "if (d == 8) 10 else 20"}, {"dy", 5}, {"dz", 2}}}})).empty());
  Json stats = call(session, "doc.state", {{"doc", part}})["stats"];
  CHECK_THAT(stats["volume"].get<double>(), WithinRel(100.0, 1e-9));
  CHECK_THAT(stats["area"].get<double>(), WithinRel(160.0, 1e-9));
  CHECK(stats["faces"] == 6);
  CHECK(stats["edges"] == 12);
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", part}, {"name", "d"}, {"formula", "9"}})).empty());
  CHECK_THAT(volumeOf(session, part), WithinRel(200.0, 1e-9));
}

TEST_CASE("an inch part keeps its units in its file, measures in millimetres inside, and reopens in inches") {
  Session session{"test"};
  const std::uint32_t part = inchPart(session, "plate");
  CHECK(call(session, "doc.state", {{"doc", part}})["units"] == "in");
  // A block of 2 x 3 x 4 inches, its sizes typed in inches.
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "block"}, {"params", {{"dx", "(2)[in]"}, {"dy", "(3)[in]"}, {"dz", "(4)[in]"}}}})).empty());
  const double volume = volumeOf(session, part);
  CHECK_THAT(volume, WithinRel(24.0 * cubicInch, 1e-9));
  CHECK_THAT(volume / cubicInch, WithinRel(24.0, 1e-9));
  const Json state = call(session, "doc.state", {{"doc", part}});
  CHECK_THAT(state["features"][0]["info"]["values"]["dx"].get<double>(), WithinRel(50.8, 1e-12));

  // An expression typed in inches drives the block.
  REQUIRE(errorOf(call(session, "expression.add", {{"doc", part}, {"name", "w"}, {"formula", "(1.5)[in]"}, {"unit", "length"}})).empty());
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", part}, {"id", 1}, {"params", {{"dx", "(w * 2)[in]"}, {"dy", "(w + 1.5)[in]"}, {"dz", "(4)[in]"}}}})).empty());
  CHECK_THAT(volumeOf(session, part) / cubicInch, WithinRel(36.0, 1e-9));

  const Json saved = call(session, "doc.save", {{"doc", part}});
  const Json file = Json::parse(saved["content"].get<std::string>());
  CHECK(file["version"] == 5);
  CHECK(file["units"] == "in");
  const Json reopened = call(session, "doc.load", {{"content", saved["content"]}, {"contents", saved.value("contents", Json::object())}});
  REQUIRE(errorOf(reopened).empty());
  const auto copy = reopened["doc"].get<std::uint32_t>();
  CHECK(call(session, "doc.state", {{"doc", copy}})["units"] == "in");
  CHECK_THAT(volumeOf(session, copy) / cubicInch, WithinRel(36.0, 1e-9));
}

TEST_CASE("a part in millimetres is written in version 4 without units, and a part's units are mm or in") {
  Session session{"test"};
  const std::uint32_t part = blockPart(session, "brick", 10.0, 20.0, 30.0);
  CHECK(call(session, "doc.state", {{"doc", part}})["units"] == "mm");
  const Json file = Json::parse(call(session, "doc.save", {{"doc", part}})["content"].get<std::string>());
  CHECK(file["version"] == 4);
  CHECK_FALSE(file.contains("units"));
  CHECK(errorOf(call(session, "doc.create", {{"units", "yd"}})).find("the units of a part are mm or in") != std::string::npos);
  Json wrong = file;
  wrong["units"] = "cm";
  CHECK(errorOf(call(session, "doc.load", {{"content", wrong.dump()}})).find("the units of a part are mm or in") != std::string::npos);
}

TEST_CASE("a sketch dimension typed in inches sizes the sketch in millimetres") {
  Session session{"test"};
  const std::uint32_t part = inchPart(session, "sketched");
  const Json sketch = {
      {"plane", {{"type", "datum"}, {"name", "XY"}}},
      {"entities",
       {{{"id", 1}, {"type", "point"}, {"x", 0.0}, {"y", 0.0}},
        {{"id", 2}, {"type", "point"}, {"x", 40.0}, {"y", 0.0}},
        {{"id", 3}, {"type", "point"}, {"x", 40.0}, {"y", 30.0}},
        {{"id", 4}, {"type", "point"}, {"x", 0.0}, {"y", 30.0}},
        {{"id", 11}, {"type", "line"}, {"p1", 1}, {"p2", 2}},
        {{"id", 12}, {"type", "line"}, {"p1", 2}, {"p2", 3}},
        {{"id", 13}, {"type", "line"}, {"p1", 3}, {"p2", 4}},
        {{"id", 14}, {"type", "line"}, {"p1", 4}, {"p2", 1}}}},
      {"constraints",
       {{{"id", 1}, {"type", "horizontal"}, {"refs", {11}}},
        {{"id", 2}, {"type", "horizontal"}, {"refs", {13}}},
        {{"id", 3}, {"type", "vertical"}, {"refs", {12}}},
        {{"id", 4}, {"type", "vertical"}, {"refs", {14}}},
        {{"id", 5}, {"type", "coincident"}, {"refs", {1, 0}}},
        {{"id", 6}, {"type", "length"}, {"refs", {11}}, {"value", "(2)[in]"}, {"name", "len"}},
        {{"id", 7}, {"type", "length"}, {"refs", {12}}, {"value", "(len / 2)[in]"}}}}};
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "sketch"}, {"params", sketch}})).empty());
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "extrude"}, {"params", {{"sketch", 1}, {"end", "(0.5)[in]"}, {"boolean", "new"}}}})).empty());
  CHECK_THAT(volumeOf(session, part) / cubicInch, WithinRel(2.0 * 1.0 * 0.5, 1e-9));
  const Json expressions = call(session, "doc.state", {{"doc", part}})["expressions"];
  REQUIRE(expressions.size() == 1);
  CHECK_THAT(expressions[0]["value"].get<double>(), WithinRel(50.8, 1e-12));
}

TEST_CASE("STEP export writes the part's unit and import reads it back into a part of that unit") {
  Session session{"test"};
  const std::uint32_t part = inchPart(session, "plate");
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "block"}, {"params", {{"dx", "(2)[in]"}, {"dy", "(3)[in]"}, {"dz", "(4)[in]"}}}})).empty());
  const std::string step = exported(session, part);
  CHECK(kernel::stepLengthUnit(step) == "in");
  CHECK(step.find("'INCH'") != std::string::npos);
  // The file holds inches: the far corner of the block is (2, 3, 4), and nothing lies beyond it, so a
  // writer that converted the shape already scaled would fail here.
  bool corner = false;
  double largest = 0.0;
  const std::regex point(R"(CARTESIAN_POINT\('[^']*',\(([^,()]+),([^,()]+),([^,()]+)\)\))");
  for (auto found = std::sregex_iterator(step.begin(), step.end(), point); found != std::sregex_iterator(); ++found) {
    const std::array<double, 3> at = {std::stod((*found)[1]), std::stod((*found)[2]), std::stod((*found)[3])};
    corner = corner || (std::abs(at[0] - 2.0) < 1e-9 && std::abs(at[1] - 3.0) < 1e-9 && std::abs(at[2] - 4.0) < 1e-9);
    largest = std::max({largest, std::abs(at[0]), std::abs(at[1]), std::abs(at[2])});
  }
  CHECK(corner);
  CHECK(largest < 4.0 + 1e-9);

  const std::uint32_t target = newPart(session, "opened");
  CHECK(call(session, "doc.state", {{"doc", target}})["units"] == "mm");
  REQUIRE(errorOf(call(session, "doc.importStep", {{"doc", target}, {"content", step}})).empty());
  CHECK(call(session, "doc.state", {{"doc", target}})["units"] == "in");
  CHECK_THAT(volumeOf(session, target), WithinRel(24.0 * cubicInch, 1e-6));

  // Into a part that holds something already, the part keeps its own units.
  const std::uint32_t brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  REQUIRE(errorOf(call(session, "doc.importStep", {{"doc", brick}, {"content", step}})).empty());
  CHECK(call(session, "doc.state", {{"doc", brick}})["units"] == "mm");

  const std::string metric = exported(session, brick);
  CHECK(kernel::stepLengthUnit(metric) == "mm");
  CHECK(metric.find("'INCH'") == std::string::npos);
}

TEST_CASE("AP242 export of a part in inches writes inches once, read back at its true size") {
  Session session{"test"};
  const std::uint32_t part = inchPart(session, "plate");
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "block"}, {"params", {{"dx", "(2)[in]"}, {"dy", "(3)[in]"}, {"dz", "(4)[in]"}}}})).empty());
  const std::string step = exported(session, part, 1);
  CHECK(step.find("AP242") != std::string::npos);
  CHECK(kernel::stepLengthUnit(step) == "in");
  double largest = 0.0;
  const std::regex point(R"(CARTESIAN_POINT\('[^']*',\(([^,()]+),([^,()]+),([^,()]+)\)\))");
  for (auto found = std::sregex_iterator(step.begin(), step.end(), point); found != std::sregex_iterator(); ++found) {
    largest = std::max({largest, std::abs(std::stod((*found)[1])), std::abs(std::stod((*found)[2])), std::abs(std::stod((*found)[3]))});
  }
  CHECK_THAT(largest, WithinRel(4.0, 1e-9));
  const std::uint32_t target = newPart(session, "opened");
  REQUIRE(errorOf(call(session, "doc.importStep", {{"doc", target}, {"content", step}})).empty());
  CHECK(call(session, "doc.state", {{"doc", target}})["units"] == "in");
  CHECK_THAT(volumeOf(session, target), WithinRel(24.0 * cubicInch, 1e-6));
}

TEST_CASE("an assembly places parts in millimetres and in inches together, each at its true size") {
  Session session{"test"};
  const std::uint32_t inchCube = inchPart(session, "inch cube");
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", inchCube}, {"type", "block"}, {"params", {{"dx", "(1)[in]"}, {"dy", "(1)[in]"}, {"dz", "(1)[in]"}}}})).empty());
  const std::uint32_t brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const std::uint32_t assembly = inchPart(session, "mixed");
  const std::uint32_t cube = addComponent(session, assembly, inchCube);
  const std::uint32_t moved = addComponent(session, assembly, brick, at(2 * inch, 0.0, 0.0));
  const Json measured = call(session, "measure.body", {{"doc", assembly}, {"assembly", true}});
  CHECK_THAT(measured["volume"].get<double>(), WithinRel(cubicInch + 6000.0, 1e-9));
  CHECK(moved != 0);
  const Json tree = stateOf(session, assembly);
  CHECK(componentOf(tree, cube)["units"] == "in");
  CHECK(componentOf(tree, moved)["units"] == "mm");
  // A new part made in the assembly is made in the units given.
  const Json made = call(session, "component.add", {{"doc", assembly}, {"part", {{"new", true}, {"name", "spacer"}, {"units", "in"}}}});
  REQUIRE(errorOf(made).empty());
  CHECK(call(session, "doc.state", {{"doc", made["doc"]}})["units"] == "in");

  const Json saved = call(session, "doc.save", {{"doc", assembly}});
  const Json reopened = call(session, "doc.load", {{"content", saved["content"]}, {"contents", saved.value("contents", Json::object())}});
  REQUIRE(errorOf(reopened).empty());
  const auto copy = reopened["doc"].get<std::uint32_t>();
  CHECK_THAT(call(session, "measure.body", {{"doc", copy}, {"assembly", true}})["volume"].get<double>(), WithinRel(cubicInch + 6000.0, 1e-9));
}

TEST_CASE("a drawing of an inch part writes its dimensions in inches on a sheet in inches") {
  Session session{"test"};
  const std::uint32_t part = inchPart(session, "plate");
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "block"}, {"params", {{"dx", "(2)[in]"}, {"dy", "(3)[in]"}, {"dz", "(0.25)[in]"}}}})).empty());
  const Json created = call(session, "drawing.create", {{"part", part}});
  REQUIRE(errorOf(created).empty());
  const auto doc = created["doc"].get<std::uint32_t>();
  CHECK(call(session, "doc.state", {{"doc", doc}})["units"] == "in");
  CHECK(call(session, "doc.state", {{"doc", doc}})["drawing"]["sheets"][0]["units"] == "in");
  REQUIRE(errorOf(call(session, "sheet.update", {{"doc", doc}, {"id", 1}, {"units", "mm"}})).empty());
  CHECK_FALSE(call(session, "doc.state", {{"doc", doc}})["drawing"]["sheets"][0].contains("units"));
  CHECK(errorOf(call(session, "sheet.update", {{"doc", doc}, {"id", 1}, {"units", "ft"}})) == "the units of a sheet are mm or in");
}

TEST_CASE("a sheet added to a drawing of an inch part is in inches unless told otherwise, and stays so when edited") {
  Session session{"test"};
  const std::uint32_t part = inchPart(session, "plate");
  const auto doc = call(session, "drawing.create", {{"part", part}})["doc"].get<std::uint32_t>();
  const Json added = call(session, "sheet.add", {{"doc", doc}, {"size", "A4"}});
  REQUIRE(errorOf(added).empty());
  const auto sheet = added["id"].get<std::uint32_t>();
  REQUIRE(errorOf(call(session, "sheet.update", {{"doc", doc}, {"id", sheet}, {"scale", 1.0}, {"projection", "first"}, {"dual", "none"}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["drawing"]["sheets"][1]["units"] == "in");
  REQUIRE(errorOf(call(session, "sheet.add", {{"doc", doc}, {"units", "mm"}})).empty());
  CHECK_FALSE(call(session, "doc.state", {{"doc", doc}})["drawing"]["sheets"][2].contains("units"));
}

TEST_CASE("rounding and plain numbers beside an area or an angle read in the unit around them") {
  const model::Expressions table({{"a", "(1.37)[in]", "length"}, {"b", "(1)[in]", "length"}});
  CHECK_THAT(table.evaluate("(round(a))[in]"), WithinRel(25.4, 1e-12));
  CHECK_THAT(table.evaluate("(ceiling(a))[in]"), WithinRel(50.8, 1e-12));
  CHECK_THAT(table.evaluate("(floor(a))[in]"), WithinRel(25.4, 1e-12));
  CHECK_THAT(table.evaluate("(sqrt(b * b + 1))[in]"), WithinRel(std::sqrt(2.0) * inch, 1e-12));
  CHECK_THAT(table.evaluate("(b * 2 * atan2(b * 2, 1) / 45)[in]"),
             WithinRel(2.0 * inch * std::atan2(2.0, 1.0) * 180.0 / std::numbers::pi / 45.0, 1e-12));
  // Without a unit around them, millimetres as before.
  CHECK(table.evaluate("round(a)") == 35.0);
  CHECK(table.evaluate("ceiling(a)") == 35.0);
  CHECK(table.evaluate("round(2.6)") == 3.0);
  CHECK_THAT(table.evaluate("atan2(b, 25.4)"), WithinRel(45.0, 1e-12));
}

TEST_CASE("an inch part reads a length of a millimetre part as a length") {
  Session session{"test"};
  const std::uint32_t source = newPart(session, "bracket");
  const std::uint32_t target = inchPart(session, "plate");
  const auto add = [&](std::uint32_t doc, const std::string& name, const std::string& formula) {
    REQUIRE(errorOf(call(session, "expression.add", {{"doc", doc}, {"name", name}, {"formula", formula}, {"unit", "length"}})).empty());
  };
  add(source, "width", "25");
  add(target, "w", R"(("bracket"::width)[in])");
  add(target, "wider", R"(("bracket"::width + 1)[in])");
  const auto valueOf = [&](const std::string& name) -> Json {
    const Json state = call(session, "doc.state", {{"doc", target}});
    for (const Json& entry : state["expressions"]) {
      if (entry["name"] == name) {
        return entry;
      }
    }
    return {};
  };
  CHECK_THAT(valueOf("w")["value"].get<double>(), WithinRel(25.0, 1e-12));
  CHECK(valueOf("w")["length"] == 1);
  CHECK_THAT(valueOf("wider")["value"].get<double>(), WithinRel(50.4, 1e-12));
  // A link broken writes the value read as millimetres: a plain number there would read as inches.
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", target}, {"name", "wider"}, {"formula", "((25)[mm] + 1)[in]"}})).empty());
  CHECK_THAT(valueOf("wider")["value"].get<double>(), WithinRel(50.4, 1e-12));
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", target}, {"name", "wider"}, {"formula", R"(("bracket"::width + 1)[in])"}})).empty());
  const Json references = call(session, "doc.state", {{"doc", target}})["interpart"];
  REQUIRE(references.size() == 1);
  CHECK(references[0]["length"] == 1);

  // The power of length is saved with the value read, and a broken one is refused.
  const std::string file = call(session, "doc.save", {{"doc", target}, {"file", true}})["content"].get<std::string>();
  Json saved = Json::parse(file);
  REQUIRE(saved.contains("interpart"));
  CHECK(saved["interpart"][0]["length"] == 1);
  REQUIRE(call(session, "doc.close", {{"doc", target}})["closed"] == true);
  const auto reopened = call(session, "doc.load", {{"content", file}, {"file", true}})["doc"].get<std::uint32_t>();
  bool found = false;
  const Json reopenedState = call(session, "doc.state", {{"doc", reopened}});
  for (const Json& entry : reopenedState["expressions"]) {
    if (entry["name"] == "wider") {
      found = true;
      CHECK_THAT(entry["value"].get<double>(), WithinRel(50.4, 1e-12));
    }
  }
  CHECK(found);
  saved["interpart"][0]["length"] = 0.5;
  CHECK(errorOf(call(session, "doc.load", {{"content", saved.dump()}, {"file", true}})) ==
        "a reference to an expression of another part cannot be read: its length is not a whole number");
}

TEST_CASE("a STEP import that fails leaves the units of an empty part as they were") {
  Session session{"test"};
  const std::uint32_t part = newPart(session, "empty");
  const auto steps = call(session, "doc.steps", {{"doc", part}})["steps"].get<std::size_t>();
  const std::string unreadable = "ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1 = CONVERSION_BASED_UNIT('INCH',#2);\nENDSEC;\nEND-ISO-10303-21;\n";
  CHECK_FALSE(errorOf(call(session, "doc.importStep", {{"doc", part}, {"content", unreadable}})).empty());
  const Json state = call(session, "doc.state", {{"doc", part}});
  CHECK(state["units"] == "mm");
  CHECK(state["features"].empty());
  CHECK(call(session, "doc.steps", {{"doc", part}})["steps"].get<std::size_t>() == steps);
}
