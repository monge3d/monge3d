// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <numbers>
#include <span>
#include <string>
#include <utility>
#include <vector>

#include "assembly_support.hpp"
#include "drawing_export.hpp"
#include "drawing_model.hpp"
#include "modeling_support.hpp"

using namespace assembled;

namespace {

constexpr double quarterFlat = (1.0 + 0.33 * 1.0) * std::numbers::pi / 2.0;

std::string exportedSheet(Session& session, std::uint32_t doc, std::uint32_t sheet, std::uint32_t format) {
  protocol::Writer body;
  body.u32(doc);
  body.u32(sheet);
  body.u32(format);
  std::uint16_t status = 0;
  const auto response = exchange(session, std::move(body), protocol::Opcode::ExportDrawing, status);
  REQUIRE(status == 0);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  const auto bytes = reader.array<char>();
  return {bytes.begin(), bytes.end()};
}

std::vector<Json> itemsOn(const Json& curves, const std::string& layer) {
  std::vector<Json> found;
  for (const Json& item : curves.at("items")) {
    if (item.value("layerName", "") == layer) {
      found.push_back(item);
    }
  }
  return found;
}

const Json* textOf(const Json& curves, const std::string& text) {
  for (const Json& item : curves.at("items")) {
    if (item.at("kind") == "text" && item.at("text") == text) {
      return &item;
    }
  }
  return nullptr;
}

// A plate 100 x 50, 1 thick, with a flange of 20 bent up along its far edge, its flat pattern, and a drawing of it.
struct Bracket {
  Session session{"test"};
  std::uint32_t part = 0;
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;
  Json flange;

