// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <functional>
#include <map>
#include <numbers>
#include <set>
#include <span>
#include <string>
#include <utility>
#include <vector>

#include "assembly_support.hpp"
#include "drawing_annotations.hpp"

using namespace assembled;

namespace {

bool near(double value, double expected) { return std::abs(value - expected) < 1e-9; }
bool near(const Json& value, double expected) { return std::abs(value.get<double>() - expected) < 1e-6; }

void requireDeviations(const std::string& fit, double size, double upper, double lower) {
  INFO(fit << " at " << size);
  const model::drawing::Deviations d = model::drawing::iso286(fit, size);
  REQUIRE(near(d.upper, upper));
  REQUIRE(near(d.lower, lower));
}

Json holeParams(double diameter) {
  return {{"points", {{{"type", "point"}, {"at", {50.0, 30.0, 20.0}}}}}, {"diameter", diameter}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}};
}

// A block 100 x 60 x 20 with a hole of 20 through it at (50, 30), its drawing at 1:2: a top view
// whose origin is at (100, 150) and a front view below it.
struct Holed {
  Session session{"test"};
  std::uint32_t part = 0;
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;
  std::uint32_t top = 0;
  std::uint32_t front = 0;

  Holed() {
    part = blockPart(session, "holed", 100.0, 60.0, 20.0);
    REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "hole"}, {"params", holeParams(20.0)}})).empty());
    const Json created = call(session, "drawing.create", {{"part", part}, {"sheet", {{"scale", "1:2"}}}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    sheet = created["sheet"].get<std::uint32_t>();
    top = ok("drawingView.add", {{"sheet", sheet}, {"orientation", "top"}, {"origin", {100.0, 150.0}}})["id"].get<std::uint32_t>();
    front = ok("drawingView.add", {{"type", "projected"}, {"parent", top}, {"side", "below"}, {"distance", 60.0}})["id"].get<std::uint32_t>();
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
  void refused(const std::string& method, Json params, const std::string& error) {
    const Json before = drawing();
    const Json result = run(method, std::move(params));
    INFO(method << " " << result.dump());
    REQUIRE(errorOf(result) == error);
    REQUIRE(drawing() == before);
  }
  Json curves(std::uint32_t view) { return ok("drawingView.curves", {{"id", view}}); }
  Json drawing() { return call(session, "doc.state", {{"doc", doc}})["drawing"]; }
  Json dimensions() { return ok("drawingDimension.list", Json::object())["dimensions"]; }
  Json annotations() { return ok("drawingAnnotation.list", Json::object())["annotations"]; }
};

Json sourceWhere(const Json& laid, const std::function<bool(const Json&)>& picks) {
  for (const Json& curve : laid["curves"]["visibleSharp"]) {
    if (picks(curve)) {
      return curve["source"];
    }
  }
  FAIL("no curve of the view is the one looked for");
  return {};
}

std::function<bool(const Json&)> verticalAt(double x) {
  return [x](const Json& c) { return c["type"] == "line" && near(c["start"][0], x) && near(c["end"][0], x); };
}
std::function<bool(const Json&)> horizontalAt(double y) {
  return [y](const Json& c) { return c["type"] == "line" && near(c["start"][1], y) && near(c["end"][1], y); };
}
std::function<bool(const Json&)> circleOf(double radius) {
  return [radius](const Json& c) { return c["type"] == "circle" && near(c["radius"], radius); };
}

std::size_t countOf(const Json& items, const std::string& kind) {
  std::size_t count = 0;
  for (const Json& item : items) {
    count += item["kind"] == kind ? 1 : 0;
  }
  return count;
}

bool hasText(const Json& items, const std::string& text) {
  for (const Json& item : items) {
    if (item["kind"] == "text" && item["text"] == text) {
      return true;
    }
  }
  return false;
}

}  // namespace

TEST_CASE("ISO 286 limit deviations of common hole and shaft classes") {
  requireDeviations("H7", 25.0, 0.021, 0.0);
  requireDeviations("g6", 25.0, -0.007, -0.020);
  requireDeviations("h6", 50.0, 0.0, -0.016);
  requireDeviations("H8", 100.0, 0.054, 0.0);
  requireDeviations("F7", 40.0, 0.050, 0.025);
  requireDeviations("f7", 40.0, -0.025, -0.050);
  requireDeviations("K7", 25.0, 0.006, -0.015);
  requireDeviations("M7", 25.0, 0.0, -0.021);
  requireDeviations("N7", 25.0, -0.007, -0.028);
  requireDeviations("P7", 25.0, -0.014, -0.035);
  requireDeviations("k6", 25.0, 0.015, 0.002);
  requireDeviations("p6", 25.0, 0.035, 0.022);
  requireDeviations("s6", 10.0, 0.032, 0.023);
  requireDeviations("r6", 70.0, 0.062, 0.043);
  requireDeviations("js6", 25.0, 0.0065, -0.0065);
  // IT7 of 30 to 50 is 25: halved from 24, as ISO 286-1 rounds an odd value.
  requireDeviations("JS7", 40.0, 0.012, -0.012);
  requireDeviations("H11", 500.0, 0.400, 0.0);
  requireDeviations("d9", 3.0, -0.020, -0.045);
  REQUIRE_THROWS(model::drawing::iso286("H7", 501.0));
  REQUIRE_THROWS(model::drawing::iso286("H7", 0.0));
  REQUIRE_THROWS(model::drawing::iso286("Z7", 25.0));
  REQUIRE_THROWS(model::drawing::iso286("H17", 25.0));
  REQUIRE_THROWS(model::drawing::iso286("Hg7", 25.0));
  REQUIRE_THROWS(model::drawing::iso286("a9", 1.0));
  // ISO 286-1's special case: M6 from 250 to 315 mm.
  requireDeviations("M6", 280.0, -0.009, -0.041);
  requireDeviations("M6", 240.0, -0.008, -0.037);
  // Sizes measured from a projection carry noise: the range is still the one up to the bound.
  requireDeviations("H7", 30.0000002, 0.021, 0.0);
  requireDeviations("H7", 10.0000003, 0.015, 0.0);
  requireDeviations("h6", 50.0000004, 0.0, -0.016);
  requireDeviations("H7", 500.0000004, 0.063, 0.0);
}

TEST_CASE("a fit keeps its half micrometres, refuses a radius, and a file whose size left the tables still opens") {
  Holed t;
  const Json top = t.curves(t.top);
  const Json hole = sourceWhere(top, circleOf(5.0));
  const Json left = sourceWhere(top, verticalAt(100.0));
  const Json right = sourceWhere(top, verticalAt(150.0));
  t.ok("drawingDimension.add", {{"view", t.top}, {"references", {{{"source", hole}}}}, {"position", {140.0, 175.0}},
                                {"tolerance", {{"type", "fit"}, {"fit", "js6"}, {"fitDisplay", "classDeviations"}}}});
  Json laid = t.dimensions()[0];
  REQUIRE(laid["textParts"][0]["text"] == "+0.0065");
  REQUIRE(laid["textParts"][1]["text"] == "-0.0065");
  t.ok("drawingDimension.update", {{"id", 1}, {"tolerance", {{"type", "fit"}, {"fit", "js6"}, {"fitDisplay", "classDeviations"}, {"precision", 3}}}});
  REQUIRE(t.dimensions()[0]["textParts"][0]["text"] == "+0.007");
  t.ok("drawingDimension.update", {{"id", 1}, {"tolerance", {{"type", "equalBilateral"}, {"upper", 0.0065}}}});
  REQUIRE(t.dimensions()[0]["text"] == "Ø20 ±0.007");

  // No fit on a radius, given or kept through a change of type.
  t.refused("drawingDimension.add", {{"view", t.top}, {"references", {{{"source", hole}}}}, {"position", {140.0, 175.0}}, {"type", "radius"},
                                     {"tolerance", {{"type", "fit"}, {"fit", "H7"}}}},
            "an ISO 286 fit is on a size: a length or a diameter, not a radius or an angle");
  t.ok("drawingDimension.update", {{"id", 1}, {"tolerance", {{"type", "fit"}, {"fit", "H7"}}}});
  t.refused("drawingDimension.update", {{"id", 1}, {"type", "radius"}}, "an ISO 286 fit is on a size: a length or a diameter, not a radius or an angle");
  t.refused("drawingDimension.update", {{"id", 1}, {"text", "two\nlines"}}, "the text of a dimension is one line without control characters");
  t.refused("drawingDimension.update", {{"id", 1}, {"text", "tab\tstop"}}, "the text of a dimension is one line without control characters");

  // The block made 600 long: its H7 length leaves the tables, the dimension is moved, saved, and opens again.
  t.ok("drawingDimension.add", {{"view", t.top}, {"references", {{{"source", left}}, {{"source", right}}}}, {"position", {125.0, 190.0}},
                                {"tolerance", {{"type", "fit"}, {"fit", "H7"}}}});
  REQUIRE(errorOf(call(t.session, "feature.update", {{"doc", t.part}, {"id", 1}, {"params", {{"dx", 600.0}, {"dy", 60.0}, {"dz", 20.0}}}})).empty());
  t.ok("drawingDimension.update", {{"id", 2}, {"position", {125.0, 195.0}}});
  laid = t.dimensions()[1];
  REQUIRE(near(laid["value"], 600.0));
  REQUIRE(laid["text"] == "600H7");
  REQUIRE(laid.contains("toleranceProblem"));
  const Json saved = call(t.session, "doc.save", {{"doc", t.doc}});
  REQUIRE(errorOf(saved).empty());
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "doc.state", {{"doc", opened["doc"]}})["drawing"] == t.drawing());
}

TEST_CASE("an annotation too far from its view at a small scale is refused, and one that cannot be laid out spares the sheet") {
  Holed t;
  t.ok("drawingView.update", {{"id", t.top}, {"scale", 0.0001}});
  const Json before = t.drawing();
  // 160 mm of the sheet from the origin of the view at 1:10000 is 1.6e6 mm of the view.
  const Json result = t.run("drawingAnnotation.add", {{"kind", "note"}, {"view", t.top}, {"origin", {260.0, 150.0}}, {"text", "FAR"}});
  REQUIRE(errorOf(result) == "the origin of an annotation, in millimetres of its view, within 1e6, is [x, y] in millimetres");
  REQUIRE(t.drawing() == before);
  t.ok("drawingAnnotation.add", {{"kind", "note"}, {"view", t.top}, {"origin", {101.0, 151.0}}, {"text", "NEAR"}});
  t.ok("drawingAnnotation.add", {{"kind", "note"}, {"sheet", t.sheet}, {"origin", {20.0, 20.0}}, {"text", "SHEET"}});
  REQUIRE(t.annotations().size() == 2);
}

