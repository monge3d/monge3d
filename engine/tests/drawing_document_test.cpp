// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <array>
#include <cmath>
#include <cstdint>
#include <string>
#include <utility>
#include <vector>

#include "assembly_support.hpp"

using namespace assembled;

namespace {

struct Drawing {
  std::uint32_t part = 0;
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;
};

// A block 100 x 60 x 20 on the origin, and a drawing of it with one sheet.
Drawing blockDrawing(Session& session, const Json& sheet = Json::object()) {
  Drawing made;
  made.part = blockPart(session, "block", 100.0, 60.0, 20.0);
  const Json created = call(session, "drawing.create", {{"part", made.part}, {"sheet", sheet}});
  REQUIRE(errorOf(created).empty());
  made.doc = created["doc"].get<std::uint32_t>();
  made.sheet = created["sheet"].get<std::uint32_t>();
  return made;
}

std::uint32_t addView(Session& session, std::uint32_t doc, Json params) {
  params["doc"] = doc;
  const Json added = call(session, "drawingView.add", params);
  REQUIRE(errorOf(added).empty());
  return added["id"].get<std::uint32_t>();
}

Json curves(Session& session, std::uint32_t doc, std::uint32_t view) {
  const Json result = call(session, "drawingView.curves", {{"doc", doc}, {"id", view}});
  REQUIRE(errorOf(result).empty());
  return result;
}

void requireBounds(const Json& laid, std::array<double, 2> low, std::array<double, 2> high) {
  for (int axis = 0; axis < 2; ++axis) {
    REQUIRE_THAT(laid["bounds"]["min"][axis].get<double>(), WithinAbs(low[axis], 1e-6));
    REQUIRE_THAT(laid["bounds"]["max"][axis].get<double>(), WithinAbs(high[axis], 1e-6));
  }
}

double visibleLength(const Json& laid) {
  double total = 0.0;
  for (const Json& curve : laid["curves"]["visibleSharp"]) {
    total += curve["length"].get<double>();
  }
  return total;
}

Json drawingOf(Session& session, std::uint32_t doc) { return call(session, "doc.state", {{"doc", doc}})["drawing"]; }

}  // namespace

TEST_CASE("a drawing is a document that shows its part through a component, with an A3 sheet in first angle") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  const Json state = call(session, "doc.state", {{"doc", made.doc}});
  REQUIRE(state["part"]["name"] == "block_dwg");
  REQUIRE(state["assembly"]["components"].size() == 1);
  const Json& sheet = state["drawing"]["sheets"][0];
  REQUIRE(sheet["name"] == "Sheet 1");
  REQUIRE(sheet["size"] == "A3");
  REQUIRE(sheet["orientation"] == "landscape");
  REQUIRE(sheet["width"] == 420.0);
  REQUIRE(sheet["height"] == 297.0);
  REQUIRE(sheet["projection"] == "first");
  REQUIRE(sheet["scale"] == 1.0);
  REQUIRE_FALSE(state["canUndo"].get<bool>());

  const Json a4 = call(session, "sheet.add", {{"doc", made.doc}, {"size", "A4"}, {"orientation", "portrait"}, {"scale", "1:2"}});
  REQUIRE(a4["id"] == 2);
  const Json custom = call(session, "sheet.add", {{"doc", made.doc}, {"size", {{"width", 500.0}, {"height", 250.0}}}, {"projection", "third"}});
  const Json sheets = drawingOf(session, made.doc)["sheets"];
  REQUIRE(sheets[1]["width"] == 210.0);
  REQUIRE(sheets[1]["height"] == 297.0);
  REQUIRE(sheets[1]["scale"] == 0.5);
  REQUIRE(sheets[2]["width"] == 500.0);
  REQUIRE(sheets[2]["projection"] == "third");
  REQUIRE_FALSE(sheets[2].contains("orientation"));
  REQUIRE(call(session, "drawing.create", {{"part", made.doc}})["error"] == "a drawing is made of a part, not of another drawing");
}

TEST_CASE("projected views lie where first and third angle projection put them, aligned with their parent") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {150.0, 150.0}}});
  const Json frontCurves = curves(session, made.doc, front);
  requireBounds(frontCurves, {150.0, 150.0}, {250.0, 170.0});
  REQUIRE_THAT(visibleLength(frontCurves), WithinAbs(240.0, 1e-6));

  SECTION("first angle: the view from the left goes on the right, the view from above below") {
    const std::uint32_t right = addView(session, made.doc, {{"type", "projected"}, {"parent", front}, {"side", "right"}, {"distance", 100.0}});
    const std::uint32_t below = addView(session, made.doc, {{"type", "projected"}, {"parent", front}, {"origin", {152.0, 50.0}}});
    const Json drawing = drawingOf(session, made.doc);
    REQUIRE(drawing["views"][1]["name"] == "ORTHO@2");
    REQUIRE(drawing["views"][1]["frame"]["right"] == Json::array({0.0, -1.0, 0.0}));
    REQUIRE(drawing["views"][1]["frame"]["up"] == Json::array({0.0, 0.0, 1.0}));
    // Placed by a point, a projected view keeps to its axis: x stays that of its parent.
    REQUIRE(drawing["views"][2]["side"] == "below");
    REQUIRE(drawing["views"][2]["frame"]["origin"] == Json::array({150.0, 50.0}));
    REQUIRE(drawing["views"][2]["frame"]["up"] == Json::array({0.0, 1.0, 0.0}));
    // x is -y of the part, y its z: 60 wide to the left of the origin, at the height of the front view.
    requireBounds(curves(session, made.doc, right), {190.0, 150.0}, {250.0, 170.0});
    requireBounds(curves(session, made.doc, below), {150.0, 50.0}, {250.0, 110.0});

    // Moving the parent carries its projected views; a projected view moves only along its axis.
    REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", front}, {"origin", {100.0, 160.0}}})).empty());
    requireBounds(curves(session, made.doc, right), {140.0, 160.0}, {200.0, 180.0});
    REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", right}, {"origin", {260.0, 0.0}}})).empty());
    REQUIRE(drawingOf(session, made.doc)["views"][1]["distance"] == 160.0);
    REQUIRE(call(session, "drawingView.update", {{"doc", made.doc}, {"id", right}, {"origin", {0.0, 160.0}}})["error"] ==
            "a projected view moves along its projection axis, on its side of its parent");
    REQUIRE(call(session, "sheet.update", {{"doc", made.doc}, {"id", made.sheet}, {"projection", "third"}})["error"] ==
            "the projection angle of a sheet that holds projected views cannot change");
  }

  SECTION("third angle: the view from the right goes on the right, the view from above above") {
    REQUIRE(errorOf(call(session, "sheet.update", {{"doc", made.doc}, {"id", made.sheet}, {"projection", "third"}})).empty());
    const std::uint32_t right = addView(session, made.doc, {{"type", "projected"}, {"parent", front}, {"side", "right"}, {"distance", 100.0}});
    const std::uint32_t above = addView(session, made.doc, {{"type", "projected"}, {"parent", front}, {"side", "above"}, {"distance", 80.0}});
    requireBounds(curves(session, made.doc, right), {250.0, 150.0}, {310.0, 170.0});
    requireBounds(curves(session, made.doc, above), {150.0, 230.0}, {250.0, 290.0});
    // A view projected from a projected view: from the right view, the back view goes further right.
    const std::uint32_t back = addView(session, made.doc, {{"type", "projected"}, {"parent", right}, {"side", "right"}, {"distance", 100.0}});
    const Json drawing = drawingOf(session, made.doc);
    REQUIRE(drawing["views"][3]["frame"]["right"] == Json::array({-1.0, 0.0, 0.0}));
    requireBounds(curves(session, made.doc, back), {250.0, 150.0}, {350.0, 170.0});
  }
}

