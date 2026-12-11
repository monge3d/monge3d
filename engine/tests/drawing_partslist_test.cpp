// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <map>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include <catch2/catch_approx.hpp>
#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_string.hpp>

#include "assembly_support.hpp"
#include "drawing_lists.hpp"
#include "drawing_table.hpp"

using namespace assembled;

namespace {

// A base plate and a subassembly holding a pin twice and a cap, each part with its material.
struct Bom {
  Session session{"test"};
  std::uint32_t base = 0;
  std::uint32_t pin = 0;
  std::uint32_t cap = 0;
  std::uint32_t sub = 0;
  std::uint32_t top = 0;
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;
  std::uint32_t view = 0;

  Bom() {
    base = blockPart(session, "base", 100.0, 60.0, 10.0);
    pin = cylinderPart(session, "pin", 10.0, 30.0);
    cap = blockPart(session, "cap", 20.0, 20.0, 5.0);
    for (const auto& [part, material] : std::vector<std::pair<std::uint32_t, std::string>>{{base, "S235"}, {pin, "C45"}, {cap, "PA6"}}) {
      REQUIRE(errorOf(call(session, "body.setAttributes", {{"doc", part}, {"body", 1}, {"attributes", {{"material", material}}}})).empty());
    }
    sub = newPart(session, "sub");
    addComponent(session, sub, pin, at(20.0, 30.0, 10.0));
    addComponent(session, sub, pin, at(80.0, 30.0, 10.0));
    addComponent(session, sub, cap, at(40.0, 20.0, 10.0));
    top = newPart(session, "top");
    addComponent(session, top, base);
    addComponent(session, top, sub);
    const Json created = call(session, "drawing.create", {{"part", top}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    sheet = created["sheet"].get<std::uint32_t>();
    view = ok("drawingView.add", {{"sheet", sheet}, {"orientation", "top"}, {"origin", {120.0, 180.0}}})["id"].get<std::uint32_t>();
  }

  Json run(const std::string& method, Json params) {
    params["doc"] = doc;
    return call(session, method, std::move(params));
  }
  Json ok(const std::string& method, Json params) {
    const Json result = run(method, std::move(params));
    INFO(method << " " << result.dump());
    REQUIRE(errorOf(result).empty());
    return result;
  }
  Json drawing() { return call(session, "doc.state", {{"doc", doc}})["drawing"]; }
  Json annotations() { return ok("drawingAnnotation.list", Json::object())["annotations"]; }
  Json laid(std::uint32_t id) {
    for (const Json& one : annotations()) {
      if (one["id"] == id) {
        return one;
      }
    }
    FAIL("no annotation " << id);
    return {};
  }
  // A visible curve of the view drawn by the occurrence `path`.
  Json curveOf(const Json& path) {
    const Json seen = ok("drawingView.curves", {{"id", view}});
    for (const Json& curve : seen["curves"]["visibleSharp"]) {
      if (curve["source"].contains("occurrence") && curve["source"]["occurrence"] == path) {
        return curve;
      }
    }
    FAIL("no curve of " << path.dump());
    return {};
  }
  std::uint32_t balloon(const Json& path, const std::array<double, 2>& origin) {
    const Json curve = curveOf(path);
    return ok("drawingAnnotation.add", {{"kind", "balloon"}, {"view", view}, {"origin", origin}, {"leaders", {{{"reference", {{"source", curve["source"]}}}, {"at", curve["start"]}}}}})["id"]
        .get<std::uint32_t>();
  }
};

std::string exported(Bom& b, std::uint32_t format) {
  protocol::Writer request;
  request.u32(b.doc);
  request.u32(b.sheet);
  request.u32(format);
  std::uint16_t status = 0;
  const auto response = exchange(b.session, std::move(request), protocol::Opcode::ExportDrawing, status);
  REQUIRE(status == 0);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  const auto bytes = reader.array<char>();
  return {bytes.begin(), bytes.end()};
}

std::vector<std::string> column(const Json& laid, const char* key) {
  std::vector<std::string> out;
  for (const Json& row : laid["parts"]) {
    out.push_back(row[key].is_string() ? row[key].get<std::string>() : row[key].dump());
  }
  return out;
}

}  // namespace

TEST_CASE("a parts list counts the parts of an assembly through its subassemblies, in navigator order", "[partslist]") {
  Bom b;
  const std::uint32_t list = b.ok("drawingAnnotation.add", {{"kind", "partsList"}, {"sheet", b.sheet}})["id"].get<std::uint32_t>();
  Json laid = b.laid(list);
  INFO(laid.dump());
  REQUIRE(laid["state"] == "upToDate");
  REQUIRE(laid["columns"] == Json::array({"ITEM", "QTY", "PART NAME", "MATERIAL", "DESCRIPTION"}));
  REQUIRE(column(laid, "name") == std::vector<std::string>{"base", "sub", "pin", "cap"});
  REQUIRE(column(laid, "item") == std::vector<std::string>{"1", "2", "3", "4"});
  REQUIRE(column(laid, "quantity") == std::vector<std::string>{"1", "1", "2", "1"});
  REQUIRE(column(laid, "material") == std::vector<std::string>{"S235", "", "C45", "PA6"});
  // On the title block (60 high over the 10 of the frame), against the right of the frame, 180 wide, rows 7 high.
  REQUIRE(laid["box"][1].get<double>() == 70.0);
  REQUIRE(laid["box"][2].get<double>() == 410.0);
  REQUIRE(laid["box"][2].get<double>() - laid["box"][0].get<double>() == 180.0);
  REQUIRE(laid["box"][3].get<double>() == 70.0 + 5 * 7.0);

  b.ok("drawingAnnotation.update", {{"id", list}, {"scope", "topLevelOnly"}});
  laid = b.laid(list);
  REQUIRE(column(laid, "name") == std::vector<std::string>{"base", "sub"});
  REQUIRE(column(laid, "quantity") == std::vector<std::string>{"1", "1"});
  b.ok("drawingAnnotation.update", {{"id", list}, {"scope", "leavesOnly"}});
  laid = b.laid(list);
  REQUIRE(column(laid, "name") == std::vector<std::string>{"base", "pin", "cap"});
  REQUIRE(column(laid, "quantity") == std::vector<std::string>{"1", "2", "1"});
  b.ok("drawingAnnotation.update", {{"id", list}, {"scope", "allLevels"}});
  REQUIRE(!b.drawing()["annotations"][0].contains("scope"));

  // A description typed for a part; moved, then back on the title block.
  const std::string pinPart = b.laid(list)["parts"][2]["part"].get<std::string>();
  b.ok("drawingAnnotation.update", {{"id", list}, {"descriptions", {{pinPart, "ISO 2338"}}}, {"origin", {300.0, 200.0}}});
  laid = b.laid(list);
  REQUIRE(laid["parts"][2]["description"] == "ISO 2338");
  REQUIRE(laid["box"][2].get<double>() == 300.0);
  b.ok("drawingAnnotation.update", {{"id", list}, {"origin", nullptr}});
  REQUIRE(b.laid(list)["box"][2].get<double>() == 410.0);

  // Associative: a pin more in the subassembly, the base taken out of the assembly.
  addComponent(b.session, b.sub, b.pin, at(50.0, 50.0, 10.0));
  laid = b.laid(list);
  REQUIRE(column(laid, "quantity") == std::vector<std::string>{"1", "1", "3", "1"});
  REQUIRE(errorOf(call(b.session, "component.remove", {{"doc", b.top}, {"component", 1}})).empty());
  laid = b.laid(list);
  REQUIRE(column(laid, "name") == std::vector<std::string>{"sub", "pin", "cap"});
  REQUIRE(column(laid, "item") == std::vector<std::string>{"1", "2", "3"});
}

TEST_CASE("a parts list is refused for a part, twice, or with fields it has not; the structure is pure", "[partslist]") {
  Bom b;
  const Json part = call(b.session, "drawing.create", {{"part", b.base}});
  const Json refused = call(b.session, "drawingAnnotation.add", {{"doc", part["doc"]}, {"kind", "partsList"}, {"sheet", part["sheet"]}});
  REQUIRE(errorOf(refused) == "a parts list is made of an assembly: the master part of the drawing holds no component");
  REQUIRE(!call(b.session, "doc.state", {{"doc", part["doc"]}})["drawing"].contains("annotations"));

  const Json before = b.drawing();
  REQUIRE(errorOf(b.run("drawingAnnotation.add", {{"kind", "partsList"}, {"sheet", 9}})) == "the drawing has no sheet 9");
  REQUIRE(errorOf(b.run("drawingAnnotation.add", {{"kind", "partsList"}, {"sheet", b.sheet}, {"scope", "some"}})) ==
          "the scope of a parts list is allLevels, topLevelOnly or leavesOnly");
  REQUIRE(errorOf(b.run("drawingAnnotation.add", {{"kind", "partsList"}, {"sheet", b.sheet}, {"view", b.view}})) == "a partsList has no view");
  REQUIRE(b.drawing() == before);
  b.ok("drawingAnnotation.add", {{"kind", "partsList"}, {"sheet", b.sheet}});
  REQUIRE(errorOf(b.run("drawingAnnotation.add", {{"kind", "partsList"}, {"sheet", b.sheet}})) == "the drawing has a parts list already");

  const Json structure = {{"occurrences",
                           {{{"path", {1, 1}}, {"part", "a"}, {"name", "A"}, {"assembly", false}, {"material", ""}},
                            {{"path", {1, 2}}, {"part", "s"}, {"name", "S"}, {"assembly", true}, {"material", ""}},
                            {{"path", {1, 2, 1}}, {"part", "a"}, {"name", "A"}, {"assembly", false}, {"material", ""}}}}};
  const Json rows = model::drawing::partRows(structure, "allLevels");
  REQUIRE(rows.size() == 2);
  REQUIRE(rows[0]["quantity"] == 2);
  REQUIRE(model::drawing::rowOf(rows, Json::array({1, 2, 1}))->at("item") == 1);
  const Json top = model::drawing::partRows(structure, "topLevelOnly");
  REQUIRE(model::drawing::rowOf(top, Json::array({1, 2, 1}))->at("part") == "s");
  REQUIRE(model::drawing::rowOf(top, Json::array({1, 3})) == nullptr);
}

TEST_CASE("balloons show the item of their component and follow the numbering; Auto Balloon adds the others once", "[partslist]") {
  Bom b;
  const Json noList = b.run("drawingAnnotation.add", {{"kind", "balloon"},
                                                       {"view", b.view},
                                                       {"origin", {50.0, 250.0}},
                                                       {"leaders", {{{"reference", {{"source", b.curveOf({1, 2, 1})["source"]}}}, {"at", {0.0, 0.0}}}}}});
  REQUIRE(errorOf(noList) == "a balloon numbers an item of the parts list: add a parts list first");
  const std::uint32_t list = b.ok("drawingAnnotation.add", {{"kind", "partsList"}, {"sheet", b.sheet}})["id"].get<std::uint32_t>();
  const std::uint32_t onPin = b.balloon({1, 2, 1}, {60.0, 260.0});
  const std::uint32_t onBase = b.balloon({1, 1}, {30.0, 150.0});
  Json pin = b.laid(onPin);
  INFO(pin.dump());
  REQUIRE(pin["text"] == "3");
  REQUIRE(pin["state"] == "upToDate");
  REQUIRE(b.laid(onBase)["text"] == "1");
  // Its circle, 10 wide, round the origin, and a leader ending in an arrow.
  bool circle = false;
  bool arrow = false;
  for (const Json& item : pin["items"]) {
    circle = circle || (item["kind"] == "arc" && item["radius"] == 5.0);
    arrow = arrow || item["kind"] == "arrow";
  }
  REQUIRE(circle);
  REQUIRE(arrow);
  REQUIRE(errorOf(b.run("drawingAnnotation.add", {{"kind", "balloon"}, {"view", b.view}, {"origin", {50.0, 250.0}}})) == "a balloon has one leader, to an edge of a component");
  REQUIRE(errorOf(b.run("drawingAnnotation.add", {{"kind", "balloon"}, {"view", b.view}, {"origin", {50.0, 250.0}}, {"item", "7"}})) == "a balloon has no item");

  b.ok("drawingAnnotation.update", {{"id", list}, {"scope", "leavesOnly"}});
  REQUIRE(b.laid(onPin)["text"] == "2");
  b.ok("drawingAnnotation.update", {{"id", list}, {"scope", "topLevelOnly"}});
  REQUIRE(b.laid(onPin)["text"] == "2");
  b.ok("drawingAnnotation.update", {{"id", list}, {"scope", nullptr}});

  // Auto Balloon: the cap alone is left, the subassembly having no edge of its own.
  const Json added = b.ok("drawingAnnotation.autoBalloon", {{"view", b.view}});
  REQUIRE(added["ids"].size() == 1);
  REQUIRE(b.laid(added["ids"][0].get<std::uint32_t>())["text"] == "4");
  const Json before = b.drawing();
  REQUIRE(errorOf(b.run("drawingAnnotation.autoBalloon", {{"view", b.view}})) == "every item of the parts list the view shows has a balloon already");
  REQUIRE(b.drawing() == before);

  // The base gone, the items move down: the pin's balloon follows, the base's is retained with what it showed.
  REQUIRE(errorOf(call(b.session, "component.remove", {{"doc", b.top}, {"component", 1}})).empty());
  REQUIRE(b.laid(onPin)["text"] == "2");
  const Json lost = b.laid(onBase);
  REQUIRE(lost["state"] == "retained");
  REQUIRE(lost["text"] == "1");
  // Moved, a retained balloon keeps what it showed.
  b.ok("drawingAnnotation.update", {{"id", onBase}, {"origin", {35.0, 150.0}}});
  REQUIRE(b.laid(onBase)["text"] == "1");
}

TEST_CASE("Auto Balloon balloons every component a view shows, round the view without overlaps", "[partslist]") {
  Bom b;
  b.ok("drawingAnnotation.add", {{"kind", "partsList"}, {"sheet", b.sheet}, {"scope", "leavesOnly"}});
  const Json added = b.ok("drawingAnnotation.autoBalloon", {{"view", b.view}});
  REQUIRE(added["ids"].size() == 3);
  std::vector<std::string> texts;
  std::vector<std::array<double, 2>> origins;
  const Json seen = b.ok("drawingView.curves", {{"id", b.view}});
  for (const Json& id : added["ids"]) {
    const Json one = b.laid(id.get<std::uint32_t>());
    texts.push_back(one["text"].get<std::string>());
    origins.push_back(one["origin"].get<std::array<double, 2>>());
    // Outside the view.
    const auto o = origins.back();
    const bool outside = o[0] < seen["bounds"]["min"][0].get<double>() || o[0] > seen["bounds"]["max"][0].get<double>() ||
                         o[1] < seen["bounds"]["min"][1].get<double>() || o[1] > seen["bounds"]["max"][1].get<double>();
    REQUIRE(outside);
  }
  std::sort(texts.begin(), texts.end());
  REQUIRE(texts == std::vector<std::string>{"1", "2", "3"});
  for (std::size_t i = 0; i < origins.size(); ++i) {
    for (std::size_t j = i + 1; j < origins.size(); ++j) {
      REQUIRE(std::hypot(origins[i][0] - origins[j][0], origins[i][1] - origins[j][1]) >= 10.0);
    }
  }
  // One step of undo for all of them.
  REQUIRE(errorOf(b.run("doc.undo", Json::object())).empty());
  REQUIRE(b.drawing()["annotations"].size() == 1);
}

TEST_CASE("a revision table numbers its revisions, feeds the title block, is undone, saved and exported", "[partslist]") {
  Bom b;
  const Json empty = b.drawing();
  const std::uint32_t list = b.ok("drawingAnnotation.add", {{"kind", "partsList"}, {"sheet", b.sheet}})["id"].get<std::uint32_t>();
  b.ok("drawing.updateTitleBlock", {{"fields", {{"revision", "X"}}}});
  const std::uint32_t table = b.ok("drawingAnnotation.add", {{"kind", "revisionTable"}, {"sheet", b.sheet}})["id"].get<std::uint32_t>();
  const auto revisionField = [&]() {
    const Json block = b.ok("drawing.titleBlock", Json::object());
    for (const Json& field : block["fields"]) {
      if (field["key"] == "revision") {
        return field;
      }
    }
    FAIL("no revision field");
    return Json();
  };
  REQUIRE(revisionField()["value"] == "");
  REQUIRE(revisionField()["editable"] == false);
  b.ok("drawingAnnotation.update", {{"id", table}, {"addRevision", {{"description", "First issue"}}}});
  b.ok("drawingAnnotation.update", {{"id", table}, {"addRevision", {{"description", "Pin length"}, {"approved", "CB"}}}});
  Json laid = b.laid(table);
  INFO(laid.dump());
  REQUIRE(laid["columns"] == Json::array({"REV", "DESCRIPTION", "DATE", "APPROVED"}));
  REQUIRE(laid["revisions"].size() == 2);
  REQUIRE(laid["revisions"][0]["rev"] == "A");
  REQUIRE(laid["revisions"][1]["rev"] == "B");
  REQUIRE(laid["revisions"][1]["date"] == model::drawing::today());
  REQUIRE(revisionField()["value"] == "B");
  REQUIRE(revisionField()["origin"] == "system");
  // Stacked on the parts list, which stands on the title block.
  REQUIRE(laid["box"][1] == b.laid(list)["box"][3]);
  REQUIRE(laid["box"][2].get<double>() == 410.0);
  REQUIRE(errorOf(b.run("drawing.updateTitleBlock", {{"fields", {{"revision", "C"}}}})) ==
          "the Revision of the title block follows the revision table: add a revision there");
  // Edited as a whole, a row of its letter; refused without one.
  Json rows = laid["revisions"];
  rows[1]["rev"] = "B1";
  rows[1]["description"] = "Pin length 32";
  b.ok("drawingAnnotation.update", {{"id", table}, {"revisions", rows}});
  REQUIRE(revisionField()["value"] == "B1");
  const Json before = b.drawing();
  rows[0]["rev"] = "";
  REQUIRE(errorOf(b.run("drawingAnnotation.update", {{"id", table}, {"revisions", rows}})) == "a revision has its letter");
  REQUIRE(errorOf(b.run("drawingAnnotation.update", {{"id", table}, {"addRevision", {{"rev", "Z"}}}})) == "addRevision has no rev: the letter and date are given by the engine");
  REQUIRE(errorOf(b.run("drawingAnnotation.add", {{"kind", "revisionTable"}, {"sheet", b.sheet}})) == "the drawing has a revision table already");
  REQUIRE(b.drawing() == before);

  REQUIRE(model::drawing::nextRevision("") == "A");
  REQUIRE(model::drawing::nextRevision("H") == "J");
  REQUIRE(model::drawing::nextRevision("N") == "P");
  REQUIRE(model::drawing::nextRevision("Z") == "AA");
  REQUIRE(model::drawing::nextRevision("AZ") == "BA");
  REQUIRE(model::drawing::nextRevision("3") == "4");

  b.balloon({1, 2, 1}, {60.0, 260.0});
  const std::string svg = exported(b, 0);
  const std::string pdf = exported(b, 1);
  const std::string dxf = exported(b, 2);
  for (const char* text : {"PART NAME", "S235", "APPROVED", "Pin length 32"}) {
    INFO(text);
    REQUIRE(svg.find(std::string(">") + text + "<") != std::string::npos);
    REQUIRE(pdf.find(std::string("(") + text + ") Tj") != std::string::npos);
    REQUIRE(dxf.find(std::string("\n") + text + "\n") != std::string::npos);
  }

  // In French, the labels of the drawing language.
  b.ok("drawing.updateTitleBlock", {{"fields", {{"language", "fr"}}}});
  REQUIRE(b.laid(list)["columns"][2] == "DÉSIGNATION");
  REQUIRE(b.laid(table)["columns"][0] == "IND.");

  const Json saved = call(b.session, "doc.save", {{"doc", b.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "doc.state", {{"doc", opened["doc"]}})["drawing"] == b.drawing());
  REQUIRE(call(other, "drawingAnnotation.list", {{"doc", opened["doc"]}})["annotations"] == b.annotations());
  Json broken = Json::parse(saved["content"].get<std::string>());
  for (Json& part : broken["parts"]) {
    if (part["content"].contains("drawing")) {
      part["content"]["drawing"]["annotations"][1]["revisions"][0]["rev"] = 3;
    }
  }
  REQUIRE(call(other, "doc.load", {{"content", broken.dump()}})["error"] == "the drawing of this file cannot be read");

  // Each add and update one step: the list, the typed revision, the table, two revisions, the edit, the balloon, the language.
  for (int step = 0; step < 8; ++step) {
    REQUIRE(errorOf(b.run("doc.undo", Json::object())).empty());
  }
  REQUIRE(b.drawing() == empty);
  for (int step = 0; step < 8; ++step) {
    REQUIRE(errorOf(b.run("doc.redo", Json::object())).empty());
  }
  REQUIRE(b.drawing()["annotations"].size() == 3);
  // Removed, the title block shows the revision typed before.
  b.ok("drawingAnnotation.remove", {{"id", table}});
  REQUIRE(revisionField()["value"] == "X");
  REQUIRE(revisionField()["editable"] == true);
}

TEST_CASE("the tables placed by default stack on the title block: parts list, revision table, hole table", "[partslist]") {
  Bom b;
  REQUIRE(errorOf(call(b.session, "feature.add",
                       {{"doc", b.base}, {"type", "cylinder"}, {"params", {{"point", {20.0, 20.0, 0.0}}, {"diameter", 8.0}, {"height", 10.0}, {"boolean", "subtract"}}}}))
              .empty());
  const std::uint32_t list = b.ok("drawingAnnotation.add", {{"kind", "partsList"}, {"sheet", b.sheet}})["id"].get<std::uint32_t>();
  const std::uint32_t table =
      b.ok("drawingAnnotation.add", {{"kind", "revisionTable"}, {"sheet", b.sheet}, {"addRevision", {{"description", "First issue"}}}})["id"].get<std::uint32_t>();
  Json circle;
  const Json seen = b.ok("drawingView.curves", {{"id", b.view}});
  for (const Json& curve : seen["curves"]["visibleSharp"]) {
    if (curve["type"] == "circle" && curve["source"].contains("occurrence") && curve["source"]["occurrence"] == Json::array({1, 1})) {
      circle = curve["source"];
    }
  }
  REQUIRE(!circle.is_null());
  const std::uint32_t holes =
      b.ok("drawingAnnotation.add", {{"kind", "holeTable"}, {"view", b.view}, {"references", {{{"source", circle}}}}})["id"].get<std::uint32_t>();
  REQUIRE(!b.drawing()["annotations"][2].contains("origin"));
  // Rows 7 high, a header each: 4 parts, 1 revision, then the hole table.
  REQUIRE(b.laid(list)["box"][1].get<double>() == 70.0);
  REQUIRE(b.laid(table)["box"][1].get<double>() == 70.0 + 5 * 7.0);
  REQUIRE(b.laid(holes)["box"][1].get<double>() == 105.0 + 2 * 7.0);
  REQUIRE(b.laid(holes)["box"][2].get<double>() == 410.0);
  REQUIRE(b.laid(holes)["placed"] == false);
  const std::string svg = exported(b, 0);
  REQUIRE(svg.find(">HOLE<") != std::string::npos);
  // A parts list dragged away leaves the others on the title block.
  b.ok("drawingAnnotation.update", {{"id", list}, {"origin", {300.0, 250.0}}});
  REQUIRE(b.laid(table)["box"][1].get<double>() == 70.0);
  REQUIRE(b.laid(holes)["box"][1].get<double>() == 70.0 + 2 * 7.0);
}

TEST_CASE("a parts list keeps descriptions out of scope, counts unloaded parts, and empties with its master", "[partslist]") {
  Bom b;
  const std::uint32_t list = b.ok("drawingAnnotation.add", {{"kind", "partsList"}, {"sheet", b.sheet}})["id"].get<std::uint32_t>();
  const std::string pinPart = b.laid(list)["parts"][2]["part"].get<std::string>();
  const std::string basePart = b.laid(list)["parts"][0]["part"].get<std::string>();
  b.ok("drawingAnnotation.update", {{"id", list}, {"descriptions", {{pinPart, "ISO 2338"}}}});
  b.ok("drawingAnnotation.update", {{"id", list}, {"scope", "topLevelOnly"}, {"descriptions", {{basePart, "Plate"}}}});
  b.ok("drawingAnnotation.update", {{"id", list}, {"scope", nullptr}});
  Json laid = b.laid(list);
  REQUIRE(laid["parts"][0]["description"] == "Plate");
  REQUIRE(laid["parts"][2]["description"] == "ISO 2338");

  // The pin closed: its two components are counted by the name they keep.
  REQUIRE(errorOf(call(b.session, "doc.close", {{"doc", b.pin}})).empty());
  laid = b.laid(list);
  INFO(laid.dump());
  REQUIRE(laid["state"] == "upToDate");
  REQUIRE(column(laid, "name") == std::vector<std::string>{"base", "sub", "pin", "cap"});
  REQUIRE(column(laid, "quantity") == std::vector<std::string>{"1", "1", "2", "1"});
  REQUIRE(column(laid, "material") == std::vector<std::string>{"S235", "", "", "PA6"});

  // Every component taken out of the master: an empty list, up to date, not the rows it kept.
  REQUIRE(errorOf(call(b.session, "component.remove", {{"doc", b.top}, {"component", 2}})).empty());
  REQUIRE(errorOf(call(b.session, "component.remove", {{"doc", b.top}, {"component", 1}})).empty());
  laid = b.laid(list);
  REQUIRE(laid["state"] == "upToDate");
  REQUIRE(laid["parts"].empty());
}

TEST_CASE("revisions: one step to make the table with its first row, letters unique, counted on from the highest", "[partslist]") {
  Bom b;
  const Json empty = b.drawing();
  const std::uint32_t table = b.ok("drawingAnnotation.add", {{"kind", "revisionTable"}, {"sheet", b.sheet}, {"addRevision", Json::object()}})["id"].get<std::uint32_t>();
  REQUIRE(b.laid(table)["revisions"][0]["rev"] == "A");
  REQUIRE(errorOf(b.run("doc.undo", Json::object())).empty());
  REQUIRE(b.drawing() == empty);
  REQUIRE(errorOf(b.run("doc.redo", Json::object())).empty());

  const Json rows = Json::array({{{"rev", "A"}}, {{"rev", "C"}}});
  b.ok("drawingAnnotation.update", {{"id", table}, {"revisions", rows}});
  b.ok("drawingAnnotation.update", {{"id", table}, {"addRevision", Json::object()}});
  REQUIRE(b.laid(table)["revisions"][2]["rev"] == "D");
  const Json before = b.drawing();
  REQUIRE(errorOf(b.run("drawingAnnotation.update", {{"id", table}, {"revisions", Json::array({{{"rev", "A"}}, {{"rev", "A"}}})}})) ==
          "the revision A is in the table twice");
  REQUIRE(b.drawing() == before);
  // A letter outside the sequence is passed over: after B comes C, whatever row is last.
  b.ok("drawingAnnotation.update", {{"id", table}, {"revisions", Json::array({{{"rev", "B"}}, {{"rev", "B2"}}})}});
  b.ok("drawingAnnotation.update", {{"id", table}, {"addRevision", Json::object()}});
  REQUIRE(b.laid(table)["revisions"][2]["rev"] == "C");

  // A file with two revision tables is refused.
  const Json saved = call(b.session, "doc.save", {{"doc", b.doc}});
  Json twice = Json::parse(saved["content"].get<std::string>());
  for (Json& part : twice["parts"]) {
    if (part["content"].contains("drawing")) {
      Json& drawing = part["content"]["drawing"];
      Json copy = drawing["annotations"][0];
      copy["id"] = drawing["nextAnnotation"];
      drawing["nextAnnotation"] = drawing["nextAnnotation"].get<std::uint32_t>() + 1;
      drawing["annotations"].push_back(copy);
    }
  }
  Session other{"test"};
  REQUIRE(call(other, "doc.load", {{"content", twice.dump()}})["error"] == "the drawing of this file cannot be read");
  REQUIRE(errorOf(call(other, "doc.load", {{"content", saved["content"]}})).empty());
}

TEST_CASE("Auto Balloon keeps its balloons apart, within the frame and clear of the tables, near the edge of the sheet", "[partslist]") {
  Session session{"test"};
  const auto top = newPart(session, "row");
  for (int k = 0; k < 14; ++k) {
    const auto part = blockPart(session, "p" + std::to_string(k), 10.0, 10.0, 10.0);
    addComponent(session, top, part, at(15.0 * k, 0.0, 0.0));
  }
  const Json created = call(session, "drawing.create", {{"part", top}});
  const auto doc = created["doc"].get<std::uint32_t>();
  const auto view = call(session, "drawingView.add", {{"doc", doc}, {"sheet", created["sheet"]}, {"orientation", "top"}, {"origin", {200.0, 270.0}}})["id"];
  REQUIRE(errorOf(call(session, "drawingAnnotation.add", {{"doc", doc}, {"kind", "partsList"}, {"sheet", created["sheet"]}})).empty());
  const Json added = call(session, "drawingAnnotation.autoBalloon", {{"doc", doc}, {"view", view}});
  INFO(added.dump());
  REQUIRE(added["ids"].size() == 14);
  const Json listed = call(session, "drawingAnnotation.list", {{"doc", doc}})["annotations"];
  const Json bounds = call(session, "drawingView.curves", {{"doc", doc}, {"id", view}})["bounds"];
  Json table;
  std::vector<std::array<double, 2>> centres;
  for (const Json& one : listed) {
    if (one["kind"] == "partsList") {
      table = one["box"];
    } else {
      centres.push_back(one["origin"].get<std::array<double, 2>>());
    }
  }
  REQUIRE(centres.size() == 14);
  const auto clear = [](const std::array<double, 2>& c, double x0, double y0, double x1, double y1) {
    return c[0] + 5.0 <= x0 || c[0] - 5.0 >= x1 || c[1] + 5.0 <= y0 || c[1] - 5.0 >= y1;
  };
  for (std::size_t i = 0; i < centres.size(); ++i) {
    const auto& c = centres[i];
    INFO(c[0] << " " << c[1]);
    REQUIRE(c[0] - 5.0 >= 20.0);
    REQUIRE(c[0] + 5.0 <= 410.0);
    REQUIRE(c[1] - 5.0 >= 10.0);
    REQUIRE(c[1] + 5.0 <= 287.0);
    REQUIRE(clear(c, table[0].get<double>(), table[1].get<double>(), table[2].get<double>(), table[3].get<double>()));
    REQUIRE(clear(c, 230.0, 10.0, 410.0, 70.0));
    REQUIRE(clear(c, bounds["min"][0].get<double>(), bounds["min"][1].get<double>(), bounds["max"][0].get<double>(), bounds["max"][1].get<double>()));
    for (std::size_t j = i + 1; j < centres.size(); ++j) {
      REQUIRE(std::hypot(c[0] - centres[j][0], c[1] - centres[j][1]) >= 12.0);
    }
  }
}

TEST_CASE("renaming an assembly renames it in the parts list and the title block of a drawing of its parent", "[partslist]") {
  Bom b;
  const std::uint32_t list = b.ok("drawingAnnotation.add", {{"kind", "partsList"}, {"sheet", b.sheet}})["id"].get<std::uint32_t>();
  REQUIRE(column(b.laid(list), "name") == std::vector<std::string>{"base", "sub", "pin", "cap"});

  // Save As of a subassembly: the interface renames the document before writing the file.
  REQUIRE(errorOf(call(b.session, "doc.rename", {{"doc", b.sub}, {"name", "gearbox"}})).empty());
  REQUIRE(column(b.laid(list), "name") == std::vector<std::string>{"base", "gearbox", "pin", "cap"});

  // The title block takes the name of the master, here the assembly the drawing is of.
  const auto title = [&] {
    const Json block = b.run("drawing.titleBlock", Json::object());
    for (const Json& field : block["fields"]) {
      if (field["key"] == "title") {
        return field["value"].get<std::string>();
      }
    }
    return std::string("no title");
  };
  REQUIRE(title() == "top");
  REQUIRE(errorOf(call(b.session, "doc.rename", {{"doc", b.top}, {"name", "machine"}})).empty());
  REQUIRE(title() == "machine");
  REQUIRE(call(b.session, "doc.save", {{"doc", b.top}})["content"].get<std::string>().find("machine") != std::string::npos);
}

TEST_CASE("the preview of a view of an assembly projects its components, placed, through their occurrences", "[partslist]") {
  Bom b;
  const Json projected = call(b.session, "drawing.project", {{"doc", b.top}, {"view", "top"}});
  INFO(projected.dump().substr(0, 400));
  REQUIRE(errorOf(projected).empty());
  std::set<std::string> seen;
  for (const char* category : {"visibleSharp", "visibleSilhouette"}) {
    for (const Json& curve : projected["curves"][category]) {
      if (curve["source"].contains("occurrence")) {
        seen.insert(curve["source"]["occurrence"].dump());
      }
    }
  }
  // The base, the pin twice and the cap are seen from above, each through its own occurrence.
  REQUIRE(seen.size() >= 4);
  // A part alone still projects its own bodies.
  REQUIRE(errorOf(call(b.session, "drawing.project", {{"doc", b.base}, {"view", "top"}})).empty());
}

TEST_CASE("a deformed component is counted as its original part in the parts list", "[partslist]") {
  Session session{"test"};
  const auto plate = newPart(session, "plate");
  REQUIRE(errorOf(call(session, "expression.add", {{"doc", plate}, {"name", "len"}, {"formula", "10"}, {"unit", "length"}})).empty());
  REQUIRE(call(session, "feature.add", {{"doc", plate}, {"type", "block"}, {"params", {{"dx", "len"}, {"dy", 10.0}, {"dz", 5.0}}}}).contains("id"));
  const auto rod = cylinderPart(session, "rod", 10.0, 30.0);
  const auto top = newPart(session, "top");
  const auto first = addComponent(session, top, plate);
  addComponent(session, top, plate, at(0.0, 40.0, 0.0));
  REQUIRE(errorOf(call(session, "component.update", {{"doc", top}, {"component", first}, {"deform", Json::array({{{"name", "len"}, {"formula", "30"}}})}})).empty());
  const Json created = call(session, "drawing.create", {{"part", top}});
  REQUIRE(errorOf(created).empty());
  const auto doc = created["doc"].get<std::uint32_t>();
  const Json added = call(session, "drawingAnnotation.add", {{"doc", doc}, {"kind", "partsList"}, {"sheet", created["sheet"]}});
  REQUIRE(errorOf(added).empty());
  const auto listed = [&]() {
    const Json annotations = call(session, "drawingAnnotation.list", {{"doc", doc}});
    for (const Json& one : annotations["annotations"]) {
      if (one["id"] == added["id"]) {
        return one;
      }
    }
    FAIL("no parts list");
    return Json();
  };
  Json laid = listed();
  INFO(laid.dump());
  REQUIRE(column(laid, "name") == std::vector<std::string>{"plate"});
  REQUIRE(column(laid, "quantity") == std::vector<std::string>{"2"});
  addComponent(session, top, rod, at(0.0, 80.0, 0.0));
  laid = listed();
  INFO(laid.dump());
  REQUIRE(column(laid, "name") == std::vector<std::string>{"plate", "rod"});
  REQUIRE(column(laid, "quantity") == std::vector<std::string>{"2", "1"});
}

TEST_CASE("a table lays its cells, draws no line inside a merge, and keeps its stored form", "[table]") {
  using namespace model::drawing;
  table::Table grid = table::sized({20.0, 30.0, 10.0}, {7.0, 7.0, 7.0});
  table::merge(grid, 0, 0, 1, 2);
  table::merge(grid, 1, 2, 2, 1);
  REQUIRE_THROWS_WITH(table::merge(grid, 0, 1, 2, 1), "two merges of cells overlap");
  REQUIRE_THROWS_WITH(table::merge(grid, 2, 2, 2, 1), "a merge of cells stays within its table");
  grid.cells[0][0].text = "TITLE";
  grid.cells[2][0].text = "a\nb";
  std::vector<display::Item> items;
  table::items(items, grid, {100.0, 50.0}, {0.5, 0.25}, 1.5);
  std::size_t lines = 0;
  std::size_t texts = 0;
  double drawn = 0.0;
  for (const display::Item& item : items) {
    if (item.kind == display::Item::Kind::Line) {
      ++lines;
      drawn += std::hypot(item.points[1][0] - item.points[0][0], item.points[1][1] - item.points[0][1]);
    }
    texts += item.kind == display::Item::Kind::Text ? 1 : 0;
  }
  // Horizontal: under row 0 all across (the merge above ends there), under row 1 the first two columns
  // (the merge of the third column runs on); vertical: columns 0|1 in rows 1 and 2, 1|2 in rows 0 to 2.
  REQUIRE(lines == 4);
  REQUIRE(drawn == 60.0 + 50.0 + 14.0 + 21.0);
  REQUIRE(texts == 3);
  const Json boxes = table::cellBoxes(grid, {100.0, 50.0});
  REQUIRE(boxes.size() == 7);
  REQUIRE(boxes[0]["box"] == Json::array({100.0, 43.0, 150.0, 50.0}));
  REQUIRE(boxes[0]["columns"] == 2);
  // The merge of the third column, two rows high.
  const auto tall = std::find_if(boxes.begin(), boxes.end(), [](const Json& one) { return one["rows"] == 2; });
  REQUIRE((*tall)["box"] == Json::array({150.0, 29.0, 160.0, 43.0}));

  const Json stored = table::storedFrom({{"columns", {20.0, 30.0}},
                                         {"rows", {7.0, 7.0}},
                                         {"cells", {{{"row", 1}, {"column", 0}, {"text", "x"}, {"align", "centre"}}, {{"row", 0}, {"column", 0}, {"columns", 2}}}}});
  REQUIRE(stored["cells"] == Json::array({{{"row", 0}, {"column", 0}, {"columns", 2}}, {{"row", 1}, {"column", 0}, {"text", "x"}}}));
  REQUIRE_THROWS_WITH(table::storedFrom({{"columns", {20.0}}, {"rows", {7.0, 7.0}}, {"cells", {{{"row", 0}, {"column", 0}, {"rows", 2}}, {{"row", 1}, {"column", 0}, {"text", "lost"}}}}}),
                      "a cell inside a merge has nothing of its own");
  REQUIRE_THROWS_WITH(table::storedFrom({{"columns", {1.0}}, {"rows", {7.0}}}), "the width of a column is a number from 2 to 500 mm");
}

TEST_CASE("the columns of a parts list are reordered, taken away, added by the user and sorted", "[partslist]") {
  Bom b;
  const std::uint32_t list = b.ok("drawingAnnotation.add", {{"kind", "partsList"}, {"sheet", b.sheet}})["id"].get<std::uint32_t>();
  const std::string pin = b.laid(list)["parts"][2]["part"].get<std::string>();
  b.ok("drawingAnnotation.update",
       {{"id", list},
        {"columns", {{{"key", "name"}}, {{"key", "item"}, {"title", "No."}}, {{"title", "SUPPLIER"}, {"values", {{pin, "Acme"}}}}, {{"key", "quantity"}}}}});
  Json laid = b.laid(list);
  INFO(laid.dump());
  REQUIRE(laid["columns"] == Json::array({"PART NAME", "No.", "SUPPLIER", "QTY"}));
  REQUIRE(laid["parts"][2]["cells"] == Json::array({"pin", "3", "Acme", "2"}));
  REQUIRE(laid["parts"][0]["cells"] == Json::array({"base", "1", "", "1"}));
  // Four columns: 60 + 15 + 30 + 15 = 120 wide, against the frame.
  REQUIRE(laid["box"][2].get<double>() - laid["box"][0].get<double>() == 120.0);

  b.ok("drawingAnnotation.update", {{"id", list}, {"sort", {{"column", 0}}}});
  REQUIRE(column(b.laid(list), "name") == std::vector<std::string>{"base", "cap", "pin", "sub"});
  REQUIRE(column(b.laid(list), "item") == std::vector<std::string>{"1", "4", "3", "2"});
  b.ok("drawingAnnotation.update", {{"id", list}, {"sort", {{"column", 3}, {"descending", true}}}});
  REQUIRE(column(b.laid(list), "name").front() == "pin");
  // A balloon still names the item of its part, whatever the order.
  REQUIRE(b.laid(b.balloon({1, 2, 1}, {60.0, 260.0}))["text"] == "3");
  REQUIRE(errorOf(b.run("drawingAnnotation.update", {{"id", list}, {"columns", {{{"key", "item"}}, {{"key", "item"}}}}})) == "a column of a parts list is shown once");
  REQUIRE(errorOf(b.run("drawingAnnotation.update", {{"id", list}, {"sort", {{"column", 9}}}})) == "the sort of a parts list is {column, descending?}, a column it shows");
  // Taking a column away takes its sort; the default columns are not kept.
  b.ok("drawingAnnotation.update", {{"id", list}, {"columns", {{{"key", "item"}}, {{"key", "name"}}}}});
  REQUIRE_FALSE(b.laid(list).contains("sort"));
  b.ok("drawingAnnotation.update", {{"id", list}, {"columns", nullptr}});
  REQUIRE(b.laid(list)["columns"].size() == 5);
  const Json annotations = b.drawing()["annotations"];
  for (const Json& one : annotations) {
    REQUIRE_FALSE(one.contains("columns"));
  }
}

TEST_CASE("balloons take a shape, a divided circle its quantity, and stack the items of other components", "[partslist]") {
  Bom b;
  b.ok("drawingAnnotation.add", {{"kind", "partsList"}, {"sheet", b.sheet}});
  const std::uint32_t pin = b.balloon({1, 2, 1}, {60.0, 260.0});
  const auto kinds = [&](std::uint32_t id) {
    std::map<std::string, std::size_t> out;
    const Json laid = b.laid(id);
    for (const Json& item : laid["items"]) {
      ++out[item["kind"].get<std::string>()];
    }
    return out;
  };
  b.ok("drawingAnnotation.update", {{"id", pin}, {"shape", "hexagon"}});
  REQUIRE(kinds(pin)["polyline"] == 1);
  REQUIRE(b.laid(pin)["items"][0]["points"].size() == 6);
  b.ok("drawingAnnotation.update", {{"id", pin}, {"shape", "dividedCircle"}});
  Json laid = b.laid(pin);
  REQUIRE(laid["text"] == "3");
  REQUIRE(laid["lower"] == "2");
  REQUIRE(kinds(pin)["arc"] == 1);
  REQUIRE(kinds(pin)["text"] == 2);
  REQUIRE(errorOf(b.run("drawingAnnotation.update", {{"id", pin}, {"shape", "star"}})) ==
          "the shape of a balloon is one of circle, square, hexagon, triangle, dividedCircle");

  b.ok("drawingAnnotation.update", {{"id", pin}, {"shape", "square"}, {"stack", {{{"reference", {{"source", b.curveOf({1, 2, 3})["source"]}}}}, Json::array({1, 1})}}});
  laid = b.laid(pin);
  INFO(laid.dump());
  REQUIRE(laid["stack"] == Json::array({"4", "1"}));
  REQUIRE(kinds(pin)["polyline"] == 3);
  REQUIRE(b.drawing()["annotations"][1]["stack"] == Json::array({Json::array({1, 2, 3}), Json::array({1, 1})}));
  // The second square stands against the first, 10 to its right.
  REQUIRE(laid["items"][2]["points"][0][0].get<double>() - laid["items"][0]["points"][0][0].get<double>() == Catch::Approx(10.0));
  b.ok("drawingAnnotation.update", {{"id", pin}, {"stackDirection", "down"}, {"stackSpacing", 2.0}});
  laid = b.laid(pin);
  const Json& first = laid["items"][0]["points"][0];
  REQUIRE(laid["items"][2]["points"][0][1].get<double>() - first[1].get<double>() == Catch::Approx(-12.0));
  REQUIRE(laid["items"][4]["points"][0][1].get<double>() - first[1].get<double>() == Catch::Approx(-24.0));
  REQUIRE(laid["items"][4]["points"][0][0].get<double>() == Catch::Approx(first[0].get<double>()));
  REQUIRE(errorOf(b.run("drawingAnnotation.update", {{"id", pin}, {"stackDirection", "around"}})) ==
          "the direction of a stack of balloons is one of right, left, up, down");
  REQUIRE(errorOf(b.run("drawingAnnotation.update", {{"id", pin}, {"stackSpacing", 80.0}})).find("spacing") != std::string::npos);
  b.ok("drawingAnnotation.update", {{"id", pin}, {"stack", Json::array()}});
  REQUIRE_FALSE(b.drawing()["annotations"][1].contains("stack"));
}

TEST_CASE("a tabular note holds merged cells and references, is exported, and defines a title block for other sheets", "[table]") {
  Bom b;
  const Json table = {{"columns", {40.0, 30.0, 30.0}},
                      {"rows", {10.0, 7.0}},
                      {"cells", {{{"row", 0}, {"column", 0}, {"columns", 3}, {"text", "<W@title>"}, {"height", 5.0}}, {{"row", 1}, {"column", 0}, {"text", "SCALE"}, {"align", "left"}}}}};
  const std::uint32_t note = b.ok("drawingAnnotation.add", {{"kind", "tabularNote"}, {"sheet", b.sheet}, {"origin", {30.0, 100.0}}, {"table", table}})["id"].get<std::uint32_t>();
  Json laid = b.laid(note);
  INFO(laid.dump());
  REQUIRE(laid["box"] == Json::array({30.0, 83.0, 130.0, 100.0}));
  REQUIRE(laid["cells"].size() == 4);
  REQUIRE(laid["texts"][0] == "top");
  REQUIRE(laid["unresolved"].empty());
  std::size_t lines = 0;
  for (const Json& item : laid["items"]) {
    lines += item["kind"] == "line" ? 1 : 0;
  }
  // Under the merged title, and the two lines between the columns of the second row.
  REQUIRE(lines == 3);
  REQUIRE(exported(b, 2).find("\nSCALE\n") != std::string::npos);
  REQUIRE(exported(b, 2).find("\ntop\n") != std::string::npos);

  REQUIRE(errorOf(b.run("drawingAnnotation.update", {{"id", note}, {"table", {{"columns", {40.0}}, {"rows", {7.0}}, {"cells", {{{"row", 0}, {"column", 0}, {"columns", 2}}}}}}})) ==
          "a merge of cells stays within its table");
  b.ok("drawing.defineTitleBlock", {{"id", note}, {"name", "Shop"}});
  REQUIRE(b.drawing()["titleBlocks"][0]["name"] == "Shop");
  const std::uint32_t second = b.ok("sheet.add", {{"size", "A4"}, {"orientation", "landscape"}})["id"].get<std::uint32_t>();
  const std::uint32_t placed = b.ok("drawing.placeTitleBlock", {{"sheet", second}, {"name", "Shop"}})["id"].get<std::uint32_t>();
  laid = b.laid(placed);
  // Against the lower right of the A4 landscape frame.
  REQUIRE(laid["box"] == Json::array({187.0, 10.0, 287.0, 27.0}));
  const Json sheets = b.drawing()["sheets"];
  REQUIRE(sheets[1]["borders"]["titleBlock"] == false);
  REQUIRE(errorOf(b.run("drawing.placeTitleBlock", {{"sheet", second}, {"name", "Other"}})) == "the drawing has no title block named \"Other\"");
  REQUIRE(errorOf(b.run("drawing.defineTitleBlock", {{"id", 99}, {"name", "Shop"}})) == "the drawing has no annotation 99");
}