TEST_CASE("a dimension takes a tolerance of each type, appended texts, and keeps them through undo and a file") {
  Holed t;
  const Json top = t.curves(t.top);
  const Json hole = sourceWhere(top, circleOf(5.0));
  const Json left = sourceWhere(top, verticalAt(100.0));
  const Json right = sourceWhere(top, verticalAt(150.0));
  t.ok("drawingDimension.add", {{"view", t.top}, {"references", {{{"source", hole}}}}, {"position", {140.0, 175.0}}, {"tolerance", {{"type", "fit"}, {"fit", "H7"}}}});
  Json laid = t.dimensions()[0];
  REQUIRE(laid["text"] == "Ø20H7");
  REQUIRE(laid["textParts"].empty());

  t.ok("drawingDimension.update", {{"id", 1}, {"tolerance", {{"type", "fit"}, {"fit", "H7"}, {"fitDisplay", "classDeviations"}}}});
  laid = t.dimensions()[0];
  REQUIRE(laid["text"] == "Ø20H7");
  REQUIRE(laid["textParts"].size() == 2);
  REQUIRE(laid["textParts"][0]["text"] == "+0.021");
  REQUIRE(laid["textParts"][1]["text"] == "0");
  // The upper deviation above the lower one, both left of nothing and right of the main text.
  REQUIRE(laid["textParts"][0]["position"][1].get<double>() > laid["textParts"][1]["position"][1].get<double>());
  REQUIRE(laid["textParts"][1]["position"][0].get<double>() > laid["textPosition"][0].get<double>());

  t.ok("drawingDimension.add", {{"view", t.top}, {"references", {{{"source", left}}, {{"source", right}}}}, {"position", {125.0, 190.0}},
                                {"tolerance", {{"type", "bilateral"}, {"upper", 0.1}, {"lower", -0.05}}}, {"before", "2x"}, {"after", "TYP"}});
  laid = t.dimensions()[1];
  REQUIRE(laid["text"] == "2x100");
  REQUIRE(laid["textParts"].size() == 3);
  REQUIRE(laid["textParts"][0]["text"] == "+0.10");
  REQUIRE(laid["textParts"][1]["text"] == "-0.05");
  REQUIRE(laid["textParts"][2]["text"] == "TYP");

  const auto textOf = [&](const Json& tolerance) {
    t.ok("drawingDimension.update", {{"id", 2}, {"tolerance", tolerance}, {"before", nullptr}, {"after", nullptr}});
    return t.dimensions()[1];
  };
  REQUIRE(textOf({{"type", "equalBilateral"}, {"upper", 0.2}})["text"] == "100 ±0.2");
  REQUIRE(textOf({{"type", "unilateralPlus"}, {"upper", 0.3}})["textParts"][1]["text"] == "0");
  REQUIRE(textOf({{"type", "unilateralMinus"}, {"lower", -0.3}})["textParts"][0]["text"] == "0");
  laid = textOf({{"type", "limitsTwoLines"}, {"upper", 0.1}, {"lower", -0.1}});
  REQUIRE(laid["text"] == "");
  REQUIRE(laid["textParts"][0]["text"] == "100.1");
  REQUIRE(laid["textParts"][1]["text"] == "99.9");
  REQUIRE(near(laid["textParts"][0]["height"], 3.5));
  laid = textOf({{"type", "basic"}});
  REQUIRE(laid["text"] == "100");
  REQUIRE(laid["textFrame"].size() == 4);
  REQUIRE(textOf({{"type", "reference"}})["text"] == "(100)");
  laid = textOf({{"type", "bilateral"}, {"upper", 0.0123}, {"lower", -0.0123}, {"precision", 2}});
  REQUIRE(laid["textParts"][0]["text"] == "+0.01");

  const Json before = t.drawing();
  t.ok("drawingDimension.update", {{"id", 2}, {"tolerance", nullptr}});
  REQUIRE(t.dimensions()[1]["text"] == "100");
  REQUIRE_FALSE(t.drawing()["dimensions"][1].contains("tolerance"));
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  REQUIRE(t.drawing() == before);
  REQUIRE(errorOf(call(t.session, "doc.redo", {{"doc", t.doc}})).empty());
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());

  const Json saved = call(t.session, "doc.save", {{"doc", t.doc}});
  REQUIRE(errorOf(saved).empty());
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "drawingDimension.list", {{"doc", opened["doc"]}})["dimensions"] == t.dimensions());

  // Refused whole.
  t.refused("drawingDimension.update", {{"id", 2}, {"tolerance", {{"type", "bilateral"}, {"upper", -0.1}, {"lower", 0.1}}}},
            "the upper deviation of a tolerance is above the lower one");
  t.refused("drawingDimension.update", {{"id", 1}, {"tolerance", {{"type", "fit"}, {"fit", "X7"}}}},
            "the ISO 286 class X7 is not in the tables: a hole A to H, JS, K, M, N, P, R, S or a shaft a to h, js, k, m, n, p, r, s, grade 1 to 16");
  t.refused("drawingDimension.update", {{"id", 1}, {"tolerance", {{"type", "loose"}}}},
            "a tolerance is of type equalBilateral, bilateral, unilateralPlus, unilateralMinus, limitsTwoLines, fit, basic or reference");
  t.refused("drawingDimension.update", {{"id", 1}, {"tolerance", {{"type", "basic"}, {"upper", 0.1}}}}, "a tolerance of type basic has no upper");
  t.refused("drawingDimension.update", {{"id", 1}, {"tolerance", {{"type", "equalBilateral"}, {"upper", 0.1}, {"precision", 7}}}},
            "the precision of a tolerance is a whole number of decimals from 0 to 6");
  t.refused("drawingDimension.update", {{"id", 1}, {"after", "two\nlines"}}, "an appended text of a dimension is one line without control characters");
}