TEST_CASE("a view follows a change of a dimension of its master part, and is not computed again without one") {
  Session session{"test"};
  const Drawing made = blockDrawing(session, {{"scale", "1:2"}});
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {100.0, 200.0}}});
  const std::uint32_t top = addView(session, made.doc, {{"type", "projected"}, {"parent", front}, {"side", "below"}, {"distance", 80.0}});

  const Json first = curves(session, made.doc, top);
  REQUIRE_FALSE(first["fromCache"].get<bool>());
  REQUIRE(first["scale"] == 0.5);
  REQUIRE_THAT(visibleLength(first), WithinAbs(160.0, 1e-6));
  Json again = curves(session, made.doc, top);
  REQUIRE(again["fromCache"].get<bool>());
  again["fromCache"] = false;
  REQUIRE(again == first);

  // Moving a view lays the same curves elsewhere, without projecting again.
  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", front}, {"origin", {110.0, 200.0}}})).empty());
  const Json moved = curves(session, made.doc, top);
  REQUIRE(moved["fromCache"].get<bool>());
  REQUIRE_THAT(moved["bounds"]["min"][0].get<double>() - first["bounds"]["min"][0].get<double>(), WithinAbs(10.0, 1e-9));

  // The block 50 longer: 25 longer at 1:2 on each of the two long edges of the top view.
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", made.part}, {"id", 1}, {"params", {{"dx", 150.0}, {"dy", 60.0}, {"dz", 20.0}}}})).empty());
  const Json longer = curves(session, made.doc, top);
  REQUIRE_FALSE(longer["fromCache"].get<bool>());
  REQUIRE_THAT(visibleLength(longer) - visibleLength(first), WithinAbs(50.0, 1e-6));
  REQUIRE_THAT(longer["bounds"]["max"][0].get<double>() - moved["bounds"]["max"][0].get<double>(), WithinAbs(25.0, 1e-6));

  // A view of its own scale; the sheet scale no longer moves it.
  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", front}, {"scale", 1.0}})).empty());
  REQUIRE(errorOf(call(session, "sheet.update", {{"doc", made.doc}, {"id", made.sheet}, {"scale", "1:5"}})).empty());
  const Json full = curves(session, made.doc, top);
  REQUIRE(full["fromCache"].get<bool>());
  REQUIRE_THAT(visibleLength(full), WithinAbs(2.0 * (150.0 + 60.0), 1e-6));
}

TEST_CASE("each change of a drawing is one step of undo, and a change to nothing makes none") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  REQUIRE(errorOf(call(session, "sheet.update", {{"doc", made.doc}, {"id", made.sheet}, {"size", "A3"}, {"scale", "1:1"}})).empty());
  REQUIRE_FALSE(call(session, "doc.state", {{"doc", made.doc}})["canUndo"].get<bool>());

  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "top"}, {"origin", {100.0, 100.0}}});
  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", front}, {"origin", {120.0, 100.0}}})).empty());
  const Json moved = drawingOf(session, made.doc);
  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", front}, {"origin", {120.0, 100.0}}})).empty());
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", made.doc}})).empty());
  REQUIRE(drawingOf(session, made.doc)["views"][0]["origin"] == Json::array({100.0, 100.0}));
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", made.doc}})).empty());
  REQUIRE(drawingOf(session, made.doc)["views"].empty());
  REQUIRE_FALSE(call(session, "doc.state", {{"doc", made.doc}})["canUndo"].get<bool>());
  REQUIRE(errorOf(call(session, "doc.redo", {{"doc", made.doc}})).empty());
  REQUIRE(errorOf(call(session, "doc.redo", {{"doc", made.doc}})).empty());
  REQUIRE(drawingOf(session, made.doc) == moved);
  REQUIRE(curves(session, made.doc, front)["bounds"]["min"] == Json::array({120.0, 100.0}));
}

TEST_CASE("a drawing is saved with its part and opened again as it was") {
  Session session{"test"};
  const Drawing made = blockDrawing(session, {{"size", "A2"}, {"projection", "third"}});
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {200.0, 200.0}}, {"options", {{"hidden", true}}}});
  const std::uint32_t right = addView(session, made.doc, {{"type", "projected"}, {"parent", front}, {"side", "right"}, {"distance", 120.0}, {"name", "SIDE"}});
  const Json saved = call(session, "doc.save", {{"doc", made.doc}});
  REQUIRE(saved["parts"] == 2);
  const Json before = drawingOf(session, made.doc);
  const Json bounds = curves(session, made.doc, right)["bounds"];

  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  const auto doc = opened["doc"].get<std::uint32_t>();
  REQUIRE(opened["documents"].size() == 2);
  REQUIRE(drawingOf(other, doc) == before);
  REQUIRE(before["views"][1]["options"]["hidden"] == true);
  const Json reopened = curves(other, doc, right);
  REQUIRE(reopened["bounds"] == bounds);
  REQUIRE_FALSE(reopened["fromCache"].get<bool>());
  // The source of a curve names the occurrence it is seen through.
  REQUIRE(reopened["curves"]["visibleSharp"][0]["source"]["occurrence"] == Json::array({1}));

  // A file whose drawing is not well formed is refused whole.
  Json broken = Json::parse(saved["content"].get<std::string>());
  broken["parts"][0]["content"]["drawing"]["views"][1]["parent"] = 7;
  REQUIRE(call(other, "doc.load", {{"content", broken.dump()}})["error"] == "the drawing of this file cannot be read");
}

TEST_CASE("a view whose parent goes keeps its place as a base view") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {150.0, 150.0}}});
  const std::uint32_t right = addView(session, made.doc, {{"type", "projected"}, {"parent", front}, {"side", "right"}, {"distance", 100.0}});
  const Json bounds = curves(session, made.doc, right)["bounds"];
  REQUIRE(errorOf(call(session, "drawingView.remove", {{"doc", made.doc}, {"id", front}})).empty());
  const Json drawing = drawingOf(session, made.doc);
  REQUIRE(drawing["views"].size() == 1);
  REQUIRE(drawing["views"][0]["type"] == "base");
  REQUIRE(curves(session, made.doc, right)["bounds"] == bounds);
  REQUIRE(errorOf(call(session, "sheet.remove", {{"doc", made.doc}, {"id", made.sheet}})).empty());
  REQUIRE(drawingOf(session, made.doc)["views"].empty());
}