  Bracket() {
    const Json sketch = support::rectangle(support::datum("XY"), 0.0, 0.0, 100.0, 50.0);
    // The same features in a document of the test, to name the edge the flange is made on.
    support::Document local;
    local.add("sketch", sketch);
    local.add("sheetTab", {{"sketch", 1}, {"thickness", 1.0}});
    flange = {{"edge", {{"type", "edge"}, {"name", support::edgeBetween(local, "tab:2:side:13", "tab:2:end")}}},
              {"length", 20.0},
              {"lengthReference", "web"},
              {"inset", "bendOutside"}};
    part = newPart(session, "bracket");
    const std::vector<std::pair<std::string, Json>> features = {
        {"sketch", sketch}, {"sheetTab", {{"sketch", 1}, {"thickness", 1.0}}}, {"sheetFlange", flange}, {"sheetFlatPattern", Json::object()}};
    for (const auto& [type, params] : features) {
      const Json added = call(session, "feature.add", {{"doc", part}, {"type", type}, {"params", params}});
      INFO(type << " " << added.dump().substr(0, 300));
      REQUIRE(errorOf(added).empty());
    }
    const Json created = call(session, "drawing.create", {{"part", part}, {"sheet", {{"scale", "1:1"}}}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    sheet = created["sheet"].get<std::uint32_t>();
  }

  Json run(const std::string& method, Json params) {
    params["doc"] = doc;
    return call(session, method, params);
  }
  Json ok(const std::string& method, Json params) {
    Json result = run(method, std::move(params));
    INFO(method << " " << result.dump().substr(0, 400));
    REQUIRE(errorOf(result).empty());
    return result;
  }
};

}  // namespace

TEST_CASE("a flat pattern view draws the curves of its flat pattern in the line types of their kinds, its bend labels on the centre lines") {
  Bracket b;
  const auto view = b.ok("drawingView.add", {{"sheet", b.sheet}, {"origin", {100.0, 100.0}}, {"flatPattern", "FLAT-PATTERN#1"}})["id"].get<std::uint32_t>();
  const Json state = call(b.session, "doc.state", {{"doc", b.doc}})["drawing"];
  CHECK(state["views"][0]["name"] == "FLAT-PATTERN#1@1");
  CHECK(state["views"][0]["flatPattern"] == "FLAT-PATTERN#1");

  const Json curves = b.ok("drawingView.curves", {{"id", view}});
  // Nothing of the formed body: the pattern alone, the frame of its upward face on the sheet at the view's origin.
  for (const auto& [category, list] : curves["curves"].items()) {
    CHECK(list.empty());
  }
  CHECK_THAT(curves["bounds"]["min"][0].get<double>(), WithinAbs(100.0, 1e-6));
  CHECK_THAT(curves["bounds"]["min"][1].get<double>(), WithinAbs(100.0, 1e-6));
  CHECK_THAT(curves["bounds"]["max"][0].get<double>(), WithinAbs(200.0, 1e-6));
  CHECK_THAT(curves["bounds"]["max"][1].get<double>(), WithinAbs(170.0 + quarterFlat, 1e-6));

  const auto exterior = itemsOn(curves, "EXTERIOR");
  CHECK(exterior.size() == 4);
  for (const Json& item : exterior) {
    CHECK(item["width"] == 0.5);
    CHECK_FALSE(item.contains("dash"));
    CHECK_FALSE(item.contains("color"));
  }
  const auto centre = itemsOn(curves, "BEND_UP_CENTERLINES");
  REQUIRE(centre.size() == 1);
  CHECK(centre[0]["dash"] == "chain");
  CHECK(centre[0]["color"] == "#ff0000");
  CHECK(centre[0]["width"] == 0.25);
  const double centreY = 150.0 + quarterFlat / 2.0;
  for (const Json& point : centre[0]["points"]) {
    CHECK_THAT(point[1].get<double>(), WithinAbs(centreY, 1e-6));
  }
  const auto tangents = itemsOn(curves, "BEND_TANGENT_LINES");
  REQUIRE(tangents.size() == 2);
  CHECK(tangents[0]["color"] == "#ff00ff");
  CHECK_FALSE(tangents[0].contains("dash"));
  CHECK(itemsOn(curves, "BEND_DOWN_CENTERLINES").empty());

  // The label stands on the middle of the centre line, a millimetre above it, along it.
  const Json* label = textOf(curves, "1 UP 90° R1");
  REQUIRE(label != nullptr);
  CHECK_THAT((*label)["at"][0].get<double>(), WithinAbs(150.0, 1e-6));
  CHECK_THAT((*label)["at"][1].get<double>(), WithinAbs(centreY + 1.0, 1e-6));
  CHECK_THAT((*label)["angle"].get<double>(), WithinAbs(0.0, 1e-9));
  CHECK((*label)["anchor"] == "middle");
  CHECK(curves["bends"].size() == 1);
}

TEST_CASE("a flat pattern view follows its part, lists its bends in a Bend Table, and is exported with its line types") {
  Bracket b;
  const auto view = b.ok("drawingView.add", {{"sheet", b.sheet}, {"origin", {100.0, 100.0}}, {"flatPattern", "FLAT-PATTERN#1"}})["id"].get<std::uint32_t>();
  CHECK(textOf(b.ok("drawingView.curves", {{"id", view}}), "BEND ID") == nullptr);

  Json longer = b.flange;
  longer["length"] = 30.0;
  REQUIRE(errorOf(call(b.session, "feature.update", {{"doc", b.part}, {"id", 3}, {"params", longer}})).empty());
  Json curves = b.ok("drawingView.curves", {{"id", view}});
  CHECK_THAT(curves["bounds"]["max"][1].get<double>(), WithinAbs(180.0 + quarterFlat, 1e-6));

  b.ok("drawingView.update", {{"id", view}, {"bendTable", true}});
  curves = b.ok("drawingView.curves", {{"id", view}});
  const Json* header = textOf(curves, "BEND ID");
  REQUIRE(header != nullptr);
  // Its upper left corner 10 right of the view, level with its top; a header row and a row of 7 for the bend.
  CHECK((*header)["at"][0].get<double>() > 210.0);
  CHECK_THAT((*header)["at"][1].get<double>(), WithinAbs(180.0 + quarterFlat - 7.0 + 1.75, 1e-6));
  CHECK(textOf(curves, "UP") != nullptr);
  CHECK(textOf(curves, "90°") != nullptr);
  CHECK(textOf(curves, "1") != nullptr);

  const std::string dxf = exportedSheet(b.session, b.doc, b.sheet, 2);
  for (const char* layer : {"EXTERIOR", "BEND_UP_CENTERLINES", "BEND_TANGENT_LINES"}) {
    CHECK(dxf.find(layer) != std::string::npos);
  }
  CHECK(dxf.find("1 UP 90") != std::string::npos);
  const std::string svg = exportedSheet(b.session, b.doc, b.sheet, 0);
  CHECK(svg.find("#ff0000") != std::string::npos);
  CHECK(svg.find("BEND DIRECTION") != std::string::npos);

  b.ok("drawingView.update", {{"id", view}, {"bendTable", false}});
  CHECK(textOf(b.ok("drawingView.curves", {{"id", view}}), "BEND ID") == nullptr);
}

TEST_CASE("a flat pattern view is refused for a pattern the part does not have, and has no projected view") {
  Bracket b;
  CHECK(errorOf(b.run("drawingView.add", {{"sheet", b.sheet}, {"origin", {100.0, 100.0}}, {"flatPattern", "FLAT-PATTERN#2"}})).find("no flat pattern") != std::string::npos);
  CHECK(errorOf(b.run("drawingView.add", {{"sheet", b.sheet}, {"origin", {100.0, 100.0}}, {"flatPattern", "TOP"}})).find("FLAT-PATTERN#n") != std::string::npos);
  const auto front = b.ok("drawingView.add", {{"sheet", b.sheet}, {"origin", {100.0, 100.0}}, {"orientation", "front"}})["id"].get<std::uint32_t>();
  CHECK(errorOf(b.run("drawingView.update", {{"id", front}, {"bendTable", true}})).find("flat pattern view") != std::string::npos);
  CHECK(errorOf(b.run("drawingView.update", {{"id", front}, {"flatPattern", "FLAT-PATTERN#1"}})).find("only when made") != std::string::npos);
  const auto flat = b.ok("drawingView.add", {{"sheet", b.sheet}, {"origin", {250.0, 100.0}}, {"flatPattern", "FLAT-PATTERN#1"}})["id"].get<std::uint32_t>();
  CHECK(errorOf(b.run("drawingView.add", {{"type", "projected"}, {"parent", flat}, {"side", "right"}, {"distance", 100.0}})).find("no projected") != std::string::npos);

  // The pattern suppressed, the view cannot be laid out and says why.
  REQUIRE(errorOf(call(b.session, "feature.suppress", {{"doc", b.part}, {"id", 4}, {"suppressed", true}})).empty());
  CHECK(errorOf(b.run("drawingView.curves", {{"id", flat}})).find("FLAT-PATTERN#1 of the view is suppressed or failed") != std::string::npos);
}

TEST_CASE("a flat pattern view has no section or detail view and takes no break") {
  Bracket b;
  const auto flat = b.ok("drawingView.add", {{"sheet", b.sheet}, {"origin", {100.0, 100.0}}, {"flatPattern", "FLAT-PATTERN#1"}})["id"].get<std::uint32_t>();
  CHECK(errorOf(b.run("drawingView.add", {{"type", "section"}, {"parent", flat}, {"side", "right"}, {"distance", 120.0}, {"line", {{"points", {{150.0, 125.0}}}}}}))
            .find("no projected, section or detail view") != std::string::npos);
  CHECK(errorOf(b.run("drawingView.add", {{"type", "detail"}, {"parent", flat}, {"center", {150.0, 125.0}}, {"radius", 10.0}, {"origin", {300.0, 60.0}}}))
            .find("no projected, section or detail view") != std::string::npos);
  CHECK(errorOf(b.run("drawingView.update", {{"id", flat}, {"breaks", Json::array({Json{{"direction", "horizontal"}, {"from", 20.0}, {"to", 60.0}}})}}))
            .find("takes no break") != std::string::npos);
  CHECK(call(b.session, "doc.state", {{"doc", b.doc}})["drawing"]["views"].size() == 1);
}

TEST_CASE("a flat pattern view follows its feature by id when the numbers of the patterns shift") {
  Bracket b;
  // A second flange of 10 on the opposite edge, then a second flat pattern: FLAT-PATTERN#2, with two bends.
  support::Document local;
  local.add("sketch", support::rectangle(support::datum("XY"), 0.0, 0.0, 100.0, 50.0));
  local.add("sheetTab", {{"sketch", 1}, {"thickness", 1.0}});
  Json second = b.flange;
  second["edge"] = {{"type", "edge"}, {"name", support::edgeBetween(local, "tab:2:side:11", "tab:2:end")}};
  second["length"] = 10.0;
  // Fixed, the first pattern stays before the second flange and keeps one bend.
  REQUIRE(errorOf(call(b.session, "feature.update", {{"doc", b.part}, {"id", 4}, {"params", {{"fixed", true}}}})).empty());
  for (const auto& [type, params] : std::vector<std::pair<std::string, Json>>{{"sheetFlange", second}, {"sheetFlatPattern", Json::object()}}) {
    const Json added = call(b.session, "feature.add", {{"doc", b.part}, {"type", type}, {"params", params}});
    INFO(type << " " << added.dump().substr(0, 300));
    REQUIRE(errorOf(added).empty());
  }
  const auto first = b.ok("drawingView.add", {{"sheet", b.sheet}, {"origin", {50.0, 50.0}}, {"flatPattern", "FLAT-PATTERN#1"}})["id"].get<std::uint32_t>();
  const auto other = b.ok("drawingView.add", {{"sheet", b.sheet}, {"origin", {250.0, 50.0}}, {"flatPattern", "FLAT-PATTERN#2"}})["id"].get<std::uint32_t>();
  const Json views = call(b.session, "doc.state", {{"doc", b.doc}})["drawing"]["views"];
  CHECK(views[0]["flatPatternFeature"] == 4);
  CHECK(views[1]["flatPatternFeature"] == 6);
  CHECK(b.ok("drawingView.curves", {{"id", first}})["bends"].size() == 1);
  const Json before = b.ok("drawingView.curves", {{"id", other}});
  REQUIRE(before["bends"].size() == 2);

  // The first suppressed, the second is FLAT-PATTERN#1 now: its view still draws it, that of the first says why it cannot.
  REQUIRE(errorOf(call(b.session, "feature.suppress", {{"doc", b.part}, {"id", 4}, {"suppressed", true}})).empty());
  const Json after = b.ok("drawingView.curves", {{"id", other}});
  CHECK(after["bends"].size() == 2);
  for (const char* corner : {"min", "max"}) {
    for (const std::size_t k : {0U, 1U}) {
      CHECK_THAT(after["bounds"][corner][k].get<double>(), WithinAbs(before["bounds"][corner][k].get<double>(), 1e-6));
    }
  }
  CHECK(errorOf(b.run("drawingView.curves", {{"id", first}})).find("FLAT-PATTERN#1 of the view is suppressed or failed") != std::string::npos);
  REQUIRE(errorOf(call(b.session, "feature.suppress", {{"doc", b.part}, {"id", 4}, {"suppressed", false}})).empty());
  CHECK(b.ok("drawingView.curves", {{"id", first}})["bends"].size() == 1);

  // Another pattern is checked like a new view, and a default name follows it.
  CHECK(errorOf(b.run("drawingView.update", {{"id", first}, {"flatPattern", "FLAT-PATTERN#9"}})).find("no flat pattern FLAT-PATTERN#9") != std::string::npos);
  b.ok("drawingView.update", {{"id", first}, {"flatPattern", "FLAT-PATTERN#2"}});
  Json drawing = call(b.session, "doc.state", {{"doc", b.doc}})["drawing"];
  CHECK(drawing["views"][0]["name"] == "FLAT-PATTERN#2@1");
  CHECK(drawing["views"][0]["flatPatternFeature"] == 6);
  CHECK(b.ok("drawingView.curves", {{"id", first}})["bends"].size() == 2);
  CHECK(errorOf(b.run("drawingView.add", {{"sheet", b.sheet}, {"origin", {50.0, 250.0}}, {"flatPattern", "FLAT-PATTERN#1"}, {"flatPatternFeature", 6}}))
            .find("flatPatternFeature") != std::string::npos);

  // The id is read back from a file; a view written without it is read too, and one with a bad id is not.
  for (Json& sheet : drawing["sheets"]) {
    sheet.erase("width");
    sheet.erase("height");
  }
  for (Json& view : drawing["views"]) {
    view.erase("frame");
  }
  CHECK_NOTHROW(model::drawing::check(drawing));
  Json older = drawing;
  older["views"][0].erase("flatPatternFeature");
  CHECK_NOTHROW(model::drawing::check(older));
  Json bad = drawing;
  bad["views"][0]["flatPatternFeature"] = "six";
  CHECK_THROWS(model::drawing::check(bad));
}

TEST_CASE("the bend labels of a flat pattern stand on centre lines of any slope, and each kind of curve on its layer") {
  // A pattern in its own frame: a bend down along y, one inclined at 135 degrees, an interior cutout.
  const Json pattern = {
      {"curves", Json::array({Json{{"kind", "exterior"}, {"type", "line"}, {"points", {{0.0, 0.0}, {100.0, 0.0}}}},
                              Json{{"kind", "bendDownCentre"}, {"bend", 1}, {"type", "line"}, {"points", {{30.0, 0.0}, {30.0, 50.0}}}},
                              Json{{"kind", "bendUpCentre"}, {"bend", 2}, {"type", "line"}, {"points", {{80.0, 0.0}, {60.0, 20.0}}}},
                              Json{{"kind", "interiorCutout"}, {"type", "arc"}, {"center", {50.0, 25.0}}, {"radius", 5.0}, {"startAngle", 0.0}, {"endAngle", 360.0}}})},
      {"bends", Json::array({Json{{"sequence", 1}, {"direction", "down"}, {"label", "1 DOWN 90° R1"}, {"at", {30.0, 25.0}}, {"along", 90.0}},
                             Json{{"sequence", 2}, {"direction", "up"}, {"label", "2 UP 45° R1"}, {"at", {70.0, 10.0}}, {"along", 135.0}}})}};
  using model::drawing::display::Item;
  const std::vector<Item> items = model::drawing::flatPatternItems(pattern, model::drawing::flatPatternKinds(), {10.0, 20.0}, 2.0, 0.5, 0.25, true);
  const auto onLayer = [&](const std::string& layer) {
    std::vector<const Item*> found;
    for (const Item& item : items) {
      if (item.layerName == layer) {
        found.push_back(&item);
      }
    }
    return found;
  };
  const auto down = onLayer("BEND_DOWN_CENTERLINES");
  REQUIRE(down.size() == 1);
  CHECK(down[0]->color == "#0000ff");
  CHECK(down[0]->style == Item::LineStyle::Chain);
  CHECK(down[0]->width == 0.25);
  CHECK_THAT(down[0]->points[0][0], WithinAbs(70.0, 1e-9));
  const auto cutouts = onLayer("INTERIOR_CUTOUTS");
  REQUIRE(cutouts.size() == 1);
  CHECK(cutouts[0]->color == "#00ffff");
  CHECK(cutouts[0]->width == 0.5);
  CHECK(cutouts[0]->kind == Item::Kind::Arc);
  CHECK_THAT(cutouts[0]->radius, WithinAbs(10.0, 1e-9));
  CHECK(onLayer("BEND_UP_CENTERLINES").size() == 1);

  const auto labelOf = [&](const std::string& text) -> const Item* {
    for (const Item& item : items) {
      if (item.kind == Item::Kind::Text && item.text == text) {
        return &item;
      }
    }
    return nullptr;
  };
  // Along y: it reads from the right, at 90, its foot a millimetre to the left of the line.
  const Item* vertical = labelOf("1 DOWN 90° R1");
  REQUIRE(vertical != nullptr);
  CHECK_THAT(vertical->angle, WithinAbs(90.0, 1e-9));
  CHECK_THAT(vertical->center[0], WithinAbs(10.0 + 2.0 * 30.0 - 1.0, 1e-9));
  CHECK_THAT(vertical->center[1], WithinAbs(20.0 + 2.0 * 25.0, 1e-9));
  // At 135: brought to -45, its foot a millimetre above the line, square to it.
  const Item* inclined = labelOf("2 UP 45° R1");
  REQUIRE(inclined != nullptr);
  CHECK_THAT(inclined->angle, WithinAbs(-45.0, 1e-9));
  const double half = std::sqrt(0.5);
  CHECK_THAT(inclined->center[0], WithinAbs(10.0 + 2.0 * 70.0 + half, 1e-9));
  CHECK_THAT(inclined->center[1], WithinAbs(20.0 + 2.0 * 10.0 + half, 1e-9));
  CHECK(inclined->anchor == Item::Anchor::Centre);
  CHECK_THAT(inclined->height, WithinAbs(2.5, 1e-12));
}