TEST_CASE("a note with a leader follows its view and its edge, is retained when the edge goes, and is undone and saved") {
  Holed t;
  const Json top = t.curves(t.top);
  const Json bottom = sourceWhere(top, horizontalAt(150.0));
  const Json hole = sourceWhere(top, circleOf(5.0));
  const Json empty = t.drawing();
  REQUIRE(t.ok("drawingAnnotation.add", {{"kind", "note"}, {"sheet", t.sheet}, {"origin", {250.0, 250.0}}, {"text", "NOTES\n1. BREAK SHARP EDGES"}})["id"] == 1);
  REQUIRE(t.ok("drawingAnnotation.add", {{"kind", "note"},
                                         {"view", t.top},
                                         {"origin", {170.0, 200.0}},
                                         {"text", "THRU"},
                                         {"leaders", {{{"reference", {{"source", hole}}}, {"at", {130.0, 165.0}}}}}})["id"] == 2);
  const Json stored = t.drawing()["annotations"];
  REQUIRE(stored.size() == 2);
  REQUIRE(stored[0]["origin"] == Json::array({250.0, 250.0}));
  // In millimetres of the view: (170, 200) on the sheet at 1:2 from (100, 150).
  REQUIRE(stored[1]["origin"] == Json::array({140.0, 100.0}));
  REQUIRE(stored[1]["leaders"][0]["measured"]["kind"] == "circle");

  Json laid = t.annotations();
  REQUIRE(laid.size() == 2);
  REQUIRE(laid[0]["state"] == "upToDate");
  REQUIRE(hasText(laid[0]["items"], "NOTES"));
  REQUIRE(hasText(laid[0]["items"], "1. BREAK SHARP EDGES"));
  REQUIRE(laid[1]["leaders"][0]["end"][1].get<double>() > 150.0);
  // A leader to a circle ends on it, where it was picked: the hole is 5 in radius around (125, 165).
  const Json end = laid[1]["leaders"][0]["end"];
  REQUIRE(near(std::hypot(end[0].get<double>() - 125.0, end[1].get<double>() - 165.0), 5.0));
  REQUIRE(countOf(laid[1]["items"], "arrow") == 1);
  REQUIRE(laid[1]["box"].size() == 4);

  // The view moved: the note and its leader follow it.
  t.ok("drawingView.update", {{"id", t.top}, {"origin", {110.0, 150.0}}});
  laid = t.annotations();
  REQUIRE(near(laid[1]["origin"][0], 180.0));
  REQUIRE(near(laid[1]["leaders"][0]["end"][0], end[0].get<double>() + 10.0));
  REQUIRE(near(laid[0]["origin"][0], 250.0));

  // The hole suppressed: the note stays, retained, its leader where it last ended.
  REQUIRE(errorOf(call(t.session, "feature.suppress", {{"doc", t.part}, {"id", 2}, {"suppressed", true}})).empty());
  laid = t.annotations();
  REQUIRE(laid[1]["state"] == "retained");
  REQUIRE(near(laid[1]["leaders"][0]["end"][0], end[0].get<double>() + 10.0));
  REQUIRE(errorOf(call(t.session, "feature.suppress", {{"doc", t.part}, {"id", 2}, {"suppressed", false}})).empty());
  REQUIRE(t.annotations()[1]["state"] == "upToDate");

  // Edited, moved, a dot and no stub; a change that changes nothing makes no step.
  t.ok("drawingAnnotation.update", {{"id", 1}, {"text", "NOTE"}, {"height", 5.0}, {"origin", {260.0, 240.0}}});
  const Json edited = t.drawing();
  REQUIRE(edited["annotations"][0]["text"] == "NOTE");
  t.ok("drawingAnnotation.update", {{"id", 1}, {"text", "NOTE"}});
  REQUIRE(t.drawing() == edited);
  t.ok("drawingAnnotation.update", {{"id", 2}, {"arrow", "dot"}, {"stub", false}});
  laid = t.annotations();
  REQUIRE(countOf(laid[1]["items"], "arrow") == 0);
  REQUIRE(countOf(laid[1]["items"], "fill") == 1);
  t.ok("drawingAnnotation.remove", {{"id", 1}});
  REQUIRE(t.drawing()["annotations"].size() == 1);
  for (int step = 0; step < 4; ++step) {
    REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  }
  REQUIRE(t.drawing()["annotations"].size() == 2);
  REQUIRE(t.drawing()["annotations"][0]["text"] == "NOTES\n1. BREAK SHARP EDGES");

  const Json saved = call(t.session, "doc.save", {{"doc", t.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "doc.state", {{"doc", opened["doc"]}})["drawing"] == t.drawing());
  REQUIRE(call(other, "drawingAnnotation.list", {{"doc", opened["doc"]}})["annotations"] == t.annotations());
  Json broken = Json::parse(saved["content"].get<std::string>());
  for (Json& part : broken["parts"]) {
    if (part["content"].contains("drawing")) {
      part["content"]["drawing"]["annotations"][0]["text"] = "";
    }
  }
  REQUIRE(call(other, "doc.load", {{"content", broken.dump()}})["error"] == "the drawing of this file cannot be read");

  // A view that goes takes its annotations with it; the one on the sheet stays.
  t.ok("drawingView.remove", {{"id", t.top}});
  REQUIRE(t.drawing()["annotations"].size() == 1);
  // The view removed and the two notes added: the move of the view was undone above.
  for (int step = 0; step < 3; ++step) {
    REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  }
  REQUIRE(t.drawing() == empty);
}

TEST_CASE("a note dragged is laid out at each move as its update lays it, its leader still on its edge, without a step") {
  Holed t;
  const Json top = t.curves(t.top);
  const Json hole = sourceWhere(top, circleOf(5.0));
  t.ok("drawingAnnotation.add", {{"kind", "note"}, {"view", t.top}, {"origin", {170.0, 200.0}}, {"text", "THRU"}, {"leaders", {{{"reference", {{"source", hole}}}, {"at", {130.0, 165.0}}}}}});
  const Json before = t.drawing();
  const Json end = t.annotations()[0]["leaders"][0]["end"];
  const Json moved = t.ok("drawingAnnotation.previewMove", {{"id", 1}, {"origin", {80.0, 210.0}}});
  REQUIRE(t.drawing() == before);
  REQUIRE(near(moved["origin"][0], 80.0));
  REQUIRE(near(moved["leaders"][0]["end"][0], end[0].get<double>()));
  REQUIRE(near(moved["leaders"][0]["end"][1], end[1].get<double>()));
  REQUIRE(countOf(moved["items"], "arrow") == 1);
  t.ok("drawingAnnotation.update", {{"id", 1}, {"origin", {80.0, 210.0}}});
  REQUIRE(t.annotations()[0] == moved);
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  REQUIRE(t.drawing() == before);
  t.refused("drawingAnnotation.previewMove", {{"id", 1}, {"origin", {80.0, 210.0}}, {"text", "X"}}, "drawingAnnotation.previewMove has no text");
}

TEST_CASE("a dimension dragged is laid out at each move as its update lays it, with the frame attached to it, without a step") {
  Holed t;
  const Json top = t.curves(t.top);
  const Json left = sourceWhere(top, verticalAt(100.0));
  const Json right = sourceWhere(top, verticalAt(150.0));
  t.ok("drawingDimension.add", {{"view", t.top}, {"references", {{{"source", left}}, {{"source", right}}}}, {"position", {125.0, 190.0}}});
  t.ok("drawingAnnotation.add", {{"kind", "featureControlFrame"}, {"attach", {{"dimension", 1}}}, {"characteristic", "parallelism"}, {"tolerance", "0.02"}, {"datums", {{{"letter", "A"}}}}});
  const Json before = t.drawing();
  const Json first = t.dimensions()[0];
  const Json moved = t.ok("drawingDimension.previewMove", {{"id", 1}, {"position", {140.0, 205.0}}});
  REQUIRE(t.drawing() == before);
  REQUIRE(moved["dimensions"].size() == 1);
  const Json& line = moved["dimensions"][0]["dimensionLine"];
  REQUIRE(near(line["start"][1], 205.0));
  REQUIRE(near(line["end"][1], 205.0));
  REQUIRE(near(moved["dimensions"][0]["arrows"][0]["tip"][1], 205.0));
  REQUIRE(moved["dimensions"][0]["extensionLines"][0]["end"][1].get<double>() > first["extensionLines"][0]["end"][1].get<double>() + 10.0);
  REQUIRE(moved["annotations"].size() == 1);
  REQUIRE(moved["annotations"][0]["attachedTo"] == 1);
  t.ok("drawingDimension.update", {{"id", 1}, {"position", {140.0, 205.0}}});
  REQUIRE(t.dimensions()[0] == moved["dimensions"][0]);
  REQUIRE(t.annotations()[0] == moved["annotations"][0]);
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  REQUIRE(t.drawing() == before);
  t.refused("drawingDimension.previewMove", {{"id", 1}, {"position", {140.0, 205.0}}, {"text", "X"}}, "drawingDimension.previewMove has no text");
}

TEST_CASE("feature control frames, datum features, surface finish and weld symbols are drawn as ISO draws them") {
  Holed t;
  const Json top = t.curves(t.top);
  const Json bottom = sourceWhere(top, horizontalAt(150.0));
  const Json left = sourceWhere(top, verticalAt(100.0));
  const Json right = sourceWhere(top, verticalAt(150.0));
  const Json hole = sourceWhere(top, circleOf(5.0));
  t.ok("drawingDimension.add", {{"view", t.top}, {"references", {{{"source", hole}}}}, {"position", {140.0, 175.0}},
                                {"tolerance", {{"type", "fit"}, {"fit", "H7"}, {"fitDisplay", "classDeviations"}}}});

  t.ok("drawingAnnotation.add", {{"kind", "featureControlFrame"},
                                 {"view", t.top},
                                 {"origin", {170.0, 140.0}},
                                 {"characteristic", "position"},
                                 {"zone", "diameter"},
                                 {"tolerance", "0.05"},
                                 {"material", "M"},
                                 {"datums", {{{"letter", "A"}}, {{"letter", "B"}, {"modifier", "M"}}}},
                                 {"leaders", {{{"reference", {{"source", right}}}, {"at", {150.0, 160.0}}}}}});
  t.ok("drawingAnnotation.add", {{"kind", "featureControlFrame"}, {"attach", {{"dimension", 1}}}, {"characteristic", "perpendicularity"}, {"tolerance", "0.02"},
                                 {"datums", {{{"letter", "A"}}}}});
  t.ok("drawingAnnotation.add", {{"kind", "datumFeature"}, {"view", t.top}, {"origin", {125.0, 135.0}}, {"letter", "A"},
                                 {"leaders", {{{"reference", {{"source", bottom}}}, {"at", {125.0, 150.0}}}}}});
  // On the extension of the left edge, past its end: an extension line joins it.
  t.ok("drawingAnnotation.add", {{"kind", "datumFeature"}, {"view", t.top}, {"origin", {85.0, 195.0}}, {"letter", "B"}, {"filled", false},
                                 {"leaders", {{{"reference", {{"source", left}}}, {"at", {100.0, 188.0}}}}}});
  t.ok("drawingAnnotation.add", {{"kind", "surfaceFinish"}, {"view", t.top}, {"origin", {120.0, 180.0}}, {"symbol", "removal"}, {"ra", "3.2"},
                                 {"allAround", true}, {"lay", "perpendicular"}});
  t.ok("drawingAnnotation.add", {{"kind", "weld"}, {"sheet", t.sheet}, {"origin", {220.0, 120.0}}, {"symbol", "fillet"}, {"size", "a5"}, {"length", "100"},
                                 {"field", true}, {"allAround", true}, {"process", "111"}, {"leaders", {{{"point", {200.0, 110.0}}}}}});
  t.ok("drawingAnnotation.add", {{"kind", "weld"}, {"sheet", t.sheet}, {"origin", {220.0, 60.0}}, {"symbol", "singleV"}, {"side", "other"},
                                 {"leaders", {{{"point", {240.0, 50.0}}}}}});
  const Json laid = t.annotations();
  REQUIRE(laid.size() == 7);
  for (const Json& one : laid) {
    INFO(one.dump());
    REQUIRE(one["state"] == "upToDate");
    REQUIRE_FALSE(one["items"].empty());
  }
  // The frame: an outline, the position symbol (a circle and a cross), Ø0.05, M circled, A and B.
  const Json& frame = laid[0]["items"];
  REQUIRE(hasText(frame, "Ø0.05"));
  REQUIRE(hasText(frame, "A"));
  REQUIRE(hasText(frame, "B"));
  REQUIRE(countOf(frame, "text") == 5);
  REQUIRE(countOf(frame, "arc") == 3);
  REQUIRE(countOf(frame, "arrow") == 1);
  // Attached to the diameter: under its text, centred on it.
  const Json dimension = t.dimensions()[0];
  REQUIRE(laid[1]["attachedTo"] == 1);
  // Centred under the whole text, the stacked deviations included, not under the main line alone.
  const auto fromTop = [&](const char* key) {
    return std::hypot(laid[1]["topCentre"][0].get<double>() - dimension[key][0].get<double>(), laid[1]["topCentre"][1].get<double>() - dimension[key][1].get<double>());
  };
  REQUIRE(near(fromTop("textCentre"), 2.5));
  REQUIRE(fromTop("textPosition") > 2.6);
  // Turned as the text of the dimension is.
  for (const Json& item : laid[1]["items"]) {
    if (item["kind"] == "text") {
      REQUIRE(near(item["angle"], dimension["textAngle"].get<double>()));
    }
  }
  // Datum features: a filled triangle on the edge, an open one on the extension of the other.
  REQUIRE(countOf(laid[2]["items"], "fill") == 1);
  REQUIRE(hasText(laid[2]["items"], "A"));
  REQUIRE(countOf(laid[3]["items"], "fill") == 0);
  REQUIRE(laid[3]["leaders"][0].contains("base"));
  // Surface: legs, the bar of material removal, the line, Ra, all-around circle, lay as two lines.
  REQUIRE(hasText(laid[4]["items"], "Ra 3.2"));
  REQUIRE(countOf(laid[4]["items"], "line") == 6);
  REQUIRE(countOf(laid[4]["items"], "arc") == 1);
  // Weld: reference line, dashed identification line, the fillet, flag, tail and process.
  const Json& weld = laid[5]["items"];
  REQUIRE(hasText(weld, "a5"));
  REQUIRE(hasText(weld, "100"));
  REQUIRE(hasText(weld, "111"));
  std::size_t dashed = 0;
  for (const Json& item : weld) {
    dashed += item.value("dash", "") == "dashed" ? 1 : 0;
  }
  REQUIRE(dashed == 1);
  REQUIRE(countOf(weld, "arrow") == 1);
  REQUIRE(countOf(weld, "polyline") == 1);

  // Refused whole.
  t.refused("drawingAnnotation.add", {{"kind", "featureControlFrame"}, {"sheet", t.sheet}, {"origin", {10.0, 10.0}}, {"characteristic", "flatness"},
                                      {"tolerance", "0.1"}, {"datums", {{{"letter", "A"}}}}},
            "a form tolerance (straightness, flatness, circularity, cylindricity) has no datum");
  t.refused("drawingAnnotation.add", {{"kind", "featureControlFrame"}, {"sheet", t.sheet}, {"origin", {10.0, 10.0}}, {"characteristic", "flatness"}, {"zone", "diameter"}, {"tolerance", "0.1"}},
            "a flatness zone is not a cylinder: it takes no Ø");
  t.refused("drawingAnnotation.add", {{"kind", "featureControlFrame"}, {"sheet", t.sheet}, {"origin", {10.0, 10.0}}, {"characteristic", "perpendicularity"}, {"zone", "sphericalDiameter"},
                                      {"tolerance", "0.1"}, {"datums", {{{"letter", "A"}}}}},
            "a spherical zone, SØ, is for a position only");
  t.refused("drawingAnnotation.add", {{"kind", "featureControlFrame"}, {"sheet", t.sheet}, {"origin", {10.0, 10.0}}, {"characteristic", "position"}, {"tolerance", "0.1"},
                                      {"datums", {{{"letter", "A"}}}}, {"segments", {{{"characteristic", "circularity"}, {"zone", "diameter"}, {"tolerance", "0.05"}}}}},
            "a circularity zone is not a cylinder: it takes no Ø");
  // The straightness of an axis keeps its Ø.
  const Json straight = t.ok("drawingAnnotation.add", {{"kind", "featureControlFrame"}, {"sheet", t.sheet}, {"origin", {10.0, 10.0}}, {"characteristic", "straightness"}, {"zone", "diameter"}, {"tolerance", "0.02"}});
  t.ok("drawingAnnotation.remove", {{"id", straight["id"]}});
  t.refused("drawingAnnotation.add", {{"kind", "featureControlFrame"}, {"sheet", t.sheet}, {"origin", {10.0, 10.0}}, {"characteristic", "roundness"}, {"tolerance", "0.1"}},
            "the characteristic of a feature control frame is one of the 14 of ISO 1101, such as flatness or position");
  t.refused("drawingAnnotation.add", {{"kind", "featureControlFrame"}, {"sheet", t.sheet}, {"origin", {10.0, 10.0}}, {"characteristic", "position"}, {"tolerance", "0,1"}},
            "the tolerance value of a feature control frame is a decimal number such as 0.05, written as a text");
  t.refused("drawingAnnotation.add", {{"kind", "datumFeature"}, {"sheet", t.sheet}, {"origin", {10.0, 10.0}}, {"letter", "A"}},
            "a datum feature symbol has one leader, to its feature");
  t.refused("drawingAnnotation.add", {{"kind", "note"}, {"sheet", t.sheet}, {"origin", {10.0, 10.0}}, {"text", "X"}, {"leaders", {{{"reference", {{"source", hole}}}, {"at", {0.0, 0.0}}}}}},
            "an annotation on an object of a view needs that view");
  t.refused("drawingAnnotation.add", {{"kind", "weld"}, {"sheet", t.sheet}, {"origin", {10.0, 10.0}}, {"symbol", "fillet"}, {"colour", "red"}, {"leaders", {{{"point", {0.0, 0.0}}}}}},
            "a weld has no colour");
  t.refused("drawingAnnotation.add", {{"kind", "note"}, {"sheet", 9}, {"origin", {10.0, 10.0}}, {"text", "X"}}, "the drawing has no sheet 9");
  t.refused("drawingAnnotation.update", {{"id", 1}, {"kind", "note"}}, "a featureControlFrame keeps its kind");
  t.refused("drawingAnnotation.remove", {{"id", 99}}, "the drawing has no annotation 99");
  // A dimension that goes takes its frame with it.
  t.ok("drawingDimension.remove", {{"id", 1}});
  REQUIRE(t.annotations().size() == 6);
}

TEST_CASE("centre marks and 2D centrelines are chain lines that follow their curves") {
  Holed t;
  const Json top = t.curves(t.top);
  const Json hole = sourceWhere(top, circleOf(5.0));
  const Json front = t.curves(t.front);
  // The hole seen from the front: its two hidden outlines are not visible; take the two sides of the block instead.
  const Json left = sourceWhere(top, verticalAt(100.0));
  const Json right = sourceWhere(top, verticalAt(150.0));
  t.ok("drawingAnnotation.add", {{"kind", "centerMark"}, {"view", t.top}, {"references", {{{"source", hole}}}}});
  t.ok("drawingAnnotation.add", {{"kind", "centerline"}, {"view", t.top}, {"references", {{{"source", left}}, {{"source", right}}}}, {"extension", 5.0}});
  Json laid = t.annotations();
  REQUIRE(laid[0]["center"] == Json::array({125.0, 165.0}));
  REQUIRE(near(laid[0]["radius"], 5.0));
  REQUIRE(laid[0]["items"].size() == 4);
  for (const Json& item : laid[0]["items"]) {
    REQUIRE(item["dash"] == "chain");
  }
  // Midway between x = 100 and 150, over the 30 of the view, run on by 5 at each end.
  REQUIRE(near(laid[1]["start"][0], 125.0));
  REQUIRE(near(laid[1]["end"][0], 125.0));
  REQUIRE(near(std::abs(laid[1]["end"][1].get<double>() - laid[1]["start"][1].get<double>()), 40.0));

  REQUIRE(errorOf(call(t.session, "feature.update", {{"doc", t.part}, {"id", 2}, {"params", holeParams(30.0)}})).empty());
  REQUIRE(near(t.annotations()[0]["radius"], 7.5));

  t.refused("drawingAnnotation.add", {{"kind", "centerMark"}, {"view", t.top}, {"references", {{{"source", left}}}}}, "a centre mark is on one circle or arc seen along its axis");
  t.refused("drawingAnnotation.add", {{"kind", "centerline"}, {"view", t.top}, {"references", {{{"source", left}}, {{"source", hole}}}}}, "a 2D centreline is between two lines");
  t.refused("drawingAnnotation.add", {{"kind", "centerMark"}, {"sheet", t.sheet}, {"references", {{{"source", hole}}}}}, "a centerMark belongs to a view");
  t.refused("drawingAnnotation.add", {{"kind", "centerMark"}, {"view", t.top}, {"origin", {0.0, 0.0}}, {"references", {{{"source", hole}}}}},
            "a centerMark is placed by what it marks");
  (void)front;
}

TEST_CASE("annotations and tolerances are exported with their symbols, centre lines in a chain line type") {
  Holed t;
  const Json top = t.curves(t.top);
  const Json hole = sourceWhere(top, circleOf(5.0));
  t.ok("drawingDimension.add", {{"view", t.top}, {"references", {{{"source", hole}}}}, {"position", {140.0, 175.0}},
                                {"tolerance", {{"type", "fit"}, {"fit", "H7"}, {"fitDisplay", "classDeviations"}}}});
  t.ok("drawingAnnotation.add", {{"kind", "note"}, {"sheet", t.sheet}, {"origin", {250.0, 250.0}}, {"text", "GENERAL NOTE"}});
  t.ok("drawingAnnotation.add", {{"kind", "centerMark"}, {"view", t.top}, {"references", {{{"source", hole}}}}});
  t.ok("drawingAnnotation.add", {{"kind", "featureControlFrame"}, {"sheet", t.sheet}, {"origin", {250.0, 200.0}}, {"characteristic", "flatness"}, {"tolerance", "0.1"}});
  for (const std::uint32_t format : {0U, 1U, 2U}) {
    protocol::Writer request;
    request.u32(t.doc);
    request.u32(t.sheet);
    request.u32(format);
    std::uint16_t status = 0;
    const auto response = exchange(t.session, std::move(request), protocol::Opcode::ExportDrawing, status);
    REQUIRE(status == 0);
    protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
    const auto bytes = reader.array<char>();
    const std::string file(bytes.begin(), bytes.end());
    INFO("format " << format);
    REQUIRE(file.find("GENERAL NOTE") != std::string::npos);
    REQUIRE(file.find("+0.021") != std::string::npos);
    if (format == 0) {
      // ISO 128-2 04.1 at the thin width 0.25 of an A3: 6, 0.75, 0.125, 0.75.
      REQUIRE(file.find("stroke-dasharray=\"6 0.75 0.125 0.75\"") != std::string::npos);
    } else if (format == 1) {
      REQUIRE(file.find("[6 0.75 0.125 0.75] 0 d") != std::string::npos);
    } else {
      REQUIRE(file.find("ISO04W100") != std::string::npos);
      REQUIRE(file.find("\n  6\nISO04W100\n") != std::string::npos);
    }
  }
}

namespace {

std::size_t countWhere(const Json& items, const std::function<bool(const Json&)>& picks) {
  std::size_t count = 0;
  for (const Json& item : items) {
    count += picks(item) ? 1 : 0;
  }
  return count;
}

std::function<bool(const Json&)> arcOf(double radius) {
  return [radius](const Json& item) { return item["kind"] == "arc" && near(item["radius"], radius); };
}

std::string exported(Holed& t, std::uint32_t format) {
  protocol::Writer request;
  request.u32(t.doc);
  request.u32(t.sheet);
  request.u32(format);
  std::uint16_t status = 0;
  const auto response = exchange(t.session, std::move(request), protocol::Opcode::ExportDrawing, status);
  REQUIRE(status == 0);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  const auto bytes = reader.array<char>();
  return {bytes.begin(), bytes.end()};
}

void roundTrip(Holed& t) {
  const Json saved = call(t.session, "doc.save", {{"doc", t.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "doc.state", {{"doc", opened["doc"]}})["drawing"] == t.drawing());
  REQUIRE(call(other, "drawingAnnotation.list", {{"doc", opened["doc"]}})["annotations"] == t.annotations());
}

}  // namespace

TEST_CASE("datum targets of ISO 5459: a point, a line and areas, on their leader, following the view") {
  Holed t;
  const Json top = t.curves(t.top);
  const Json bottom = sourceWhere(top, horizontalAt(150.0));
  const Json empty = t.drawing();
  // A point on the bottom edge at (110, 150), a line of 20 on it centred at (130, 150), both edges of the view at 1:2.
  t.ok("drawingAnnotation.add", {{"kind", "datumTarget"}, {"view", t.top}, {"origin", {110.0, 125.0}}, {"letter", "A"}, {"number", 1}, {"target", "point"},
                                 {"leaders", {{{"reference", {{"source", bottom}}}, {"at", {110.0, 150.0}}}}}});
  t.ok("drawingAnnotation.add", {{"kind", "datumTarget"}, {"view", t.top}, {"origin", {140.0, 125.0}}, {"letter", "A"}, {"number", 2}, {"target", "line"}, {"width", "20"},
                                 {"leaders", {{{"reference", {{"source", bottom}}}, {"at", {130.0, 150.0}}}}}});
  // Areas inside the face, by points of the view: a circle of 10 hatched, a rectangle of 10 x 20 not.
  t.ok("drawingAnnotation.add", {{"kind", "datumTarget"}, {"view", t.top}, {"origin", {80.0, 200.0}}, {"letter", "B"}, {"number", 1}, {"target", "area"}, {"width", "10"},
                                 {"leaders", {{{"point", {110.0, 170.0}}}}}});
  t.ok("drawingAnnotation.add", {{"kind", "datumTarget"}, {"view", t.top}, {"origin", {180.0, 200.0}}, {"letter", "B"}, {"number", 2}, {"target", "area"}, {"area", "rectangle"},
                                 {"width", "10"}, {"height", "20"}, {"hatched", false}, {"leaders", {{{"point", {140.0, 170.0}}}}}});
  Json laid = t.annotations();
  REQUIRE(laid.size() == 4);
  const Json& point = laid[0]["items"];
  REQUIRE(hasText(point, "A1"));
  REQUIRE(laid[0]["scale"] == 0.5);
  // The symbol is a circle 14 across, cut by a line; the cross is two lines 3 x 3 at 45 degrees on (110, 150); the leader has no arrow.
  REQUIRE(countWhere(point, arcOf(7.0)) == 1);
  REQUIRE(countOf(point, "line") == 4);
  REQUIRE(countOf(point, "arrow") == 0);
  REQUIRE(countWhere(point, [](const Json& i) { return i["kind"] == "line" && near(i["points"][0][0], 108.5) && near(i["points"][0][1], 148.5) && near(i["points"][1][0], 111.5); }) == 1);
  // The leader leaves the circle towards the cross: from (110, 132) to (110, 150).
  REQUIRE(countWhere(point, [](const Json& i) { return i["kind"] == "line" && near(i["points"][0][1], 132.0) && near(i["points"][1][1], 150.0); }) == 1);

  // The line target: 10 long on the sheet, a chain line between two crosses at 125 and 135.
  const Json& line = laid[1]["items"];
  REQUIRE(hasText(line, "A2"));
  REQUIRE(countOf(line, "line") == 7);
  REQUIRE(countWhere(line, [](const Json& i) { return i.value("dash", "") == "chain" && near(i["points"][0][0], 125.0) && near(i["points"][1][0], 135.0); }) == 1);

  // The circular area: Ø10 above, B1 below; 5 across on the sheet, its outline a chain line, three hatch lines 1.5 apart.
  const Json& circle = laid[2]["items"];
  REQUIRE(hasText(circle, "\xC3\x98" "10"));
  REQUIRE(hasText(circle, "B1"));
  REQUIRE(countWhere(circle, [](const Json& i) { return arcOf(2.5)(i) && i.value("dash", "") == "chain"; }) == 1);
  REQUIRE(countOf(circle, "line") == 1 + 3 + 1);
  // The rectangle: 10 x 20 written with the multiplication sign, four chain sides, no hatch.
  const Json& rectangle = laid[3]["items"];
  REQUIRE(hasText(rectangle, "10\xC3\x97" "20"));
  REQUIRE(countWhere(rectangle, [](const Json& i) { return i.value("dash", "") == "chain"; }) == 4);
  REQUIRE(countOf(rectangle, "line") == 1 + 4 + 1);

  // Associative: the view moved, the targets and their symbols follow it.
  t.ok("drawingView.update", {{"id", t.top}, {"origin", {110.0, 150.0}}});
  laid = t.annotations();
  REQUIRE(near(laid[0]["leaders"][0]["end"][0], 120.0));
  REQUIRE(near(laid[2]["leaders"][0]["end"][0], 120.0));
  REQUIRE(near(laid[0]["origin"][0], 120.0));
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());

  t.ok("drawingAnnotation.update", {{"id", 3}, {"width", "12"}, {"hatched", false}});
  REQUIRE(t.drawing()["annotations"][2]["width"] == "12");
  REQUIRE(countOf(t.annotations()[2]["items"], "line") == 2);
  roundTrip(t);

  const Json base = {{"kind", "datumTarget"}, {"view", t.top}, {"origin", {80.0, 200.0}}, {"letter", "C"}, {"number", 1}, {"leaders", {{{"point", {110.0, 170.0}}}}}};
  const auto with = [&](const Json& extra) {
    Json params = base;
    params.update(extra);
    return params;
  };
  t.refused("drawingAnnotation.add", with({{"target", "point"}, {"width", "5"}}), "a datum target point has no size");
  t.refused("drawingAnnotation.add", with({{"target", "line"}}), "a datum target line needs its length (width)");
  t.refused("drawingAnnotation.add", with({{"target", "area"}, {"area", "rectangle"}, {"width", "5"}}), "a rectangular datum target area needs its height");
  t.refused("drawingAnnotation.add", with({{"target", "area"}, {"width", "5"}, {"height", "5"}}), "only a rectangular datum target area has a height");
  t.refused("drawingAnnotation.add", with({{"target", "point"}, {"hatched", true}}), "only a datum target area has a shape and a hatch");
  t.refused("drawingAnnotation.add", with({{"target", "point"}, {"number", 0}}), "the number of a datum target is a whole number from 1 to 99");
  t.refused("drawingAnnotation.add", with({{"target", "area"}, {"width", "0"}}), "the sizes of a datum target are above 0 and at most 10000 mm");
  t.refused("drawingAnnotation.add", with({{"target", "point"}, {"arrow", "dot"}}), "the leader of a datum target has no arrowhead and no stub (ISO 5459)");
  // 10000 mm at 1:2 is 5000 mm on the sheet: refused, its hatch would be thousands of lines.
  t.refused("drawingAnnotation.add", with({{"target", "area"}, {"width", "10000"}}), "a datum target drawn at the scale of its view is at most 1000 mm across on the sheet");
  t.refused("drawingAnnotation.add", with({{"target", "point"}, {"leaders", Json::array()}}), "a datum target has one leader, to the target on the view");

  for (int step = 0; step < 5; ++step) {
    REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  }
  REQUIRE(t.drawing() == empty);
}

TEST_CASE("composite and stacked feature control frames with the modifiers of ISO 1101, between and all around") {
  Holed t;
  const Json top = t.curves(t.top);
  const Json bottom = sourceWhere(top, horizontalAt(150.0));
  using model::drawing::display::advanceOf;
  // A composite position: the pattern located to A B C within 0.5, the holes to each other, oriented to A B, within 0.1.
  t.ok("drawingAnnotation.add", {{"kind", "featureControlFrame"}, {"sheet", t.sheet}, {"origin", {250.0, 200.0}}, {"characteristic", "position"}, {"zone", "diameter"},
                                 {"tolerance", "0.5"}, {"material", "M"}, {"datums", {{{"letter", "A"}}, {{"letter", "B"}}, {{"letter", "C"}}}}, {"composite", true},
                                 {"segments", {{{"zone", "diameter"}, {"tolerance", "0.1"}, {"material", "M"}, {"datums", {{{"letter", "A"}}, {{"letter", "B"}}}}}}}});
  Json laid = t.annotations();
  const Json& composite = laid[0];
  // Two rows of 7, one position symbol spanning them, two circled M; the widest row sets the width.
  const double tolerance = 2.0 * 1.2 + advanceOf("\xC3\x98" "0.5", 3.5) + 0.6 + 1.1 * 3.5;
  REQUIRE(near(composite["box"][3].get<double>() - composite["box"][1].get<double>(), 14.0));
  REQUIRE(near(composite["box"][2].get<double>() - composite["box"][0].get<double>(), 7.0 + tolerance + 3 * 7.0));
  REQUIRE(countWhere(composite["items"], arcOf(0.35 * 3.5)) == 1);
  REQUIRE(countWhere(composite["items"], arcOf(0.55 * 3.5)) == 2);
  REQUIRE(hasText(composite["items"], "\xC3\x98" "0.1"));

  // Stacked frames: parallelism over flatness; the modifiers U, CZ, F and P; between J and K; all over on the leader.
  t.ok("drawingAnnotation.add", {{"kind", "featureControlFrame"}, {"view", t.top}, {"origin", {150.0, 120.0}}, {"characteristic", "parallelism"}, {"tolerance", "0.2"},
                                 {"unequal", "0.05"}, {"cz", true}, {"freeState", true}, {"projected", "25"}, {"between", {{"from", "J"}, {"to", "K"}}}, {"around", "allOver"},
                                 {"datums", {{{"letter", "A"}}}}, {"segments", {{{"characteristic", "flatness"}, {"tolerance", "0.05"}}}},
                                 {"leaders", {{{"reference", {{"source", bottom}}}, {"at", {120.0, 150.0}}}}}});
  laid = t.annotations();
  const Json& stacked = laid[1]["items"];
  for (const char* text : {"0.2", "UZ+0.05", "0.05", "CZ", "F", "P", "25", "J", "K", "A"}) {
    INFO(text);
    REQUIRE(hasText(stacked, text));
  }
  // Two circled modifiers, P and F (UZ is written, as ISO 1101:2017 does); the two circles of all over where the leader bends; the two arrowheads of between and the leader's.
  REQUIRE(countWhere(stacked, arcOf(0.55 * 3.5)) == 2);
  REQUIRE(countWhere(stacked, arcOf(1.5)) == 1);
  REQUIRE(countWhere(stacked, arcOf(2.1)) == 1);
  REQUIRE(countOf(stacked, "fill") == 2);
  REQUIRE(countOf(stacked, "arrow") == 1);
  REQUIRE(countOf(stacked, "polyline") == 2 + 1);
  t.ok("drawingAnnotation.update", {{"id", 2}, {"around", "allAround"}, {"cz", false}});
  REQUIRE(!t.drawing()["annotations"][1].contains("cz"));
  REQUIRE(countWhere(t.annotations()[1]["items"], arcOf(2.1)) == 0);
  roundTrip(t);

  const Json base = {{"kind", "featureControlFrame"}, {"sheet", t.sheet}, {"origin", {250.0, 100.0}}, {"characteristic", "position"}, {"tolerance", "0.5"},
                     {"datums", {{{"letter", "A"}}, {{"letter", "B"}}}}};
  const auto with = [&](const Json& extra) {
    Json params = base;
    params.update(extra);
    return params;
  };
  const Json flat = {{"characteristic", "flatness"}, {"tolerance", "0.1"}};
  t.refused("drawingAnnotation.add", with({{"composite", true}}), "a composite frame has two rows at least: give its lower rows");
  t.refused("drawingAnnotation.add", with({{"characteristic", "parallelism"}, {"composite", true}, {"segments", {{{"tolerance", "0.1"}}}}}),
            "a composite frame is one of position, profile of a line or profile of a surface");
  t.refused("drawingAnnotation.add", with({{"composite", true}, {"segments", {{{"characteristic", "position"}, {"tolerance", "0.1"}}}}}),
            "the lower rows of a composite frame share its symbol: they have no characteristic");
  t.refused("drawingAnnotation.add", with({{"composite", true}, {"segments", {{{"tolerance", "0.1"}, {"datums", {{{"letter", "B"}}}}}}}}),
            "the datums of a lower row of a composite frame repeat the first datums of the row above, in order");
  t.refused("drawingAnnotation.add", with({{"segments", {{{"tolerance", "0.1"}}}}}), "each row of stacked frames has its characteristic");
  t.refused("drawingAnnotation.add", with({{"segments", {{{"characteristic", "flatness"}, {"tolerance", "0.1"}, {"datums", {{{"letter", "A"}}}}}}}}),
            "a form tolerance (straightness, flatness, circularity, cylindricity) has no datum");
  t.refused("drawingAnnotation.add", with({{"segments", Json::array({flat, flat, flat, flat})}}),
            "the rows of a frame below its first are a list of 1 to 3 {characteristic?, tolerance, ...}");
  t.refused("drawingAnnotation.add", with({{"around", "allAround"}}), "all around and all over are marked on a leader: give the frame a leader");
  t.refused("drawingAnnotation.add", with({{"between", {{"from", "J"}, {"to", "J"}}}}), "a between indicator joins two different letters");
  t.refused("drawingAnnotation.add", with({{"unequal", "abc"}}), "the offset of a specified offset zone (UZ) is a decimal number such as 0.05, written as a text");
  t.refused("drawingAnnotation.add", with({{"segments", {{{"characteristic", "flatness"}, {"tolerance", ""}}}}}), "each row of a frame has its tolerance value");
  t.refused("drawingAnnotation.add", with({{"composite", true}, {"segments", {{{"tolerance", "0.5"}}}}}), "each lower row of a composite frame has a smaller tolerance than the row above");
  t.ok("drawingAnnotation.add", with({{"unequal", "-0.1"}}));
  REQUIRE(hasText(t.annotations().back()["items"], "UZ-0.1"));
  t.refused("drawingAnnotation.add", with({{"segments", {{{"characteristic", "flatness"}, {"tolerance", "0.1"}, {"colour", "red"}}}}}), "a row of a frame has no colour");
}

TEST_CASE("every symbol of a drawing text is written in a PDF by its osifont glyph, read back by its ToUnicode map") {
  Holed t;
  // The diameter sign U+2300, depth, counterbore, countersink, multiplication, plus-minus, degree, a circled M, Ø and an accent.
  const std::string symbols = "\xE2\x8C\x80" "10 \xE2\x86\xA7" "5 \xE2\x8C\xB4 \xE2\x8C\xB5 4\xC3\x97 \xC2\xB1" "0.1 45\xC2\xB0 \xE2\x93\x82 \xC3\x98 \xC3\x89";
  t.ok("drawingAnnotation.add", {{"kind", "note"}, {"sheet", t.sheet}, {"origin", {250.0, 250.0}}, {"text", symbols}});
  t.ok("drawingAnnotation.add", {{"kind", "note"}, {"sheet", t.sheet}, {"origin", {250.0, 200.0}}, {"text", "PLAIN \xC3\x98" "8"}});
  // Measured with its own glyph, not that of "?".
  using model::drawing::display::advanceOf;
  REQUIRE(advanceOf("\xE2\x8C\x80", 3.5) != advanceOf("?", 3.5));
  REQUIRE(advanceOf("\xE2\x8C\x80", 3.5) > 0.0);

  const std::string pdf = exported(t, 1);
  REQUIRE(pdf.find("/Subtype /Type0 /BaseFont /osifont /Encoding /Identity-H") != std::string::npos);
  REQUIRE(pdf.find("/Subtype /CIDFontType2") != std::string::npos);
  // A text WinAnsi holds stays in the simple font.
  REQUIRE(pdf.find("(PLAIN \xd8" "8) Tj") != std::string::npos);
  // The ToUnicode map, glyph to character: "<gggg> <uuuu>" lines.
  std::map<unsigned, unsigned> unicode;
  const std::size_t begin = pdf.find("beginbfchar\n");
  const std::size_t end = pdf.find("endbfchar", begin);
  REQUIRE(begin != std::string::npos);
  for (std::size_t at = begin + 12; at + 14 <= end; at += 14) {
    unicode[std::stoul(pdf.substr(at + 1, 4), nullptr, 16)] = static_cast<unsigned>(std::stoul(pdf.substr(at + 8, 4), nullptr, 16));
  }
  const std::size_t shown = pdf.find("BT /F2 ");
  REQUIRE(shown != std::string::npos);
  const std::size_t open = pdf.find('<', shown);
  const std::size_t close = pdf.find("> Tj", open);
  std::vector<unsigned> read;
  for (std::size_t k = open + 1; k + 4 <= close; k += 4) {
    const auto glyph = static_cast<unsigned>(std::stoul(pdf.substr(k, 4), nullptr, 16));
    REQUIRE(unicode.contains(glyph));
    read.push_back(unicode[glyph]);
  }
  const std::vector<unsigned> expected{0x2300, '1', '0', ' ', 0x21A7, '5', ' ', 0x2334, ' ', 0x2335, ' ', '4', 0xD7, ' ', 0xB1, '0', '.', '1', ' ', '4', '5', 0xB0,
                                       ' ',    0x24C2, ' ', 0xD8, ' ', 0xC9};
  REQUIRE(read == expected);
  // Every symbol has a glyph of its own in osifont: none fell back to that of "?".
  REQUIRE(std::count_if(unicode.begin(), unicode.end(), [](const auto& entry) { return entry.second == '?'; }) == 0);
  // SVG writes the characters, DXF escapes them.
  REQUIRE(exported(t, 0).find(symbols) != std::string::npos);
  const std::string dxf = exported(t, 2);
  for (const char* escape : {"\\U+2300", "\\U+21A7", "\\U+2334", "\\U+2335", "\\U+24C2"}) {
    INFO(escape);
    REQUIRE(dxf.find(escape) != std::string::npos);
  }
}

namespace {
// A pin: a cylinder of 20 along Z from 0 to 50 and one of 10 from 40 to 80 on its axis; its drawing at 1:1,
// a front view whose origin is at (100, 100), so that the axis is x = 100 and Z runs up the sheet.
struct Pin {
  Session session{"test"};
  std::uint32_t part = 0;
  std::uint32_t doc = 0;
  std::uint32_t front = 0;
  std::uint32_t top = 0;
  Pin() {
    part = cylinderPart(session, "pin", 20.0, 50.0);
    REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "cylinder"}, {"params", {{"point", {0.0, 0.0, 40.0}}, {"diameter", 10.0}, {"height", 40.0}}}})).empty());
    const Json created = call(session, "drawing.create", {{"part", part}, {"sheet", {{"scale", "1:1"}}}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    front = ok("drawingView.add", {{"sheet", created["sheet"]}, {"orientation", "front"}, {"origin", {100.0, 100.0}}})["id"].get<std::uint32_t>();
    top = ok("drawingView.add", {{"sheet", created["sheet"]}, {"orientation", "top"}, {"origin", {250.0, 100.0}}})["id"].get<std::uint32_t>();
  }
  Json ok(const std::string& method, Json params) {
    params["doc"] = doc;
    Json result = call(session, method, params);
    INFO(method << " " << result.dump());
    REQUIRE(errorOf(result).empty());
    return result;
  }
  // The silhouette of the front view at x on the sheet.
  Json outlineAt(double x) {
    const Json laid = ok("drawingView.curves", {{"id", front}});
    for (const Json& curve : laid["curves"]["visibleSilhouette"]) {
      if (curve["type"] == "line" && near(curve["start"][0], x) && near(curve["end"][0], x)) {
        return curve["source"];
      }
    }
    FAIL("no silhouette at x = " << x);
    return {};
  }
  Json annotations() { return ok("drawingAnnotation.list", Json::object())["annotations"]; }
};