TEST_CASE("a request that cannot be honoured whole changes nothing") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {150.0, 150.0}}});
  const Json before = drawingOf(session, made.doc);
  const auto refused = [&](const std::string& method, Json params, const std::string& message) {
    params["doc"] = made.doc;
    REQUIRE(call(session, method, params)["error"] == message);
    REQUIRE(drawingOf(session, made.doc) == before);
  };
  refused("sheet.add", {{"size", "A5"}}, "a standard size is A0, A1, A2, A3 or A4");
  refused("sheet.add", {{"name", "Sheet 1"}}, "the drawing already has a sheet named \"Sheet 1\"");
  refused("sheet.update", {{"id", made.sheet}, {"name", "Main"}, {"scale", 0}}, "a scale is a number from 0.0001 to 10000, or a ratio such as \"1:2\"");
  refused("sheet.update", {{"id", made.sheet}, {"size", {{"width", -1.0}, {"height", 100.0}}}}, "the width of a sheet is a number above 0 and at most 10000");
  refused("sheet.update", {{"id", made.sheet}, {"projection", "second"}}, "the projection angle of a sheet is first or third");
  refused("sheet.remove", {{"id", 9}}, "the drawing has no sheet 9");
  refused("drawingView.add", {{"sheet", 9}, {"origin", {0.0, 0.0}}}, "the drawing has no sheet 9");
  refused("drawingView.add", {{"sheet", made.sheet}}, "a base view needs its origin on the sheet");
  refused("drawingView.add", {{"sheet", made.sheet}, {"origin", {0.0, 0.0}}, {"orientation", "sideways"}}, "unknown view sideways");
  refused("drawingView.add", {{"sheet", made.sheet}, {"origin", {0.0, 0.0}}, {"source", {9}}},
          "the drawing shows no occurrence [9]: its component is gone, suppressed or not loaded");
  refused("drawingView.add", {{"type", "projected"}, {"parent", front}, {"side", "right"}, {"distance", 50.0}, {"scale", 2.0}},
          "a projected view, which takes its orientation and scale from its parent, has no scale");
  refused("drawingView.add", {{"type", "projected"}, {"parent", front}, {"origin", {150.0, 150.0}}}, "a projected view cannot lie on its parent");
  refused("drawingView.add", {{"type", "projected"}, {"parent", front}, {"side", "right"}}, "a projected view is placed by its origin, or by its side and its distance from its parent");
  refused("drawingView.add", {{"type", "auxiliary"}, {"sheet", made.sheet}}, "the type of a view is base, projected, section or detail");
  refused("drawingView.update", {{"id", front}, {"origin", {0.0, 0.0}}, {"options", {{"dashed", true}}}}, "the options of a view are hidden, smooth, label, scaleLabel and autoUpdate, true or false; rendering, shadingTolerance, wireColor and pmi");
  refused("drawingView.remove", {{"id", 4}}, "the drawing has no view 4");
  REQUIRE(call(session, "doc.state", {{"doc", made.doc}})["canUndo"].get<bool>());
}

TEST_CASE("first angle puts the view from the right on the left and the view from below above; third angle the reverse") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {150.0, 150.0}}});
  const std::uint32_t left = addView(session, made.doc, {{"type", "projected"}, {"parent", front}, {"side", "left"}, {"distance", 100.0}});
  const std::uint32_t above = addView(session, made.doc, {{"type", "projected"}, {"parent", front}, {"side", "above"}, {"distance", 100.0}});
  const Json drawing = drawingOf(session, made.doc);
  // The right view, x along y of the part; the bottom view, y along -y.
  REQUIRE(drawing["views"][1]["frame"]["right"] == Json::array({0.0, 1.0, 0.0}));
  REQUIRE(drawing["views"][2]["frame"]["up"] == Json::array({0.0, -1.0, 0.0}));
  requireBounds(curves(session, made.doc, left), {50.0, 150.0}, {110.0, 170.0});
  requireBounds(curves(session, made.doc, above), {150.0, 190.0}, {250.0, 250.0});

  const Json third = call(session, "sheet.add", {{"doc", made.doc}, {"projection", "third"}});
  const std::uint32_t front3 = addView(session, made.doc, {{"sheet", third["id"]}, {"orientation", "front"}, {"origin", {150.0, 150.0}}});
  const std::uint32_t left3 = addView(session, made.doc, {{"type", "projected"}, {"parent", front3}, {"side", "left"}, {"distance", 100.0}});
  const std::uint32_t below3 = addView(session, made.doc, {{"type", "projected"}, {"parent", front3}, {"side", "below"}, {"distance", 100.0}});
  requireBounds(curves(session, made.doc, left3), {-10.0, 150.0}, {50.0, 170.0});
  requireBounds(curves(session, made.doc, below3), {150.0, -10.0}, {250.0, 50.0});
}

TEST_CASE("the cache follows an undo in the master, a master closed and opened again, and a change of reference set") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {0.0, 0.0}}, {"source", {1}}});
  const std::string file = call(session, "doc.save", {{"doc", made.part}})["content"].get<std::string>();
  REQUIRE_THAT(visibleLength(curves(session, made.doc, front)), WithinAbs(240.0, 1e-6));

  const Json longer = {{"doc", made.part}, {"id", 1}, {"params", {{"dx", 150.0}, {"dy", 60.0}, {"dz", 20.0}}}};
  REQUIRE(errorOf(call(session, "feature.update", longer)).empty());
  REQUIRE_THAT(visibleLength(curves(session, made.doc, front)), WithinAbs(340.0, 1e-6));
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", made.part}})).empty());
  const Json undone = curves(session, made.doc, front);
  REQUIRE_FALSE(undone["fromCache"].get<bool>());
  REQUIRE_THAT(visibleLength(undone), WithinAbs(240.0, 1e-6));

  // Closed, the master shows nothing and a view of it is still renamed; opened again from a file of other dimensions, it shows them.
  REQUIRE(errorOf(call(session, "feature.update", longer)).empty());
  REQUIRE_THAT(visibleLength(curves(session, made.doc, front)), WithinAbs(340.0, 1e-6));
  REQUIRE(errorOf(call(session, "doc.close", {{"doc", made.part}})).empty());
  const std::string gone = "the drawing shows no occurrence [1]: its component is gone, suppressed or not loaded";
  REQUIRE(call(session, "drawingView.curves", {{"doc", made.doc}, {"id", front}})["error"] == gone);
  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", front}, {"name", "MAIN"}, {"origin", {10.0, 0.0}}})).empty());
  REQUIRE(call(session, "drawingView.update", {{"doc", made.doc}, {"id", front}, {"source", {1}}})["error"] == gone);
  REQUIRE(errorOf(call(session, "doc.load", {{"content", file}})).empty());
  const Json reopened = curves(session, made.doc, front);
  REQUIRE_FALSE(reopened["fromCache"].get<bool>());
  REQUIRE_THAT(visibleLength(reopened), WithinAbs(240.0, 1e-6));

  REQUIRE(errorOf(call(session, "component.update", {{"doc", made.doc}, {"component", 1}, {"referenceSet", "empty"}})).empty());
  const Json empty = curves(session, made.doc, front);
  REQUIRE_FALSE(empty["fromCache"].get<bool>());
  REQUIRE(empty["curves"]["visibleSharp"].empty());
}

TEST_CASE("an undo onto a drawing that cannot be read changes nothing") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {0.0, 0.0}}});
  Json saved = call(session, "session.save", {{"history", true}});
  for (Json& entry : saved["documents"]) {
    if (entry["doc"] == made.doc) {
      REQUIRE(entry["undo"].size() == 1);
      entry["undo"][0]["name"] = "broken";
      entry["undo"][0]["drawing"]["nextView"] = 0;
    }
  }
  Session other{"test"};
  REQUIRE(errorOf(call(other, "session.restore", saved)).empty());
  REQUIRE(call(other, "doc.undo", {{"doc", made.doc}})["error"] == "the drawing of this file cannot be read");
  const Json state = call(other, "doc.state", {{"doc", made.doc}});
  REQUIRE(state["part"]["name"] == "block_dwg");
  REQUIRE(state["drawing"]["views"].size() == 1);
  REQUIRE(state["canUndo"].get<bool>());
  REQUIRE_FALSE(state["canRedo"].get<bool>());
}

