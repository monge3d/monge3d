// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <cmath>
#include <cstdint>
#include <functional>
#include <span>
#include <string>

#include "assembly_support.hpp"

using namespace assembled;

namespace {

Json holeParams(double diameter) {
  return {{"points", {{{"type", "point"}, {"at", {50.0, 30.0, 20.0}}}}}, {"diameter", diameter}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}};
}

// A block 100 x 60 x 20 with a hole of 20 through it at (50, 30), feature 2; a top view at 1:2 whose origin is at
// (100, 150) on the sheet, so that the block spans x 100 to 150 and y 150 to 180, the hole a circle of 5 at (125, 165).
struct Holed {
  Session session{"test"};
  std::uint32_t part = 0;
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;
  std::uint32_t top = 0;
  Json left, right, bottom, hole;

  Holed() {
    part = blockPart(session, "holed", 100.0, 60.0, 20.0);
    REQUIRE(call(session, "feature.add", {{"doc", part}, {"type", "hole"}, {"params", holeParams(20.0)}})["id"] == 2);
    const Json created = call(session, "drawing.create", {{"part", part}, {"sheet", {{"scale", "1:2"}}}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    sheet = created["sheet"].get<std::uint32_t>();
    top = ok("drawingView.add", {{"sheet", sheet}, {"orientation", "top"}, {"origin", {100.0, 150.0}}})["id"].get<std::uint32_t>();
    const Json curves = ok("drawingView.curves", {{"id", top}});
    left = sourceWhere(curves, [](const Json& c) { return c["type"] == "line" && near(c["start"][0], 100.0) && near(c["end"][0], 100.0); });
    right = sourceWhere(curves, [](const Json& c) { return c["type"] == "line" && near(c["start"][0], 150.0) && near(c["end"][0], 150.0); });
    bottom = sourceWhere(curves, [](const Json& c) { return c["type"] == "line" && near(c["start"][1], 150.0) && near(c["end"][1], 150.0); });
    hole = sourceWhere(curves, [](const Json& c) { return c["type"] == "circle" && near(c["radius"], 5.0); });
  }

  static bool near(const Json& value, double expected) { return std::abs(value.get<double>() - expected) < 1e-6; }
  static Json sourceWhere(const Json& laid, const std::function<bool(const Json&)>& picks) {
    for (const Json& curve : laid["curves"]["visibleSharp"]) {
      if (picks(curve)) {
        return curve["source"];
      }
    }
    FAIL("no curve of the view is the one looked for");
    return {};
  }
  Json run(const std::string& method, Json params) {
    params["doc"] = doc;
    return call(session, method, params);
  }
  Json ok(const std::string& method, Json params) {
    Json result = run(method, std::move(params));
    INFO(method << " " << result.dump());
    REQUIRE(errorOf(result).empty());
    return result;
  }
  std::string refused(const std::string& method, Json params) {
    const Json before = drawing();
    const std::string error = errorOf(run(method, std::move(params)));
    REQUIRE(drawing() == before);
    return error;
  }
  Json drawing() { return call(session, "doc.state", {{"doc", doc}})["drawing"]; }
  Json dimensions() { return ok("drawingDimension.list", Json::object())["dimensions"]; }
  Json annotations() { return ok("drawingAnnotation.list", Json::object())["annotations"]; }
  void suppressHole(bool suppressed) { REQUIRE(errorOf(call(session, "feature.suppress", {{"doc", part}, {"id", 2}, {"suppressed", suppressed}})).empty()); }
  void undo() { REQUIRE(errorOf(call(session, "doc.undo", {{"doc", doc}})).empty()); }
  std::string svg() {
    protocol::Writer request;
    request.u32(doc);
    request.u32(sheet);
    request.u32(0);
    std::uint16_t status = 0;
    const auto response = exchange(session, std::move(request), protocol::Opcode::ExportDrawing, status);
    REQUIRE(status == 0);
    protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
    const auto bytes = reader.array<char>();
    return {bytes.begin(), bytes.end()};
  }
};

Json pick(const Json& source) { return {{"source", source}}; }
Json pick(const Json& source, const char* point) { return {{"source", source}, {"point", point}}; }

}  // namespace

TEST_CASE("a retained dimension reassociated to another object measures it, keeping its type, texts, tolerance and position") {
  Holed t;
  // From the left edge to the centre of the hole: 50, square to the edge.
  t.ok("drawingDimension.add", {{"view", t.top},
                                {"references", {pick(t.left), pick(t.hole, "center")}},
                                {"position", {112.0, 140.0}},
                                {"before", "2X"},
                                {"precision", 1},
                                {"tolerance", {{"type", "equalBilateral"}, {"upper", 0.1}}}});
  t.ok("drawingDimension.add", {{"view", t.top}, {"references", {pick(t.hole)}}, {"position", {140.0, 175.0}}, {"text", "THRU"}});
  const std::uint32_t frame = t.ok("drawingAnnotation.add", {{"kind", "featureControlFrame"},
                                                             {"attach", {{"dimension", 1}}},
                                                             {"characteristic", "position"},
                                                             {"tolerance", "0.1"},
                                                             {"zone", "diameter"}})["id"]
                                  .get<std::uint32_t>();
  REQUIRE(t.dimensions()[0]["type"] == "perpendicular");
  REQUIRE(Holed::near(t.dimensions()[0]["value"], 50.0));

  t.suppressHole(true);
  Json listed = t.dimensions();
  REQUIRE(listed[0]["state"] == "retained");
  REQUIRE(listed[1]["state"] == "retained");
  const Json before = t.drawing()["dimensions"][0];

  // Refusals change nothing: nothing new, the wrong count, a lost reference left lost, an object the type cannot measure.
  CHECK(t.refused("drawingDimension.reassociate", {{"id", 1}, {"references", {nullptr, nullptr}}}) == "a reassociation picks a new object for at least one reference");
  CHECK(t.refused("drawingDimension.reassociate", {{"id", 1}, {"references", {pick(t.right)}}}) ==
        "the references of a reassociation are as many as the dimension has, null for each one kept");
  CHECK(t.refused("drawingDimension.reassociate", {{"id", 1}, {"references", {pick(t.bottom), nullptr}}}) == "reference 2 is still lost: pick a new object for it");
  CHECK_FALSE(t.refused("drawingDimension.reassociate", {{"id", 2}, {"references", {pick(t.left)}}}).empty());
  CHECK_FALSE(t.refused("drawingDimension.reassociate", {{"id", 9}, {"references", {pick(t.left)}}}).empty());
  CHECK_FALSE(t.refused("drawingDimension.reassociate", {{"id", 1}, {"references", {nullptr, pick(t.right, "start")}}, {"text", "X"}}).empty());

  // The lost centre replaced by an end of the right edge: 100 from the left edge, up to date, the rest kept.
  t.ok("drawingDimension.reassociate", {{"id", 1}, {"references", {nullptr, pick(t.right, "start")}}});
  const Json after = t.drawing()["dimensions"][0];
  for (const char* key : {"id", "view", "type", "position", "before", "precision", "tolerance"}) {
    INFO(key);
    CHECK(after[key] == before[key]);
  }
  CHECK(after["references"][0] == before["references"][0]);
  CHECK(after["references"][1] == pick(t.right, "start"));
  listed = t.dimensions();
  CHECK(listed[0]["state"] == "upToDate");
  CHECK(Holed::near(listed[0]["value"], 100.0));
  CHECK(listed[0]["text"].get<std::string>().find("2X") != std::string::npos);
  CHECK(listed[0]["text"].get<std::string>().find("100 ±0.1") != std::string::npos);
  CHECK(listed[1]["state"] == "retained");

  // One step of undo, and kept through a save.
  const Json reassociated = t.drawing();
  t.undo();
  CHECK(t.drawing()["dimensions"][0] == before);
  REQUIRE(errorOf(call(t.session, "doc.redo", {{"doc", t.doc}})).empty());
  REQUIRE(t.drawing() == reassociated);
  const Json saved = call(t.session, "doc.save", {{"doc", t.doc}});
  REQUIRE(errorOf(saved).empty());
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  CHECK(call(other, "doc.state", {{"doc", opened["doc"]}})["drawing"] == reassociated);
  const Json reopened = call(other, "drawingDimension.list", {{"doc", opened["doc"]}})["dimensions"];
  CHECK(reopened[0]["state"] == "upToDate");
  CHECK(Holed::near(reopened[0]["value"], 100.0));
  // The frame attached to it is still attached, and up to date with it.
  const Json frames = call(other, "drawingAnnotation.list", {{"doc", opened["doc"]}})["annotations"];
  REQUIRE(frames.size() == 1);
  CHECK(frames[0]["id"] == frame);
  CHECK(frames[0]["attachedTo"] == 1);
  CHECK(frames[0]["state"] == "upToDate");
}

TEST_CASE("a retained annotation's leader or centre line reassociated; one of the wrong kind refused") {
  Holed t;
  const std::uint32_t note = t.ok("drawingAnnotation.add", {{"kind", "note"},
                                                            {"view", t.top},
                                                            {"origin", {170.0, 190.0}},
                                                            {"text", "BORE"},
                                                            {"leaders", {{{"reference", pick(t.hole)}, {"at", {130.0, 165.0}}}}}})["id"]
                                 .get<std::uint32_t>();
  const std::uint32_t mark = t.ok("drawingAnnotation.add", {{"kind", "centerMark"}, {"view", t.top}, {"references", {pick(t.hole)}}})["id"].get<std::uint32_t>();
  t.suppressHole(true);
  Json listed = t.annotations();
  REQUIRE(listed[0]["state"] == "retained");
  REQUIRE(listed[1]["state"] == "retained");
  const Json before = t.drawing()["annotations"][0];

  CHECK(t.refused("drawingAnnotation.reassociate", {{"id", note}, {"leaders", {{{"point", {140.0, 170.0}}}}}}) ==
        "leader 1 is reassociated to an object of its view: {reference, at}");
  CHECK(t.refused("drawingAnnotation.reassociate", {{"id", note}, {"references", {pick(t.left)}}}) == "a note has no references: its leaders are reassociated");
  // A centre mark marks a circle: a line is refused.
  CHECK_FALSE(t.refused("drawingAnnotation.reassociate", {{"id", mark}, {"references", {pick(t.left)}}}).empty());
  CHECK(t.refused("drawingAnnotation.reassociate", {{"id", mark}, {"leaders", {nullptr}}}) == "a centerMark has no leader: its references are reassociated");

  // The leader moved to the right edge, at 3/4 of its height: up to date, its text and origin kept.
  t.ok("drawingAnnotation.reassociate", {{"id", note}, {"leaders", {{{"reference", pick(t.right)}, {"at", {150.0, 172.5}}}}}});
  const Json after = t.drawing()["annotations"][0];
  CHECK(after["text"] == before["text"]);
  CHECK(after["origin"] == before["origin"]);
  CHECK(after["leaders"][0]["reference"] == pick(t.right));
  listed = t.annotations();
  CHECK(listed[0]["state"] == "upToDate");
  CHECK(Holed::near(listed[0]["leaders"][0]["end"][0], 150.0));
  CHECK(Holed::near(listed[0]["leaders"][0]["end"][1], 172.5));
  CHECK(listed[1]["state"] == "retained");
  t.undo();
  CHECK(t.drawing()["annotations"][0] == before);
}

TEST_CASE("Remove Retained Annotations deletes every retained dimension and annotation of a sheet in one step of undo") {
  Holed t;
  t.ok("drawingDimension.add", {{"view", t.top}, {"references", {pick(t.hole)}}, {"position", {140.0, 175.0}}});
  t.ok("drawingDimension.add", {{"view", t.top}, {"references", {pick(t.bottom)}}, {"position", {125.0, 140.0}}});
  t.ok("drawingAnnotation.add", {{"kind", "centerMark"}, {"view", t.top}, {"references", {pick(t.hole)}}});
  t.ok("drawingAnnotation.add", {{"kind", "note"}, {"sheet", t.sheet}, {"origin", {20.0, 20.0}}, {"text", "KEPT"}});
  // A frame attached to the retained dimension goes with it.
  t.ok("drawingAnnotation.add",
       {{"kind", "featureControlFrame"}, {"attach", {{"dimension", 1}}}, {"characteristic", "position"}, {"tolerance", "0.1"}, {"zone", "diameter"}});
  const Json nothingRetained = t.ok("drawing.removeRetained", Json::object());
  CHECK(nothingRetained == Json{{"dimensions", Json::array()}, {"annotations", Json::array()}});

  t.suppressHole(true);
  // Retained items are written in their retained colour in the exports, as on the sheet.
  const std::string svg = t.svg();
  CHECK(svg.find("#9333ea") != std::string::npos);
  // The texts of a retained dimension too, not only its lines.
  const std::size_t text = svg.find(">Ø20</text>");
  REQUIRE(text != std::string::npos);
  CHECK(svg.substr(svg.rfind("<text", text), text - svg.rfind("<text", text)).find("fill=\"#9333ea\"") != std::string::npos);

  const Json full = t.drawing();
  CHECK_FALSE(t.refused("drawing.removeRetained", {{"sheet", 99}}).empty());
  const Json removed = t.ok("drawing.removeRetained", {{"sheet", t.sheet}});
  CHECK(removed["dimensions"] == Json::array({1}));
  CHECK(removed["annotations"] == Json::array({1, 3}));
  const Json left = t.drawing();
  REQUIRE(left["dimensions"].size() == 1);
  CHECK(left["dimensions"][0]["id"] == 2);
  REQUIRE(left["annotations"].size() == 1);
  CHECK(left["annotations"][0]["text"] == "KEPT");
  CHECK(t.svg().find("#9333ea") == std::string::npos);
  t.undo();
  CHECK(t.drawing() == full);
}

TEST_CASE("a leader kept while still lost is refused; a crosshatch is reassociated by its boundary") {
  Holed t;
  const std::uint32_t note = t.ok("drawingAnnotation.add", {{"kind", "note"},
                                                            {"view", t.top},
                                                            {"origin", {170.0, 190.0}},
                                                            {"text", "BORES"},
                                                            {"leaders",
                                                             {{{"reference", pick(t.hole)}, {"at", {130.0, 165.0}}},
                                                              {{"reference", pick(t.hole)}, {"at", {120.0, 165.0}}}}}})["id"]
                                 .get<std::uint32_t>();
  const std::uint32_t hatch =
      t.ok("drawingAnnotation.add", {{"kind", "crosshatch"}, {"view", t.top}, {"boundary", {{"point", {105.0, 155.0}}}}})["id"].get<std::uint32_t>();
  t.suppressHole(true);
  CHECK(t.annotations()[0]["state"] == "retained");
  CHECK(t.refused("drawingAnnotation.reassociate", {{"id", note}, {"leaders", {{{"reference", pick(t.right)}, {"at", {150.0, 172.5}}}, nullptr}}}) ==
        "leader 2 is still lost: pick a new object for it");
  t.ok("drawingAnnotation.reassociate",
       {{"id", note}, {"leaders", {{{"reference", pick(t.right)}, {"at", {150.0, 172.5}}}, {{"reference", pick(t.bottom)}, {"at", {125.0, 150.0}}}}}});
  CHECK(t.annotations()[0]["state"] == "upToDate");

  // The hatch moves to the region a new point is in: the whole block, the hole gone.
  CHECK(t.refused("drawingAnnotation.reassociate", {{"id", hatch}, {"leaders", {nullptr}}}) ==
        "a crosshatch is reassociated by its boundary: a point inside a region, or the curves around it");
  const Json before = t.drawing()["annotations"][1];
  t.ok("drawingAnnotation.reassociate", {{"id", hatch}, {"boundary", {{"point", {145.0, 175.0}}}}});
  const Json after = t.drawing()["annotations"][1];
  CHECK(after["boundary"] != before["boundary"]);
  CHECK(after["pattern"] == before["pattern"]);
  CHECK(t.annotations()[1]["state"] == "upToDate");
}

TEST_CASE("a balloon reassociated to another component numbers its item, and is saved and opened again") {
  Session session{"test"};
  const auto base = blockPart(session, "base", 100.0, 60.0, 10.0);
  const auto pin = cylinderPart(session, "pin", 10.0, 30.0);
  const auto top = newPart(session, "top");
  addComponent(session, top, base);
  addComponent(session, top, pin, at(20.0, 30.0, 10.0));
  const Json created = call(session, "drawing.create", {{"part", top}});
  REQUIRE(errorOf(created).empty());
  const auto doc = created["doc"].get<std::uint32_t>();
  const auto sheet = created["sheet"].get<std::uint32_t>();
  const auto ok = [&](const std::string& method, Json params) {
    params["doc"] = doc;
    const Json result = call(session, method, params);
    INFO(method << " " << result.dump());
    REQUIRE(errorOf(result).empty());
    return result;
  };
  const auto view = ok("drawingView.add", {{"sheet", sheet}, {"orientation", "top"}, {"origin", {120.0, 180.0}}})["id"].get<std::uint32_t>();
  const Json seen = ok("drawingView.curves", {{"id", view}});
  const auto curveOf = [&](const Json& path) {
    for (const Json& curve : seen["curves"]["visibleSharp"]) {
      if (curve["source"].contains("occurrence") && curve["source"]["occurrence"] == path) {
        return curve;
      }
    }
    FAIL("no curve of " << path.dump());
    return Json();
  };
  ok("drawingAnnotation.add", {{"kind", "partsList"}, {"sheet", sheet}});
  const Json onBase = curveOf({1, 1});
  const Json onPin = curveOf({1, 2});
  const auto balloon = ok("drawingAnnotation.add", {{"kind", "balloon"},
                                                    {"view", view},
                                                    {"origin", {30.0, 150.0}},
                                                    {"leaders", {{{"reference", {{"source", onBase["source"]}}}, {"at", onBase["start"]}}}}})["id"]
                           .get<std::uint32_t>();
  REQUIRE(ok("drawingAnnotation.list", Json::object())["annotations"][1]["text"] == "1");
  ok("drawingAnnotation.reassociate", {{"id", balloon}, {"leaders", {{{"reference", {{"source", onPin["source"]}}}, {"at", onPin["start"]}}}}});
  const Json stored = call(session, "doc.state", {{"doc", doc}})["drawing"]["annotations"][1];
  CHECK(stored["occurrence"] == Json::array({1, 2}));
  CHECK(stored["item"] == "2");
  CHECK(ok("drawingAnnotation.list", Json::object())["annotations"][1]["text"] == "2");
  const Json saved = call(session, "doc.save", {{"doc", doc}});
  REQUIRE(errorOf(saved).empty());
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  CHECK(call(other, "doc.state", {{"doc", opened["doc"]}})["drawing"]["annotations"][1] == stored);
}