double low(const Json& laid) { return std::min(laid["start"][1].get<double>(), laid["end"][1].get<double>()); }
double high(const Json& laid) { return std::max(laid["start"][1].get<double>(), laid["end"][1].get<double>()); }

std::function<bool(const Json&)> circleAt(double x, double y) {
  return [x, y](const Json& c) { return c["type"] == "circle" && near(c["center"][0], x) && near(c["center"][1], y); };
}

Json boltPoints(double pitch) {
  Json points = Json::array();
  for (const auto& [dx, dy] : std::vector<std::pair<double, double>>{{pitch, 0.0}, {0.0, pitch}, {-pitch, 0.0}, {0.0, -pitch}}) {
    points.push_back({{"type", "point"}, {"at", {50.0 + dx, 30.0 + dy, 20.0}}});
  }
  Json params = holeParams(6.0);
  params["points"] = points;
  return params;
}
}  // namespace

TEST_CASE("a 3D centreline runs along the axis of coaxial faces past the outline, follows the part and is retained") {
  Pin t;
  // Either outline of a face stands for its axis.
  const Json wide = t.outlineAt(110.0);
  const Json narrow = t.outlineAt(95.0);
  REQUIRE(t.ok("drawingAnnotation.add", {{"kind", "centerline3d"}, {"view", t.front}, {"references", {{{"source", wide}, {"near", {110.0, 120.0}}}}}})["id"] == 1);
  t.ok("drawingAnnotation.add", {{"kind", "centerline3d"}, {"view", t.front}, {"references", {{{"source", wide}, {"near", {110.0, 120.0}}}, {{"source", narrow}, {"near", {95.0, 160.0}}}}}, {"extension", 5.0}});
  REQUIRE_FALSE(t.ok("doc.state", Json::object())["drawing"]["annotations"][0]["references"][0].contains("near"));
  Json laid = t.annotations();
  // From z = 0 to 50, 3 past each end, on x = 100.
  REQUIRE(near(laid[0]["start"][0], 100.0));
  REQUIRE(near(laid[0]["end"][0], 100.0));
  REQUIRE(near(low(laid[0]), 97.0));
  REQUIRE(near(high(laid[0]), 153.0));
  REQUIRE(laid[0]["items"].size() == 2);
  for (const Json& item : laid[0]["items"]) {
    REQUIRE(item["dash"] == "chain");
  }
  // Aligned over both faces, z = 0 to 80, 5 past each end.
  REQUIRE(near(low(laid[1]), 95.0));
  REQUIRE(near(high(laid[1]), 185.0));

  // The pin made longer: the centreline follows.
  REQUIRE(errorOf(call(t.session, "feature.update", {{"doc", t.part}, {"id", 1}, {"params", {{"diameter", 24.0}, {"height", 60.0}}}})).empty());
  laid = t.annotations();
  REQUIRE(near(high(laid[0]), 163.0));
  REQUIRE(laid[0]["state"] == "upToDate");

  // The narrow cylinder suppressed: the aligned centreline is retained where it was when made.
  REQUIRE(errorOf(call(t.session, "feature.suppress", {{"doc", t.part}, {"id", 2}, {"suppressed", true}})).empty());
  laid = t.annotations();
  REQUIRE(laid[1]["state"] == "retained");
  REQUIRE(near(high(laid[1]), 185.0));
  REQUIRE(laid[0]["state"] == "upToDate");
  REQUIRE(errorOf(call(t.session, "feature.suppress", {{"doc", t.part}, {"id", 2}, {"suppressed", false}})).empty());

  // Edited: the extension; saved and opened again as it was.
  t.ok("drawingAnnotation.update", {{"id", 1}, {"extension", 10.0}});
  REQUIRE(near(low(t.annotations()[0]), 90.0));
  const Json saved = call(t.session, "doc.save", {{"doc", t.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "drawingAnnotation.list", {{"doc", opened["doc"]}})["annotations"] == t.annotations());

  // Seen end on, from the top, a cylinder takes a center mark instead.
  Json topOutline;
  const Json topCurves = t.ok("drawingView.curves", {{"id", t.top}});
  for (const Json& curve : topCurves["curves"]["visibleSharp"]) {
    topOutline = curve["type"] == "circle" ? curve["source"] : topOutline;
  }
  const Json result = call(t.session, "drawingAnnotation.add", {{"doc", t.doc}, {"kind", "centerline3d"}, {"view", t.top}, {"references", {{{"source", topOutline}}}}});
  REQUIRE(errorOf(result) == "the axis of a 3D centreline is seen end on: mark its centre with a center mark");
}

TEST_CASE("bolt circle and circular centrelines pass through hole centres, full or counterclockwise, and follow the holes") {
  Holed t;
  REQUIRE(errorOf(call(t.session, "feature.add", {{"doc", t.part}, {"type", "hole"}, {"params", boltPoints(20.0)}})).empty());
  const Json top = t.curves(t.top);
  // At 1:2 the holes are 10 about (125, 165), the first on the right.
  const Json east = sourceWhere(top, circleAt(135.0, 165.0));
  const Json north = sourceWhere(top, circleAt(125.0, 175.0));
  const Json west = sourceWhere(top, circleAt(115.0, 165.0));
  const Json south = sourceWhere(top, circleAt(125.0, 155.0));
  t.ok("drawingAnnotation.add", {{"kind", "boltCircle"}, {"view", t.top}, {"references", {{{"source", east}}, {{"source", north}}, {{"source", west}}, {{"source", south}}}}});
  t.ok("drawingAnnotation.add", {{"kind", "circularCenterline"}, {"view", t.top}, {"full", false},
                                 {"references", {{{"source", east}, {"point", "center"}}, {{"source", north}}, {{"source", west}}}}});
  t.ok("drawingAnnotation.add", {{"kind", "symmetricalCenterline"}, {"view", t.top},
                                 {"references", {{{"source", west}, {"point", "center"}}, {{"source", east}, {"point", "center"}}}}});
  Json laid = t.annotations();
  REQUIRE(near(laid[0]["center"][0], 125.0));
  REQUIRE(near(laid[0]["center"][1], 165.0));
  REQUIRE(near(laid[0]["radius"], 10.0));
  // The pitch circle and a radial line each side of each hole, over its radius of 1.5 and on by 3.
  REQUIRE(countOf(laid[0]["items"], "arc") == 1);
  REQUIRE(countOf(laid[0]["items"], "line") == 8);
  for (const Json& item : laid[0]["items"]) {
    REQUIRE(item["dash"] == "chain");
  }
  REQUIRE(near(laid[0]["marks"][0]["angle"], 0.0));
  REQUIRE(near(laid[0]["marks"][0]["reach"], 4.5));
  // From the first centre counterclockwise to the last, on by 3 mm of arc at each end.
  const double over = 3.0 / 10.0 * 180.0 / std::numbers::pi;
  REQUIRE(laid[1]["full"] == false);
  REQUIRE(near(laid[1]["startAngle"], -over));
  REQUIRE(near(laid[1]["endAngle"], 180.0 + over));
  REQUIRE(countOf(laid[1]["items"], "line") == 0);
  // From west to east, on by 3, two strokes 6 long and 1.5 apart square to it at each end.
  REQUIRE(near(laid[2]["start"][0], 112.0));
  REQUIRE(near(laid[2]["end"][0], 138.0));
  REQUIRE(near(laid[2]["start"][1], 165.0));
  std::vector<double> strokes;
  for (const Json& item : laid[2]["items"]) {
    if (item["kind"] == "line" && !item.contains("dash")) {
      REQUIRE(near(item["points"][0][0], item["points"][1][0].get<double>()));
      REQUIRE(near(std::abs(item["points"][1][1].get<double>() - item["points"][0][1].get<double>()), 6.0));
      strokes.push_back(item["points"][0][0].get<double>());
    }
  }
  std::sort(strokes.begin(), strokes.end());
  REQUIRE(strokes.size() == 4);
  REQUIRE(near(strokes[0], 114.25));
  REQUIRE(near(strokes[1], 115.75));
  REQUIRE(near(strokes[3], 135.75));

  // The holes moved out to a pitch radius of 25: the circles follow, the symmetry line too.
  REQUIRE(errorOf(call(t.session, "feature.update", {{"doc", t.part}, {"id", 3}, {"params", boltPoints(25.0)}})).empty());
  laid = t.annotations();
  REQUIRE(near(laid[0]["radius"], 12.5));
  REQUIRE(near(laid[1]["radius"], 12.5));
  REQUIRE(near(laid[2]["end"][0], 140.5));
  REQUIRE(laid[0]["state"] == "upToDate");

  // The holes suppressed: retained as measured when made.
  REQUIRE(errorOf(call(t.session, "feature.suppress", {{"doc", t.part}, {"id", 3}, {"suppressed", true}})).empty());
  laid = t.annotations();
  REQUIRE(laid[0]["state"] == "retained");
  REQUIRE(near(laid[0]["radius"], 10.0));
  REQUIRE(errorOf(call(t.session, "feature.suppress", {{"doc", t.part}, {"id", 3}, {"suppressed", false}})).empty());

  // Saved and opened again; each step undone.
  const Json saved = call(t.session, "doc.save", {{"doc", t.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "drawingAnnotation.list", {{"doc", opened["doc"]}})["annotations"] == t.annotations());
  for (int step = 0; step < 3; ++step) {
    REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  }
  REQUIRE(t.annotations().empty());

  // Refused: two centres, centres in a line, a centre off the circle, one end.
  const Json centre = sourceWhere(top, circleOf(5.0));
  t.refused("drawingAnnotation.add", {{"kind", "boltCircle"}, {"view", t.top}, {"references", {{{"source", east}}, {{"source", west}}}}},
            "a bolt circle or circular centreline references 3 to 32 circles, arcs or points");
  t.refused("drawingAnnotation.add", {{"kind", "boltCircle"}, {"view", t.top}, {"references", {{{"source", east}}, {{"source", centre}}, {{"source", west}}}}},
            "the first three centres of a circular centreline lie on one line");
  t.refused("drawingAnnotation.add", {{"kind", "circularCenterline"}, {"view", t.top}, {"references", {{{"source", east}}, {{"source", north}}, {{"source", west}}, {{"source", centre}}}}},
            "every centre of a circular centreline lies on the circle through the first three");
  t.refused("drawingAnnotation.add", {{"kind", "symmetricalCenterline"}, {"view", t.top}, {"references", {{{"source", east}}}}},
            "a symmetrical centreline references a start and an end point");
}

TEST_CASE("Automatic Centerline marks the holes seen end on and the cylinders seen from the side, once, in one step") {
  Holed t;
  REQUIRE(errorOf(call(t.session, "feature.add", {{"doc", t.part}, {"type", "hole"}, {"params", boltPoints(20.0)}})).empty());
  const Json made = t.ok("drawingAnnotation.automatic", {{"views", {t.top}}})["annotations"];
  // The hole of 20 and the four of 6; nothing in the front view, where hidden lines are not drawn.
  REQUIRE(made.size() == 5);
  Json laid = t.annotations();
  for (const Json& one : laid) {
    REQUIRE(one["kind"] == "centerMark");
  }
  REQUIRE(t.ok("drawingAnnotation.automatic", {{"views", {t.top, t.front}}})["annotations"].empty());
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  REQUIRE(t.annotations().empty());

  Pin pin;
  const Json pinMade = pin.ok("drawingAnnotation.automatic", {{"views", {pin.front, pin.top}}, {"extension", 4.0}})["annotations"];
  // From the side, one centreline over both coaxial cylinders; from the top, one mark on the larger circle.
  REQUIRE(pinMade.size() == 2);
  laid = pin.annotations();
  REQUIRE(laid[0]["kind"] == "centerline3d");
  REQUIRE(near(low(laid[0]), 96.0));
  REQUIRE(near(high(laid[0]), 184.0));
  REQUIRE(laid[1]["kind"] == "centerMark");
  REQUIRE(near(laid[1]["radius"], 10.0));
  const Json bad = call(pin.session, "drawingAnnotation.automatic", {{"doc", pin.doc}, {"views", Json::array()}});
  REQUIRE(errorOf(bad) == "views are 1 to 64 views of the drawing");
}

TEST_CASE("a 3D centreline stops at the boundary of a detail view and reaches over a saddle end") {
  Pin t;
  const auto detail = t.ok("drawingView.add", {{"type", "detail"}, {"parent", t.front}, {"center", {0.0, 25.0}}, {"radius", 15.0}, {"origin", {300.0, 100.0}}, {"scale", "2:1"}})["id"];
  Json outline;
  const Json curves = t.ok("drawingView.curves", {{"id", detail}});
  for (const Json& curve : curves["curves"]["visibleSilhouette"]) {
    outline = curve["type"] == "line" && near(curve["start"][0], 320.0) ? curve["source"] : outline;
  }
  REQUIRE_FALSE(outline.is_null());
  t.ok("drawingAnnotation.add", {{"kind", "centerline3d"}, {"view", detail}, {"references", {{{"source", outline}, {"near", {320.0, 100.0}}}}}});
  // The axis, z = 0 to 80 and on by 3, cut at the circle of radius 15 at 2:1 about (300, 100).
  const Json laid = t.annotations()[0];
  REQUIRE(near(laid["start"][0], 300.0));
  REQUIRE(near(low(laid), 70.0));
  REQUIRE(near(high(laid), 130.0));

  // A pin of 20 whose top a cross bore of 40 along X, its axis at z = 60, cuts into a saddle: lowest at
  // z = 40 where the outlines are, highest at 60 - sqrt(300) on the faces seen from the front.
  Session session{"test"};
  const auto part = cylinderPart(session, "saddle", 20.0, 50.0);
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "cylinder"},
                                                {"params", {{"axis", {{"type", "vector"}, {"point", {-30.0, 0.0, 60.0}}, {"direction", {1.0, 0.0, 0.0}}}}, {"diameter", 40.0}, {"height", 60.0}, {"boolean", "subtract"}}}})).empty());
  const Json created = call(session, "drawing.create", {{"part", part}, {"sheet", {{"scale", "1:1"}}}});
  const auto doc = created["doc"].get<std::uint32_t>();
  const auto front = call(session, "drawingView.add", {{"doc", doc}, {"sheet", created["sheet"]}, {"orientation", "front"}, {"origin", {100.0, 100.0}}})["id"];
  Json side;
  const Json frontCurves = call(session, "drawingView.curves", {{"doc", doc}, {"id", front}});
  for (const Json& curve : frontCurves["curves"]["visibleSilhouette"]) {
    side = curve["type"] == "line" && near(curve["start"][0], 110.0) ? curve["source"] : side;
  }
  REQUIRE_FALSE(side.is_null());
  const Json added = call(session, "drawingAnnotation.add", {{"doc", doc}, {"kind", "centerline3d"}, {"view", front}, {"references", {{{"source", side}, {"near", {110.0, 120.0}}}}}});
  INFO(added.dump());
  REQUIRE(errorOf(added).empty());
  const Json axis = call(session, "drawingAnnotation.list", {{"doc", doc}})["annotations"][0];
  REQUIRE(std::abs(high(axis) - (100.0 + 60.0 - std::sqrt(300.0) + 3.0)) < 0.01);
  REQUIRE(near(low(axis), 97.0));
}