TEST_CASE("default names skip those taken, and what a sheet or view cannot be is refused") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  REQUIRE(errorOf(call(session, "sheet.update", {{"doc", made.doc}, {"id", made.sheet}, {"name", "Sheet 2"}})).empty());
  REQUIRE(errorOf(call(session, "sheet.add", {{"doc", made.doc}})).empty());
  REQUIRE(drawingOf(session, made.doc)["sheets"][1]["name"] == "Sheet 3");
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"origin", {150.0, 150.0}}, {"name", "ORTHO@2"}});
  const std::uint32_t right = addView(session, made.doc, {{"type", "projected"}, {"parent", front}, {"origin", {250.0, 150.0}}});
  REQUIRE(drawingOf(session, made.doc)["views"][1]["name"] == "ORTHO@3");

  const Json before = drawingOf(session, made.doc);
  const auto refused = [&](const std::string& method, Json params, const std::string& message) {
    params["doc"] = made.doc;
    REQUIRE(call(session, method, params)["error"] == message);
    REQUIRE(drawingOf(session, made.doc) == before);
  };
  const std::string far = "the distance of a projected view from its parent is a number above 0 and at most 10000";
  refused("drawingView.add", {{"type", "projected"}, {"parent", front}, {"origin", {20150.0, 150.0}}}, far);
  refused("drawingView.update", {{"id", right}, {"origin", {20150.0, 150.0}}}, far);
  refused("drawingView.update", {{"id", right}, {"parent", 9}}, "a projected view keeps its parent: make another one");
  const std::string scale = "a scale is a number from 0.0001 to 10000, or a ratio such as \"1:2\"";
  refused("sheet.update", {{"id", made.sheet}, {"scale", 1e300}}, scale);
  refused("sheet.update", {{"id", made.sheet}, {"scale", "1:100000"}}, scale);
  refused("sheet.update", {{"id", made.sheet}, {"size", {{"width", 500.0}, {"height", 250.0}}}, {"orientation", "portrait"}},
          "a sheet of custom size has no orientation: its width and height say it");
  REQUIRE(call(session, "drawing.create", {{"part", made.part}, {"name", " "}})["error"] == "the name of a drawing has 1 to 128 characters");
  REQUIRE(call(session, "drawing.create", {{"part", made.part}, {"name", 5}})["error"] == "the name of a drawing is a string");
}

namespace {

std::string sheetNumber(Session& session, std::uint32_t doc, std::uint32_t sheet) {
  const Json block = call(session, "drawing.titleBlock", {{"doc", doc}, {"sheet", sheet}});
  REQUIRE(errorOf(block).empty());
  for (const Json& field : block["fields"]) {
    if (field["key"] == "sheet") {
      return field["value"].get<std::string>();
    }
  }
  return "";
}

Json stored(const Json& drawing, const char* list, std::uint32_t id) {
  for (const Json& each : drawing[list]) {
    if (each["id"] == id) {
      return each;
    }
  }
  return {};
}

}  // namespace

TEST_CASE("a view moves to another sheet with what is drawn in it; the views made from it stay where they are") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  const auto second = call(session, "sheet.add", {{"doc", made.doc}, {"name", "Details"}})["id"].get<std::uint32_t>();
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {100.0, 150.0}}});
  const std::uint32_t right = addView(session, made.doc, {{"type", "projected"}, {"parent", front}, {"side", "right"}, {"distance", 120.0}});
  const std::uint32_t cut = addView(session, made.doc, {{"type", "section"}, {"parent", front}, {"side", "above"}, {"distance", 90.0}, {"line", {{"points", {{0.0, 10.0}}}}}});
  const std::uint32_t detail = addView(session, made.doc, {{"type", "detail"}, {"parent", front}, {"center", {50.0, 10.0}}, {"radius", 10.0}, {"origin", {330.0, 60.0}}});
  REQUIRE(errorOf(call(session, "drawingAnnotation.add", {{"doc", made.doc}, {"kind", "note"}, {"view", front}, {"origin", {100.0, 120.0}}, {"text", "IN FRONT"}})).empty());
  REQUIRE(errorOf(call(session, "drawingAnnotation.add", {{"doc", made.doc}, {"kind", "note"}, {"sheet", made.sheet}, {"origin", {20.0, 20.0}}, {"text", "ON SHEET"}})).empty());
  const Json beforeRight = curves(session, made.doc, right)["bounds"];
  const Json beforeCut = curves(session, made.doc, cut)["bounds"];
  const Json beforeFront = curves(session, made.doc, front)["bounds"];
  const double cutArea = curves(session, made.doc, cut)["regions"][0]["area"].get<double>();
  CHECK_THAT(cutArea, WithinAbs(100.0 * 60.0, 1e-6));

  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", front}, {"sheet", second}})).empty());
  const Json moved = drawingOf(session, made.doc);
  CHECK(stored(moved, "views", front)["sheet"] == second);
  CHECK(stored(moved, "views", front)["origin"] == Json::array({100.0, 150.0}));
  // The children stay on the first sheet, where they were, placed by their own origin while apart.
  CHECK(stored(moved, "views", right)["sheet"] == made.sheet);
  CHECK(stored(moved, "views", right)["origin"] == Json::array({220.0, 150.0}));
  CHECK(stored(moved, "views", cut)["sheet"] == made.sheet);
  CHECK(stored(moved, "views", cut)["origin"] == Json::array({100.0, 240.0}));
  CHECK(stored(moved, "views", detail)["sheet"] == made.sheet);
  CHECK(curves(session, made.doc, front)["sheet"] == second);
  CHECK(curves(session, made.doc, front)["bounds"] == beforeFront);
  CHECK(curves(session, made.doc, right)["sheet"] == made.sheet);
  CHECK(curves(session, made.doc, right)["bounds"] == beforeRight);
  CHECK(curves(session, made.doc, cut)["bounds"] == beforeCut);
  CHECK(curves(session, made.doc, detail)["sheet"] == made.sheet);
  CHECK_THAT(curves(session, made.doc, cut)["regions"][0]["area"].get<double>(), WithinAbs(cutArea, 1e-9));
  // The annotation in the view goes with it; the one on the sheet stays.
  const Json onSecond = call(session, "drawingAnnotation.list", {{"doc", made.doc}, {"sheet", second}})["annotations"];
  REQUIRE(onSecond.size() == 1);
  CHECK(onSecond[0]["text"] == "IN FRONT");
  CHECK(onSecond[0]["sheet"] == second);
  const Json onFirst = call(session, "drawingAnnotation.list", {{"doc", made.doc}, {"sheet", made.sheet}})["annotations"];
  REQUIRE(onFirst.size() == 1);
  CHECK(onFirst[0]["text"] == "ON SHEET");

  // A child apart moves freely on its sheet; the parent moved there does not move it.
  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", right}, {"origin", {250.0, 80.0}}})).empty());
  CHECK(stored(drawingOf(session, made.doc), "views", right)["origin"] == Json::array({250.0, 80.0}));
  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", front}, {"origin", {120.0, 150.0}}})).empty());
  CHECK(curves(session, made.doc, right)["origin"] == Json::array({250.0, 80.0}));

  // Saved and opened again as it is.
  const Json before = drawingOf(session, made.doc);
  const Json saved = call(session, "doc.save", {{"doc", made.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  const auto doc = opened["doc"].get<std::uint32_t>();
  CHECK(drawingOf(other, doc) == before);
  CHECK(curves(other, doc, right)["origin"] == Json::array({250.0, 80.0}));
  // A child apart from its parent without an origin of its own is not a drawing this engine writes.
  Json broken = Json::parse(saved["content"].get<std::string>());
  broken["parts"][0]["content"]["drawing"]["views"][1].erase("origin");
  CHECK(call(other, "doc.load", {{"content", broken.dump()}})["error"] == "the drawing of this file cannot be read");

  // Moved back beside its parent, the projected view is aligned with it again at its distance.
  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", right}, {"sheet", second}})).empty());
  CHECK_FALSE(stored(drawingOf(session, made.doc), "views", right).contains("origin"));
  CHECK(curves(session, made.doc, right)["origin"] == Json::array({240.0, 150.0}));

  // Each move is one step of undo.
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", made.doc}})).empty());
  CHECK(drawingOf(session, made.doc) == before);
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", made.doc}})).empty());
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", made.doc}})).empty());
  CHECK(drawingOf(session, made.doc) == moved);
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", made.doc}})).empty());
  CHECK(stored(drawingOf(session, made.doc), "views", front)["sheet"] == made.sheet);
  CHECK_FALSE(stored(drawingOf(session, made.doc), "views", right).contains("origin"));
}

TEST_CASE("a view is refused a sheet that does not exist or one that would change the angle its child was projected in") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  const auto third = call(session, "sheet.add", {{"doc", made.doc}, {"projection", "third"}})["id"].get<std::uint32_t>();
  const auto first = call(session, "sheet.add", {{"doc", made.doc}})["id"].get<std::uint32_t>();
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {100.0, 150.0}}});
  const std::uint32_t right = addView(session, made.doc, {{"type", "projected"}, {"parent", front}, {"side", "right"}, {"distance", 120.0}});
  const Json before = drawingOf(session, made.doc);
  CHECK(call(session, "drawingView.update", {{"doc", made.doc}, {"id", front}, {"sheet", 9}})["error"] == "the drawing has no sheet 9");
  CHECK(call(session, "drawingView.update", {{"doc", made.doc}, {"id", right}, {"sheet", third}})["error"] ==
        "the sheets of ORTHO@2 and of its parent FRONT@1 would differ in projection angle: a projected or section view keeps the angle it was projected in");
  CHECK(drawingOf(session, made.doc) == before);
  // Apart from its parent, a projected view holds the projection angle of both sheets.
  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", right}, {"sheet", first}})).empty());
  CHECK(errorOf(call(session, "sheet.update", {{"doc", made.doc}, {"id", made.sheet}, {"projection", "third"}})).find("projected view") != std::string::npos);
  CHECK(errorOf(call(session, "sheet.update", {{"doc", made.doc}, {"id", first}, {"projection", "third"}})).find("projected view") != std::string::npos);
  // A detail view and its parent may be on sheets of any angle.
  const std::uint32_t detail = addView(session, made.doc, {{"type", "detail"}, {"parent", front}, {"center", {50.0, 10.0}}, {"radius", 10.0}, {"origin", {330.0, 60.0}}});
  CHECK(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", detail}, {"sheet", third}, {"origin", {100.0, 100.0}}})).empty());
  CHECK(curves(session, made.doc, detail)["sheet"] == third);
}

TEST_CASE("sheets are reordered, the title block numbering and its undo following") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  const auto b = call(session, "sheet.add", {{"doc", made.doc}, {"name", "B"}})["id"].get<std::uint32_t>();
  const auto c = call(session, "sheet.add", {{"doc", made.doc}, {"name", "C"}})["id"].get<std::uint32_t>();
  CHECK(sheetNumber(session, made.doc, c) == "3/3");
  REQUIRE(errorOf(call(session, "sheet.move", {{"doc", made.doc}, {"id", c}, {"to", 0}})).empty());
  const Json order = drawingOf(session, made.doc)["sheets"];
  CHECK(order[0]["id"] == c);
  CHECK(order[1]["id"] == made.sheet);
  CHECK(order[2]["id"] == b);
  CHECK(sheetNumber(session, made.doc, c) == "1/3");
  CHECK(sheetNumber(session, made.doc, made.sheet) == "2/3");
  CHECK(sheetNumber(session, made.doc, b) == "3/3");
  // A move to where it is changes nothing and makes no step of undo.
  REQUIRE(errorOf(call(session, "sheet.move", {{"doc", made.doc}, {"id", c}, {"to", 0}})).empty());
  CHECK(call(session, "sheet.move", {{"doc", made.doc}, {"id", c}, {"to", 3}})["error"] == "a sheet moves to a place from 0 to 2");
  CHECK(call(session, "sheet.move", {{"doc", made.doc}, {"id", c}, {"to", -1}})["error"] == "a sheet moves to a place from 0 to 2");
  CHECK(call(session, "sheet.move", {{"doc", made.doc}, {"id", c}})["error"] == "a sheet moves to a place from 0 to 2");
  CHECK(call(session, "sheet.move", {{"doc", made.doc}, {"id", 7}, {"to", 0}})["error"] == "the drawing has no sheet 7");
  CHECK(call(session, "sheet.move", {{"doc", made.doc}, {"id", c}, {"to", 1}, {"name", "X"}})["error"] == "sheet.move has no name");

  const Json saved = call(session, "doc.save", {{"doc", made.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  CHECK(drawingOf(other, opened["doc"].get<std::uint32_t>())["sheets"] == order);
  CHECK(sheetNumber(other, opened["doc"].get<std::uint32_t>(), c) == "1/3");

  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", made.doc}})).empty());
  CHECK(drawingOf(session, made.doc)["sheets"][2]["id"] == c);
  CHECK(sheetNumber(session, made.doc, c) == "3/3");
}

TEST_CASE("a sheet removed takes its views as a view removed would: their projected views elsewhere become base views, their section and detail views go") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  const auto second = call(session, "sheet.add", {{"doc", made.doc}})["id"].get<std::uint32_t>();
  const auto third = call(session, "sheet.add", {{"doc", made.doc}})["id"].get<std::uint32_t>();
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {100.0, 150.0}}});
  const std::uint32_t right = addView(session, made.doc, {{"type", "projected"}, {"parent", front}, {"side", "right"}, {"distance", 120.0}});
  const std::uint32_t cut = addView(session, made.doc, {{"type", "section"}, {"parent", front}, {"side", "above"}, {"distance", 90.0}, {"line", {{"points", {{0.0, 10.0}}}}}});
  const std::uint32_t detail = addView(session, made.doc, {{"type", "detail"}, {"parent", front}, {"center", {50.0, 10.0}}, {"radius", 10.0}, {"origin", {330.0, 60.0}}});
  const std::uint32_t lone = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "top"}, {"origin", {300.0, 200.0}}});
  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", detail}, {"sheet", third}})).empty());
  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", front}, {"sheet", second}})).empty());
  const Json rightBounds = curves(session, made.doc, right)["bounds"];

  REQUIRE(errorOf(call(session, "sheet.remove", {{"doc", made.doc}, {"id", second}})).empty());
  const Json state = call(session, "doc.state", {{"doc", made.doc}});
  REQUIRE(errorOf(state).empty());
  const Json& views = state["drawing"]["views"];
  REQUIRE(views.size() == 2);
  CHECK(views[0]["id"] == right);
  CHECK(views[0]["type"] == "base");
  CHECK(views[0]["sheet"] == made.sheet);
  CHECK(views[0]["origin"] == Json::array({220.0, 150.0}));
  CHECK_FALSE(views[0].contains("parent"));
  CHECK(views[1]["id"] == lone);
  CHECK(curves(session, made.doc, right)["bounds"] == rightBounds);
  CHECK(errorOf(call(session, "drawingView.curves", {{"doc", made.doc}, {"id", cut}})).find("no view") != std::string::npos);
  CHECK(errorOf(call(session, "drawingView.curves", {{"doc", made.doc}, {"id", detail}})).find("no view") != std::string::npos);
  const Json saved = call(session, "doc.save", {{"doc", made.doc}});
  Session other{"test"};
  REQUIRE(errorOf(call(other, "doc.load", {{"content", saved["content"]}})).empty());
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", made.doc}})).empty());
  CHECK(drawingOf(session, made.doc)["views"].size() == 5);
}