TEST_CASE("a partial circular centreline refuses centres out of counterclockwise order, and one centre picked twice") {
  Holed t;
  REQUIRE(errorOf(call(t.session, "feature.add", {{"doc", t.part}, {"type", "hole"}, {"params", boltPoints(20.0)}})).empty());
  const Json top = t.curves(t.top);
  const Json east = sourceWhere(top, circleAt(135.0, 165.0));
  const Json west = sourceWhere(top, circleAt(115.0, 165.0));
  const Json south = sourceWhere(top, circleAt(125.0, 155.0));
  const Json north = sourceWhere(top, circleAt(125.0, 175.0));
  // Clockwise: south is not on the counterclockwise arc from east to west.
  t.refused("drawingAnnotation.add", {{"kind", "circularCenterline"}, {"view", t.top}, {"full", false}, {"references", {{{"source", east}}, {{"source", south}}, {{"source", west}}}}},
            "a partial circular centreline runs counterclockwise from the first centre to the last: pick the centres in that order");
  // Whole, the order does not matter; made partial afterwards, it is refused the same.
  t.ok("drawingAnnotation.add", {{"kind", "circularCenterline"}, {"view", t.top}, {"references", {{{"source", east}}, {{"source", south}}, {{"source", west}}}}});
  t.refused("drawingAnnotation.update", {{"id", 1}, {"full", false}},
            "a partial circular centreline runs counterclockwise from the first centre to the last: pick the centres in that order");
  t.refused("drawingAnnotation.add", {{"kind", "boltCircle"}, {"view", t.top}, {"references", {{{"source", east}}, {{"source", north}}, {{"source", west}}, {{"source", east}, {"point", "center"}}}}},
            "two centres of a circular centreline are one: each hole or point is picked once");
}