TEST_CASE("a view moved to a sheet of another scale keeps its scale, and so do the views left behind") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  const auto half = call(session, "sheet.add", {{"doc", made.doc}, {"scale", "1:2"}})["id"].get<std::uint32_t>();
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {100.0, 150.0}}});
  const std::uint32_t right = addView(session, made.doc, {{"type", "projected"}, {"parent", front}, {"side", "right"}, {"distance", 120.0}});
  const Json frontBounds = curves(session, made.doc, front)["bounds"];
  const Json rightBounds = curves(session, made.doc, right)["bounds"];
  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", front}, {"sheet", half}})).empty());
  CHECK(stored(drawingOf(session, made.doc), "views", front)["scale"] == 1.0);
  CHECK(curves(session, made.doc, front)["scale"] == 1.0);
  CHECK(curves(session, made.doc, front)["bounds"] == frontBounds);
  CHECK(curves(session, made.doc, right)["bounds"] == rightBounds);
  CHECK_THAT(curves(session, made.doc, front)["bounds"]["max"][0].get<double>() - curves(session, made.doc, front)["bounds"]["min"][0].get<double>(), WithinAbs(100.0, 1e-6));
}

TEST_CASE("the projection angle refuses the parent moved away from its child, along a chain, and a file that holds such a pair") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  const auto third = call(session, "sheet.add", {{"doc", made.doc}, {"projection", "third"}})["id"].get<std::uint32_t>();
  const auto first = call(session, "sheet.add", {{"doc", made.doc}})["id"].get<std::uint32_t>();
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {100.0, 150.0}}});
  const std::uint32_t right = addView(session, made.doc, {{"type", "projected"}, {"parent", front}, {"side", "right"}, {"distance", 120.0}});
  const std::uint32_t further = addView(session, made.doc, {{"type", "projected"}, {"parent", right}, {"side", "right"}, {"distance", 80.0}});
  CHECK(call(session, "drawingView.update", {{"doc", made.doc}, {"id", front}, {"sheet", third}})["error"] ==
        "the sheets of ORTHO@2 and of its parent FRONT@1 would differ in projection angle: a projected or section view keeps the angle it was projected in");
  // The middle of the chain to a sheet of the same angle; its parent, then, cannot go to a third angle sheet.
  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", right}, {"sheet", first}})).empty());
  CHECK(stored(drawingOf(session, made.doc), "views", further)["sheet"] == made.sheet);
  CHECK(stored(drawingOf(session, made.doc), "views", further).contains("origin"));
  CHECK(call(session, "drawingView.update", {{"doc", made.doc}, {"id", front}, {"sheet", third}})["error"] ==
        "the sheets of ORTHO@2 and of its parent FRONT@1 would differ in projection angle: a projected or section view keeps the angle it was projected in");
  CHECK(call(session, "drawingView.update", {{"doc", made.doc}, {"id", right}, {"sheet", third}})["error"] ==
        "the sheets of ORTHO@2 and of its parent FRONT@1 would differ in projection angle: a projected or section view keeps the angle it was projected in");
  // A file whose view apart lies on a sheet of another angle than its parent is refused.
  const Json saved = call(session, "doc.save", {{"doc", made.doc}});
  Json broken = Json::parse(saved["content"].get<std::string>());
  broken["parts"][0]["content"]["drawing"]["sheets"][2]["projection"] = "third";
  Session other{"test"};
  CHECK(call(other, "doc.load", {{"content", broken.dump()}})["error"] == "the drawing of this file cannot be read");
  REQUIRE(errorOf(call(other, "doc.load", {{"content", saved["content"]}})).empty());
}

namespace {

// The texts of the items of a view, in their order, with where each is.
std::vector<std::pair<std::string, std::array<double, 2>>> textsOf(const Json& laid) {
  std::vector<std::pair<std::string, std::array<double, 2>>> out;
  for (const Json& item : laid["items"]) {
    if (item["kind"] == "text") {
      out.emplace_back(item["text"].get<std::string>(), item["at"].get<std::array<double, 2>>());
    }
  }
  return out;
}

std::vector<std::string> wordsOf(const Json& laid) {
  std::vector<std::string> out;
  for (const auto& [text, at] : textsOf(laid)) {
    out.push_back(text);
  }
  return out;
}

}  // namespace