TEST_CASE("Automatic Centerline leaves a centre or an axis the view marks already") {
  Holed t;
  const Json top = t.curves(t.top);
  t.ok("drawingAnnotation.add", {{"kind", "centerMark"}, {"view", t.top}, {"references", {{{"source", sourceWhere(top, circleOf(5.0))}}}}});
  REQUIRE(errorOf(call(t.session, "feature.add", {{"doc", t.part}, {"type", "hole"}, {"params", boltPoints(20.0)}})).empty());
  // The hole of 20 is marked: only the four of 6 are added.
  REQUIRE(t.ok("drawingAnnotation.automatic", {{"views", {t.top}}})["annotations"].size() == 4);

  Pin pin;
  pin.ok("drawingAnnotation.add", {{"kind", "centerline3d"}, {"view", pin.front}, {"references", {{{"source", pin.outlineAt(95.0)}, {"near", {95.0, 160.0}}}}}});
  // The axis has a centreline already, over the narrow cylinder only: the wide one, on the same line, is left.
  const Json made = pin.ok("drawingAnnotation.automatic", {{"views", {pin.front, pin.top}}})["annotations"];
  REQUIRE(made.size() == 1);
  REQUIRE(pin.annotations()[1]["kind"] == "centerMark");
}

namespace {
// The note `id` as the list lays it out.
Json laidNote(Holed& t, std::uint32_t id) {
  for (const Json& one : t.annotations()) {
    if (one.at("id") == id) {
      return one;
    }
  }
  FAIL("no note " << id);
  return {};
}
std::size_t countItems(const Json& laid, const std::string& kind) {
  return static_cast<std::size_t>(std::count_if(laid["items"].begin(), laid["items"].end(), [&](const Json& item) { return item.value("kind", "") == kind; }));
}
}  // namespace

TEST_CASE("a note reads attribute and expression references, live, an unknown one marked") {
  Holed t;
  REQUIRE(errorOf(call(t.session, "expression.add", {{"doc", t.part}, {"name", "len"}, {"formula", "12.5"}})).empty());
  REQUIRE(errorOf(call(t.session, "expression.add", {{"doc", t.part}, {"name", "frac"}, {"formula", "0.25"}})).empty());
  REQUIRE(errorOf(call(t.session, "body.setAttributes", {{"doc", t.part}, {"body", 1}, {"attributes", {{"material", "S235"}}}})).empty());
  const std::string text =
      "SHEET <W@$SH_SHEET_NUMBER>/<W@$SH_NUMBER_OF_SHEETS> SCALE <W@scale>\nMAT <W&@material> L=<X@len> <X0.3@len> <X0.1@len> <XA@len> <X0.2@frac>\n<W@COLOUR> <X@nope> <X@other::len> a<b";
  const auto id = t.ok("drawingAnnotation.add", {{"kind", "note"}, {"sheet", t.sheet}, {"origin", {250.0, 250.0}}, {"text", text}})["id"].get<std::uint32_t>();
  Json laid = laidNote(t, id);
  // The stored text is the one typed; what is drawn reads the references.
  CHECK(laid["text"] == text);
  CHECK(laid["resolved"] == "SHEET 1/1 SCALE 1:2\nMAT S235 L=12.5 12.500 12.5 len = 12.5 .25\n[?W@COLOUR] [?X@nope] [?X@other::len] a<b");
  CHECK(laid["unresolved"] == Json::array({"W@COLOUR", "X@nope", "X@other::len"}));
  CHECK(countItems(laid, "text") == 3);

  // The part and the drawing change: the note follows without being edited.
  REQUIRE(errorOf(call(t.session, "expression.update", {{"doc", t.part}, {"name", "len"}, {"formula", "40/3"}})).empty());
  REQUIRE(errorOf(call(t.session, "body.setAttributes", {{"doc", t.part}, {"body", 1}, {"attributes", {{"material", "AlMg3"}}}})).empty());
  t.ok("sheet.add", Json::object());
  t.ok("sheet.update", {{"id", t.sheet}, {"scale", "1:5"}});
  laid = laidNote(t, id);
  CHECK(laid["resolved"] == "SHEET 1/2 SCALE 1:5\nMAT AlMg3 L=13.333333 13.333 13.3 len = 40/3 .25\n[?W@COLOUR] [?X@nope] [?X@other::len] a<b");

  // The Insert Attribute and Expression lists.
  const Json listed = t.ok("drawingAnnotation.references", {{"sheet", t.sheet}});
  const auto has = [&](const char* reference, const char* value) {
    return std::any_of(listed["attributes"].begin(), listed["attributes"].end(), [&](const Json& one) { return one["reference"] == reference && one["value"] == value; });
  };
  CHECK(has("<W@$SH_SHEET_NUMBER>", "1"));
  CHECK(has("<W@$SH_NUMBER_OF_SHEETS>", "2"));
  CHECK(has("<W@$SH_SHEET_SCALE_DENOMINATOR>", "5"));
  CHECK(has("<W@material>", "AlMg3"));
  REQUIRE(listed["expressions"].size() == 2);
  CHECK(listed["expressions"][0]["reference"] == "<X@len>");
  CHECK(near(listed["expressions"][0]["value"].get<double>(), 40.0 / 3.0));
  t.refused("drawingAnnotation.references", {{"sheet", 999}}, "the drawing has no sheet 999");

  // Undone, the scale is that of before, and the note with it.
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  CHECK(laidNote(t, id)["resolved"].get<std::string>().starts_with("SHEET 1/2 SCALE 1:2\n"));
}