TEST_CASE("a section or detail view apart from its parent gives the sheet and zone of its cut, and the parent those of the view") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  const auto second = call(session, "sheet.add", {{"doc", made.doc}, {"name", "Details"}})["id"].get<std::uint32_t>();
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {100.0, 150.0}}});
  const std::uint32_t cut = addView(session, made.doc, {{"type", "section"}, {"parent", front}, {"side", "above"}, {"distance", 90.0}, {"line", {{"points", {{0.0, 10.0}}}}}});
  const std::uint32_t detail = addView(session, made.doc, {{"type", "detail"}, {"parent", front}, {"center", {50.0, 10.0}}, {"radius", 10.0}, {"origin", {330.0, 60.0}}});
  const auto update = [&](Json params) {
    params["doc"] = made.doc;
    REQUIRE(errorOf(call(session, "drawingView.update", params)).empty());
  };
  // On the sheet of their parent, no reference.
  CHECK(wordsOf(curves(session, made.doc, cut)) == std::vector<std::string>{"SECTION A-A"});
  CHECK(wordsOf(curves(session, made.doc, front)) == std::vector<std::string>{"A", "A", "B"});

  // A3 zones of 50 from the axes: columns 15, 60, 110, 160, 210... rows 292, 248.5, 198.5, 148.5... The
  // block has its origin at a corner, so its views lie up and right of where the origin falls. The
  // section line through y 10 of the front view, drawn across x 0 to 100, has its middle at (150, 160)
  // on Sheet 1, zone C3 (its clicked point, x 0, would give C2); the section view, kept with its origin
  // at (100, 240) on Sheet 2, shows the block's 100 x 60 from that corner, its bounds centred on
  // (150, 210), zone B3 (its origin is in B2).
  update({{"id", cut}, {"sheet", second}});
  requireBounds(curves(session, made.doc, cut), {100.0, 180.0}, {200.0, 240.0});
  const auto label = textsOf(curves(session, made.doc, cut));
  REQUIRE(label.size() == 2);
  CHECK(label[0].first == "SECTION A-A");
  CHECK(label[1].first == "SHEET 1 ZONE C3");
  CHECK_THAT(label[1].second[0], WithinAbs(label[0].second[0], 1e-9));
  CHECK_THAT(label[0].second[1] - label[1].second[1], WithinAbs(8.0, 1e-9));
  // Each arrow on the parent carries its letter and, beside it on the side away from the section line
  // (at y 160), where the view is, at 3.5: centres 5.25 apart, running from the letter over the parent.
  const Json parent = curves(session, made.doc, front);
  const auto marks = textsOf(parent);
  REQUIRE(marks.size() == 5);
  std::vector<std::string> anchors;
  for (const Json& item : parent["items"]) {
    if (item["kind"] == "text" && item["text"] != "A" && item["text"] != "B") {
      CHECK(item["height"] == 3.5);
      anchors.push_back(item.value("anchor", "start"));
    }
  }
  // Outward, away from the view: the left one ends at its letter, the right one starts at its letter.
  CHECK(anchors == std::vector<std::string>{"end", "start"});
  for (std::size_t k : {0U, 2U}) {
    CHECK(marks[k].first == "A");
    CHECK(marks[k + 1].first == "SHEET 2 ZONE B3");
    const double letter = marks[k].second[1] + 2.5;
    const double reference = marks[k + 1].second[1] + 1.75;
    CHECK_THAT(std::abs(reference - letter), WithinAbs(5.25, 1e-9));
    CHECK(std::abs(reference - 160.0) > std::abs(letter - 160.0));
    CHECK_THAT(std::abs(marks[k + 1].second[0] - marks[k].second[0]), WithinAbs(2.0, 1e-9));
  }
  CHECK(marks[1].second[0] < marks[3].second[0]);

  // The detail view, its boundary centred on (150, 160) of Sheet 1 (C3), its centre at (330, 60) of Sheet 2 (E7).
  update({{"id", detail}, {"sheet", second}});
  CHECK(wordsOf(curves(session, made.doc, detail)) == std::vector<std::string>{"DETAIL B (2:1)", "SHEET 1 ZONE C3"});
  CHECK(wordsOf(curves(session, made.doc, front)) == std::vector<std::string>{"A", "SHEET 2 ZONE B3", "A", "SHEET 2 ZONE B3", "B", "SHEET 2 ZONE E7"});

  // A view moved on its sheet takes its zone along: the section view to (300, 100), its centre at (350, 70), zone E7.
  update({{"id", cut}, {"origin", {300.0, 100.0}}});
  CHECK(wordsOf(curves(session, made.doc, front))[1] == "SHEET 2 ZONE E7");

  // The sheets reordered, the numbers follow.
  REQUIRE(errorOf(call(session, "sheet.move", {{"doc", made.doc}, {"id", second}, {"to", 0}})).empty());
  CHECK(wordsOf(curves(session, made.doc, cut)) == std::vector<std::string>{"SECTION A-A", "SHEET 2 ZONE C3"});
  CHECK(wordsOf(curves(session, made.doc, front))[1] == "SHEET 1 ZONE E7");
  // With its view label hidden, the reference is drawn all the same.
  update({{"id", cut}, {"options", {{"label", false}}}});
  CHECK(wordsOf(curves(session, made.doc, cut)) == std::vector<std::string>{"SHEET 2 ZONE C3"});
  update({{"id", cut}, {"options", {{"label", true}}}});
  // A French drawing writes FEUILLE.
  REQUIRE(errorOf(call(session, "drawing.updateTitleBlock", {{"doc", made.doc}, {"fields", {{"language", "fr"}}}})).empty());
  CHECK(wordsOf(curves(session, made.doc, cut)) == std::vector<std::string>{"COUPE A-A", "FEUILLE 2 ZONE C3"});
  CHECK(wordsOf(curves(session, made.doc, front))[1] == "FEUILLE 1 ZONE E7");
  REQUIRE(errorOf(call(session, "drawing.updateTitleBlock", {{"doc", made.doc}, {"fields", {{"language", "en"}}}})).empty());
  // A sheet renamed keeps its number.
  REQUIRE(errorOf(call(session, "sheet.update", {{"doc", made.doc}, {"id", made.sheet}, {"name", "Main"}})).empty());
  CHECK(wordsOf(curves(session, made.doc, cut))[1] == "SHEET 2 ZONE C3");

  // Zones off on the sheet of the parent: the sheet alone there; the parent still gives the zone on the other sheet.
  REQUIRE(errorOf(call(session, "sheet.update", {{"doc", made.doc}, {"id", made.sheet}, {"borders", {{"zones", false}}}})).empty());
  CHECK(wordsOf(curves(session, made.doc, cut)) == std::vector<std::string>{"SECTION A-A", "SHEET 2"});
  CHECK(wordsOf(curves(session, made.doc, front))[1] == "SHEET 1 ZONE E7");

  // Reference to Show, per view: sheet, zone or none, for its label and the marks on its parent.
  update({{"id", cut}, {"reference", "sheet"}});
  CHECK(stored(drawingOf(session, made.doc), "views", cut)["reference"] == "sheet");
  CHECK(wordsOf(curves(session, made.doc, front))[1] == "SHEET 1");
  update({{"id", cut}, {"reference", "zone"}});
  CHECK(wordsOf(curves(session, made.doc, front))[1] == "ZONE E7");
  CHECK(wordsOf(curves(session, made.doc, cut)) == std::vector<std::string>{"SECTION A-A"});
  update({{"id", detail}, {"reference", "none"}});
  CHECK(wordsOf(curves(session, made.doc, detail)) == std::vector<std::string>{"DETAIL B (2:1)"});
  CHECK(wordsOf(curves(session, made.doc, front)).back() == "B");
  update({{"id", detail}, {"reference", "sheetAndZone"}});
  CHECK_FALSE(stored(drawingOf(session, made.doc), "views", detail).contains("reference"));
  CHECK(call(session, "drawingView.update", {{"doc", made.doc}, {"id", cut}, {"reference", "page"}})["error"] == "the reference of a view is sheetAndZone, sheet, zone or none");
  CHECK(call(session, "drawingView.update", {{"doc", made.doc}, {"id", front}, {"reference", "sheet"}})["error"].get<std::string>().starts_with("a base view has no reference"));

  // Saved and opened again with its reference; back on the sheet of its parent, no reference.
  const Json saved = call(session, "doc.save", {{"doc", made.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  CHECK(wordsOf(curves(other, opened["doc"].get<std::uint32_t>(), front))[1] == "ZONE E7");
  update({{"id", cut}, {"sheet", made.sheet}});
  CHECK(wordsOf(curves(session, made.doc, cut)) == std::vector<std::string>{"SECTION A-A"});
}

TEST_CASE("a view copied to its sheet or another becomes an independent base view with what is drawn in it") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  const auto second = call(session, "sheet.add", {{"doc", made.doc}, {"name", "Details"}, {"scale", 0.5}})["id"].get<std::uint32_t>();
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {100.0, 150.0}}});
  const std::uint32_t right = addView(session, made.doc, {{"type", "projected"}, {"parent", front}, {"side", "right"}, {"distance", 120.0}});
  const std::uint32_t cut = addView(session, made.doc, {{"type", "section"}, {"parent", front}, {"side", "above"}, {"distance", 90.0}, {"line", {{"points", {{0.0, 10.0}}}}}});
  const std::uint32_t detail = addView(session, made.doc, {{"type", "detail"}, {"parent", front}, {"center", {50.0, 10.0}}, {"radius", 10.0}, {"origin", {330.0, 60.0}}});
  REQUIRE(errorOf(call(session, "drawingAnnotation.add", {{"doc", made.doc}, {"kind", "note"}, {"view", front}, {"origin", {100.0, 120.0}}, {"text", "IN FRONT"}})).empty());
  const Json before = drawingOf(session, made.doc);
  const auto copy = [&](Json params) {
    params["doc"] = made.doc;
    const Json result = call(session, "drawingView.copy", params);
    INFO(result.dump());
    REQUIRE(errorOf(result).empty());
    return result["id"].get<std::uint32_t>();
  };

  // To another sheet of another scale: at the same place, keeping its scale, with its note.
  const std::uint32_t far = copy({{"id", front}, {"sheet", second}});
  const Json copied = stored(drawingOf(session, made.doc), "views", far);
  CHECK(copied["type"] == "base");
  CHECK(copied["sheet"] == second);
  CHECK(copied["name"] == "FRONT@5");
  CHECK(copied["orientation"] == stored(before, "views", front)["orientation"]);
  CHECK(copied["scale"] == 1.0);
  CHECK(copied["origin"] == Json::array({100.0, 150.0}));
  CHECK(curves(session, made.doc, far)["bounds"] == curves(session, made.doc, front)["bounds"]);
  CHECK_THAT(visibleLength(curves(session, made.doc, far)), WithinAbs(visibleLength(curves(session, made.doc, front)), 1e-9));
  const Json notes = call(session, "drawingAnnotation.list", {{"doc", made.doc}, {"sheet", second}})["annotations"];
  REQUIRE(notes.size() == 1);
  CHECK(notes[0]["text"] == "IN FRONT");
  CHECK(notes[0]["origin"] == call(session, "drawingAnnotation.list", {{"doc", made.doc}, {"sheet", made.sheet}})["annotations"][0]["origin"]);
  // The section line stays on the original: the copy carries no mark of the views made from it.
  CHECK(wordsOf(curves(session, made.doc, far)).empty());

  // A projected view copied on its sheet, by a point: a base view seen as it was, at the scale it had.
  const std::uint32_t loose = copy({{"id", right}, {"origin", {300.0, 60.0}}, {"name", "SIDE COPY"}});
  const Json side = stored(drawingOf(session, made.doc), "views", loose);
  const Json sideFrame = curves(session, made.doc, right);
  CHECK(side["type"] == "base");
  CHECK_FALSE(side.contains("parent"));
  CHECK(side["name"] == "SIDE COPY");
  // Of the scale of its sheet, it follows the sheet as a base view does.
  CHECK_FALSE(side.contains("scale"));
  CHECK(side["sheet"] == made.sheet);
  const Json laid = curves(session, made.doc, loose);
  for (int axis = 0; axis < 2; ++axis) {
    const double shift = axis == 0 ? 300.0 - 220.0 : 60.0 - 150.0;
    CHECK_THAT(laid["bounds"]["min"][axis].get<double>(), WithinAbs(sideFrame["bounds"]["min"][axis].get<double>() + shift, 1e-6));
    CHECK_THAT(laid["bounds"]["max"][axis].get<double>(), WithinAbs(sideFrame["bounds"]["max"][axis].get<double>() + shift, 1e-6));
  }
  // It moves freely, as a base view: its parent moved does not take it along.
  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", front}, {"origin", {110.0, 150.0}}})).empty());
  CHECK(curves(session, made.doc, loose)["origin"] == Json::array({300.0, 60.0}));

  // Section and detail views are not copied alone; a name taken and an unknown field are refused.
  CHECK(call(session, "drawingView.copy", {{"doc", made.doc}, {"id", cut}})["error"] ==
        "a section view is not copied alone: it shows the cut drawn on its parent. Copy the parent view, then add a section view to the copy");
  CHECK(call(session, "drawingView.copy", {{"doc", made.doc}, {"id", detail}, {"sheet", second}})["error"] ==
        "a detail view is not copied alone: it shows the boundary drawn on its parent. Copy the parent view, then add a detail view to the copy");
  CHECK(call(session, "drawingView.copy", {{"doc", made.doc}, {"id", front}, {"name", "SIDE COPY"}})["error"] == "the drawing already has a view named \"SIDE COPY\"");
  CHECK(call(session, "drawingView.copy", {{"doc", made.doc}, {"id", front}, {"scale", 2.0}})["error"].get<std::string>().starts_with("a copy of a view has no scale"));
  CHECK(call(session, "drawingView.copy", {{"doc", made.doc}, {"id", front}, {"sheet", 9}})["error"] == "the drawing has no sheet 9");

  // Saved and opened again as it is; each copy is one step of undo.
  const Json after = drawingOf(session, made.doc);
  const Json saved = call(session, "doc.save", {{"doc", made.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  CHECK(drawingOf(other, opened["doc"].get<std::uint32_t>()) == after);
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", made.doc}})).empty());
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", made.doc}})).empty());
  CHECK(stored(drawingOf(session, made.doc), "views", loose).is_null());
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", made.doc}})).empty());
  CHECK(drawingOf(session, made.doc) == before);
  REQUIRE(errorOf(call(session, "doc.redo", {{"doc", made.doc}})).empty());
  CHECK(stored(drawingOf(session, made.doc), "views", far)["sheet"] == second);
}

TEST_CASE("a delayed view copied keeps what the original keeps, under a stamp of its own") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {100.0, 150.0}}, {"options", {{"autoUpdate", false}}}});
  const double length = visibleLength(curves(session, made.doc, front));
  // The part grows; the delayed view keeps the block it showed.
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", made.part}, {"id", 1}, {"params", {{"dx", 140.0}, {"dy", 60.0}, {"dz", 20.0}}}})).empty());
  CHECK_THAT(visibleLength(curves(session, made.doc, front)), WithinAbs(length, 1e-9));
  const Json result = call(session, "drawingView.copy", {{"doc", made.doc}, {"id", front}, {"origin", {250.0, 150.0}}});
  REQUIRE(errorOf(result).empty());
  const auto copy = result["id"].get<std::uint32_t>();
  const Json drawing = drawingOf(session, made.doc);
  CHECK(stored(drawing, "views", copy)["updated"] != stored(drawing, "views", front)["updated"]);
  CHECK_THAT(visibleLength(curves(session, made.doc, copy)), WithinAbs(length, 1e-9));
  const Json late = call(session, "drawing.outOfDate", {{"doc", made.doc}});
  CHECK(late["views"] == Json::array({front, copy}));
  // Its kept bodies are written while a step names them: undone, the redo step does; a new change drops it.
  const auto keptViews = [&] {
    const Json saved = call(session, "session.save", {{"history", true}});
    for (const Json& entry : saved["documents"]) {
      if (entry["doc"] == made.doc) {
        return Json::parse(entry["content"].get<std::string>()).value("keptViews", Json()).value("views", Json::array()).size();
      }
    }
    return std::size_t{0};
  };
  CHECK(keptViews() == 2);
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", made.doc}})).empty());
  CHECK(keptViews() == 2);
  REQUIRE(errorOf(call(session, "sheet.update", {{"doc", made.doc}, {"id", made.sheet}, {"name", "Main"}})).empty());
  CHECK(keptViews() == 1);
  CHECK(stored(drawingOf(session, made.doc), "views", copy).is_null());
}

TEST_CASE("the default name of a copy is shortened to fit, and the drawing opens again") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  const std::string longest(128, 'X');
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {100.0, 150.0}}, {"name", longest}});
  const Json result = call(session, "drawingView.copy", {{"doc", made.doc}, {"id", front}, {"origin", {250.0, 150.0}}});
  REQUIRE(errorOf(result).empty());
  const std::string name = stored(drawingOf(session, made.doc), "views", result["id"].get<std::uint32_t>())["name"].get<std::string>();
  CHECK(name == std::string(117, 'X') + "@2");
  const Json saved = call(session, "doc.save", {{"doc", made.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  CHECK(drawingOf(other, opened["doc"].get<std::uint32_t>()) == drawingOf(session, made.doc));
}

TEST_CASE("a reference on the parent that would leave the frame runs back over the parent") {
  Session session{"test"};
  const Drawing made = blockDrawing(session);
  const auto second = call(session, "sheet.add", {{"doc", made.doc}, {"name", "Details"}})["id"].get<std::uint32_t>();
  // The front view's left edge at x 30: the section line starts at 26, its letter inside the frame (10), its reference too long for the room on its left.
  const std::uint32_t front = addView(session, made.doc, {{"sheet", made.sheet}, {"orientation", "front"}, {"origin", {30.0, 150.0}}});
  const std::uint32_t cut = addView(session, made.doc, {{"type", "section"}, {"parent", front}, {"side", "above"}, {"distance", 90.0}, {"line", {{"points", {{0.0, 10.0}}}}}});
  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", made.doc}, {"id", cut}, {"sheet", second}})).empty());
  std::vector<std::pair<std::string, double>> references;
  const Json parent = curves(session, made.doc, front);
  for (const Json& item : parent["items"]) {
    if (item["kind"] == "text" && item["text"].get<std::string>().starts_with("SHEET")) {
      references.emplace_back(item.value("anchor", "start"), item["at"][0].get<double>());
    }
  }
  REQUIRE(references.size() == 2);
  // Both run rightwards from their letter: the left one flipped inward, starting inside the frame.
  CHECK(references[0].first == "start");
  CHECK(references[0].second >= 20.0);
  CHECK(references[1].first == "start");
}