TEST_CASE("a note's symbols are osifont glyphs, its arc length mark an arc, its alignment and underline drawn and kept") {
  Holed t;
  using model::drawing::display::advanceOf;
  // The drafting and GD&T symbols of the palette: each has a glyph of its own in osifont.
  for (const char* symbol : {"\xE2\x8C\x80", "\xE2\x96\xA1", "\xC2\xB1", "\xC2\xB0", "\xE2\x8C\xB4", "\xE2\x8C\xB5", "\xE2\x86\xA7", "\xE2\x8F\xA4", "\xE2\x8F\xA5", "\xE2\x97\x8B",
                             "\xE2\x8C\xAD", "\xE2\x8C\x92", "\xE2\x8C\x93", "\xE2\x88\xA5", "\xE2\x9F\x82", "\xE2\x88\xA0", "\xE2\x8C\x96", "\xE2\x97\x8E", "\xE2\x8C\xAF", "\xE2\x86\x97",
                             "\xE2\x8C\xB0", "\xE2\x93\x82", "\xE2\x93\x81", "\xE2\x93\x88", "\xE2\x93\x85", "\xE2\x92\xBB", "\xE2\x93\x89", "\xE2\x93\x8A", "\xE2\x92\xBA", "\xC3\x97"}) {
    INFO(symbol);
    CHECK(advanceOf(symbol, 3.5) > 0.5);
    CHECK(advanceOf(symbol, 3.5) != advanceOf("?", 3.5));
  }
  // The arc length mark then 12, centred over a longer line and underlined, 5 high.
  const auto id = t.ok("drawingAnnotation.add", {{"kind", "note"},
                                                 {"sheet", t.sheet},
                                                 {"origin", {250.0, 250.0}},
                                                 {"text", "\xE2\x8C\xA2" "12\nWIDE LINE"},
                                                 {"height", 5.0},
                                                 {"underline", true},
                                                 {"align", "center"}})["id"]
                      .get<std::uint32_t>();
  const Json laid = laidNote(t, id);
  REQUIRE(countItems(laid, "text") == 2);
  // The mark: one arc on a chord of 4 (0.8 of the height) rising 1.5 (0.3), its top 4.5 above the foot.
  const auto arc = std::find_if(laid["items"].begin(), laid["items"].end(), [](const Json& item) { return item.contains("radius"); });
  REQUIRE(arc != laid["items"].end());
  const double radius = (*arc)["radius"].get<double>();
  CHECK(near(radius, (2.0 * 2.0 + 1.5 * 1.5) / 3.0));
  const double wide = advanceOf("WIDE LINE", 5.0);
  const double first = 5.0 + advanceOf("12", 5.0);
  const double left = 250.0 + (wide - first) / 2.0;
  CHECK(near((*arc)["center"][0].get<double>(), left + 2.5));
  CHECK(near((*arc)["center"][1].get<double>() + radius, 250.0 - 5.0 + 4.5));
  // The text after the mark starts one height further.
  const auto text = std::find_if(laid["items"].begin(), laid["items"].end(), [](const Json& item) { return item.value("text", "") == "12"; });
  REQUIRE(text != laid["items"].end());
  CHECK(near((*text)["at"][0].get<double>(), left + 5.0));
  // Two underlines, each as long as its line, a quarter of the height under its foot.
  std::vector<double> lengths;
  for (const Json& item : laid["items"]) {
    if (item.value("kind", "") == "line" && item["points"][0][1] == item["points"][1][1]) {
      lengths.push_back(item["points"][1][0].get<double>() - item["points"][0][0].get<double>());
    }
  }
  REQUIRE(lengths.size() == 2);
  CHECK(near(lengths[0], first));
  CHECK(near(lengths[1], wide));
  t.refused("drawingAnnotation.update", {{"id", id}, {"align", "justify"}}, "the alignment of a note is one of left, center, right");

  // Saved and reopened: the text, its settings and what it reads.
  const auto refs = t.ok("drawingAnnotation.add", {{"kind", "note"}, {"sheet", t.sheet}, {"origin", {250.0, 200.0}}, {"text", "<W@$SH_SHEET_NUMBER>/<W@$SH_NUMBER_OF_SHEETS> <W@title>"}})["id"]
                        .get<std::uint32_t>();
  const std::string before = laidNote(t, refs)["resolved"].get<std::string>();
  CHECK(before == "1/1 holed");
  const Json saved = call(t.session, "doc.save", {{"doc", t.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  const Json list = call(other, "drawingAnnotation.list", {{"doc", opened["doc"]}})["annotations"];
  REQUIRE(list.size() == 2);
  CHECK(list[0]["items"] == laid["items"]);
  CHECK(list[0]["underline"] == true);
  CHECK(list[0]["align"] == "center");
  CHECK(list[1]["resolved"] == before);
}

TEST_CASE("a note's resolved text and symbols are what the PDF, SVG and DXF write") {
  Holed t;
  REQUIRE(errorOf(call(t.session, "expression.add", {{"doc", t.part}, {"name", "d"}, {"formula", "8"}})).empty());
  // Position, then a diameter of d, then a circled M.
  t.ok("drawingAnnotation.add", {{"kind", "note"}, {"sheet", t.sheet}, {"origin", {250.0, 250.0}}, {"text", "\xE2\x8C\x96 \xE2\x8C\x80<X@d> \xE2\x93\x82"}});
  const std::string pdf = exported(t, 1);
  std::map<unsigned, unsigned> unicode;
  const std::size_t begin = pdf.find("beginbfchar\n");
  const std::size_t end = pdf.find("endbfchar", begin);
  REQUIRE(begin != std::string::npos);
  for (std::size_t at = begin + 12; at + 14 <= end; at += 14) {
    unicode[std::stoul(pdf.substr(at + 1, 4), nullptr, 16)] = static_cast<unsigned>(std::stoul(pdf.substr(at + 8, 4), nullptr, 16));
  }
  const std::size_t shown = pdf.find("BT /F2 ");
  REQUIRE(shown != std::string::npos);
  const std::size_t open = pdf.find('<', shown);
  const std::size_t close = pdf.find("> Tj", open);
  std::vector<unsigned> read;
  for (std::size_t k = open + 1; k + 4 <= close; k += 4) {
    read.push_back(unicode.at(static_cast<unsigned>(std::stoul(pdf.substr(k, 4), nullptr, 16))));
  }
  CHECK(read == std::vector<unsigned>{0x2316, ' ', 0x2300, '8', ' ', 0x24C2});
  CHECK(exported(t, 0).find("\xE2\x8C\x96 \xE2\x8C\x80" "8 \xE2\x93\x82") != std::string::npos);
  const std::string dxf = exported(t, 2);
  CHECK(dxf.find("\\U+2316 \\U+2300" "8 \\U+24C2") != std::string::npos);
  CHECK(dxf.find("X@d") == std::string::npos);
}

TEST_CASE("a note's references never overrun nor lose the note: wide formats, huge values, nested references, part names, scales") {
  Holed t;
  for (const auto& [name, formula] : std::vector<std::pair<const char*, const char*>>{{"len", "12.5"}, {"big", "10^70"}, {"v", "-0.04"}, {"huge", "2000000000"}}) {
    REQUIRE(errorOf(call(t.session, "expression.add", {{"doc", t.part}, {"name", name}, {"formula", formula}})).empty());
  }
  REQUIRE(errorOf(t.run("drawing.updateTitleBlock", {{"fields", {{"title", "Bracket"}}}})).empty());
  const std::string text = "<X0.99@len>|<X12.2@len>|<X0.0@big>|<X0.1@v>|<X1.1@v>|<X@huge>|<X@<W@x>>|<W@$SH_PART_NAME>|<W@$SH_MASTER_PART_NAME>|<W@title>|"
                           "<W@$SH_SHEET_SCALE_NUMERATOR>:<W@$SH_SHEET_SCALE_DENOMINATOR>";
  const auto id = t.ok("drawingAnnotation.add", {{"kind", "note"}, {"sheet", t.sheet}, {"origin", {250.0, 250.0}}, {"text", text}})["id"].get<std::uint32_t>();
  const Json laid = laidNote(t, id);
  REQUIRE_FALSE(laid.value("failed", false));
  const std::string resolved = laid["resolved"].get<std::string>();
  // At most 6 decimals; a width of two digits pads on the left; 1e70 written whole; a value that rounds to zero has no sign.
  const std::size_t first = resolved.find('|', 22);
  const std::size_t second = resolved.find('|', first + 1);
  CHECK(resolved.substr(0, first + 1) == "12.500000|       12.50|");
  CHECK(second - first - 1 == 71);
  CHECK(resolved[first + 1] == '1');
  CHECK(resolved.substr(second) == "|.0|0.0|2000000000|[?X@<W@x>]|holed|holed|Bracket|1:2");
  CHECK(laid["unresolved"] == Json::array({"X@<W@x>"}));
  CHECK(countItems(laid, "text") == 1);
}

TEST_CASE("every glyph of the note palette has its own CID in the PDF") {
  Holed t;
  const std::vector<unsigned> palette{0x2300, 0x25A1, 0xB1,   0xB0,   0x2334, 0x2335, 0x21A7, 0xD7,   0x23E4, 0x23E5, 0x25CB, 0x232D, 0x2312, 0x2313, 0x2225, 0x27C2,
                                      0x2220, 0x2316, 0x25CE, 0x232F, 0x2197, 0x2330, 0x24C2, 0x24C1, 0x24C8, 0x24C5, 0x24BB, 0x24C9, 0x24CA, 0x24BA};
  std::string text;
  for (const unsigned cp : palette) {
    if (cp < 0x800) {
      text += static_cast<char>(0xC0 | (cp >> 6));
      text += static_cast<char>(0x80 | (cp & 0x3F));
    } else {
      text += static_cast<char>(0xE0 | (cp >> 12));
      text += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
      text += static_cast<char>(0x80 | (cp & 0x3F));
    }
  }
  t.ok("drawingAnnotation.add", {{"kind", "note"}, {"sheet", t.sheet}, {"origin", {150.0, 250.0}}, {"text", text}});
  const std::string pdf = exported(t, 1);
  std::map<unsigned, unsigned> unicode;
  const std::size_t begin = pdf.find("beginbfchar\n");
  const std::size_t end = pdf.find("endbfchar", begin);
  REQUIRE(begin != std::string::npos);
  for (std::size_t at = begin + 12; at + 14 <= end; at += 14) {
    unicode[std::stoul(pdf.substr(at + 1, 4), nullptr, 16)] = static_cast<unsigned>(std::stoul(pdf.substr(at + 8, 4), nullptr, 16));
  }
  const std::size_t shown = pdf.find("BT /F2 ");
  REQUIRE(shown != std::string::npos);
  const std::size_t open = pdf.find('<', shown);
  const std::size_t close = pdf.find("> Tj", open);
  std::vector<unsigned> read;
  std::set<unsigned> glyphs;
  for (std::size_t k = open + 1; k + 4 <= close; k += 4) {
    const auto glyph = static_cast<unsigned>(std::stoul(pdf.substr(k, 4), nullptr, 16));
    glyphs.insert(glyph);
    read.push_back(unicode.at(glyph));
  }
  // Each symbol by its own glyph, none the notdef glyph 0.
  CHECK(read == palette);
  CHECK(glyphs.size() == palette.size());
  CHECK_FALSE(glyphs.contains(0));
}

TEST_CASE("a weld on both sides draws a symbol each side of the reference line and no identification line") {
  Holed t;
  t.ok("drawingAnnotation.add", {{"kind", "weld"}, {"sheet", t.sheet}, {"origin", {220.0, 120.0}}, {"symbol", "fillet"}, {"side", "both"}, {"size", "a5"},
                                 {"otherSize", "a4"}, {"otherLength", "50"}, {"leaders", {{{"point", {200.0, 110.0}}}}}});
  t.ok("drawingAnnotation.add", {{"kind", "weld"}, {"sheet", t.sheet}, {"origin", {220.0, 60.0}}, {"symbol", "singleV"}, {"side", "both"},
                                 {"otherSymbol", "singleBevel"}, {"leaders", {{{"point", {200.0, 50.0}}}}}});
  const Json laid = t.annotations();
  REQUIRE(laid.size() == 2);
  const Json& fillets = laid[0]["items"];
  INFO(fillets.dump());
  REQUIRE(hasText(fillets, "a5"));
  REQUIRE(hasText(fillets, "a4"));
  REQUIRE(hasText(fillets, "50"));
  REQUIRE(countOf(fillets, "polyline") == 2);
  for (const Json& item : fillets) {
    REQUIRE(item.value("dash", "") != "dashed");
  }
  // One fillet above the reference line, the other below, mirrored about it.
  std::vector<double> heights;
  for (const Json& item : fillets) {
    if (item["kind"] == "polyline") {
      double farthest = 0.0;
      for (const Json& point : item["points"]) {
        const double off = point[1].get<double>() - 120.0;
        farthest = std::abs(off) > std::abs(farthest) ? off : farthest;
      }
      heights.push_back(farthest);
    }
  }
  REQUIRE(heights.size() == 2);
  REQUIRE(heights[0] * heights[1] < 0.0);
  REQUIRE(near(std::abs(heights[0]), std::abs(heights[1])));
  REQUIRE(countOf(laid[1]["items"], "polyline") == 2);
  t.refused("drawingAnnotation.add", {{"kind", "weld"}, {"sheet", t.sheet}, {"origin", {10.0, 10.0}}, {"symbol", "fillet"}, {"side", "both"}, {"otherSymbol", "cross"},
                                      {"leaders", {{{"point", {0.0, 0.0}}}}}},
            "a weld symbol is fillet, squareButt, singleV, singleBevel, singleU, spot, plug or seam");
}
