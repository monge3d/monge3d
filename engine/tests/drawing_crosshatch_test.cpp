// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <numbers>
#include <set>
#include <span>
#include <string>
#include <vector>

#include "assembly_support.hpp"
#include "drawing_crosshatch.hpp"

using namespace assembled;
namespace hatching = model::drawing::hatching;

namespace {

using Flat = hatching::Flat;

std::size_t occurrences(const std::string& text, const std::string& what) {
  std::size_t count = 0;
  for (std::size_t at = text.find(what); at != std::string::npos; at = text.find(what, at + what.size())) {
    ++count;
  }
  return count;
}

std::string exported(Session& session, std::uint32_t doc, std::uint32_t sheet, std::uint32_t format) {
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

// A block 100 x 60 x 20 with a hole of 20 through it at (50, 30), its top view at 1:1 on an A3 sheet.
struct Plate {
  Session session{"test"};
  std::uint32_t part = 0;
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;
  std::uint32_t top = 0;
  Flat low{};
  Flat high{};
  Flat centre{};

  Plate() {
    part = blockPart(session, "plate", 100.0, 60.0, 20.0);
    const Json hole = {{"points", {{{"type", "point"}, {"at", {50.0, 30.0, 20.0}}}}}, {"diameter", 20.0}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}};
    REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "hole"}, {"params", hole}})).empty());
    const Json created = call(session, "drawing.create", {{"part", part}, {"sheet", {{"scale", "1:1"}}}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    sheet = created["sheet"].get<std::uint32_t>();
    top = ok("drawingView.add", {{"sheet", sheet}, {"orientation", "top"}, {"origin", {150.0, 120.0}}})["id"].get<std::uint32_t>();
    const Json bounds = ok("drawingView.curves", {{"id", top}})["bounds"];
    low = bounds["min"].get<Flat>();
    high = bounds["max"].get<Flat>();
    centre = {(low[0] + high[0]) / 2.0, (low[1] + high[1]) / 2.0};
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
};

struct Lines {
  std::vector<std::array<Flat, 2>> segments;
  std::set<long> levels;
};

Lines linesOf(const Json& items) {
  Lines out;
  for (const Json& item : items) {
    if (item["kind"] == "line") {
      REQUIRE(item["layer"] == "HATCH");
      out.segments.push_back({item["points"][0].get<Flat>(), item["points"][1].get<Flat>()});
      out.levels.insert(std::lround(item["points"][0][1].get<double>() * 1000.0));
    }
  }
  return out;
}

double fillArea(const Json& items) {
  double area = 0.0;
  for (const Json& item : items) {
    if (item["kind"] == "fill") {
      const Json& p = item["points"];
      double twice = 0.0;
      for (std::size_t i = 0; i < p.size(); ++i) {
        twice += p[i][0].get<double>() * p[(i + 1) % p.size()][1].get<double>() - p[(i + 1) % p.size()][0].get<double>() * p[i][1].get<double>();
      }
      area += std::abs(twice) / 2.0;
    }
  }
  return area;
}

}  // namespace

TEST_CASE("a hatch of a known rectangle has lines at the distance, the hole of an inner loop left empty") {
  const std::vector<std::array<Flat, 2>> square{{{{0.0, 0.0}, {40.0, 0.0}}}, {{{40.0, 0.0}, {40.0, 30.0}}}, {{{40.0, 30.0}, {0.0, 30.0}}}, {{{0.0, 30.0}, {0.0, 0.0}}}};
  std::vector<std::array<Flat, 2>> segments = square;
  // A square hole 10 wide in the middle, and a dangling line from the outline, which bounds nothing.
  for (const auto& s : std::vector<std::array<Flat, 2>>{{{{15.0, 10.0}, {25.0, 10.0}}}, {{{25.0, 10.0}, {25.0, 20.0}}}, {{{25.0, 20.0}, {15.0, 20.0}}}, {{{15.0, 20.0}, {15.0, 10.0}}}, {{{40.0, 15.0}, {50.0, 15.0}}}}) {
    segments.push_back(s);
  }
  const auto region = hatching::regionAround(segments, {5.0, 5.0});
  REQUIRE(region.size() == 2);
  // Lines at y = 0, 3, ... 27: ten; those at 12, 15 and 18 cut in two by the hole.
  const auto lines = hatching::hatchLines(region, 3.0, 0.0, 0.0);
  REQUIRE(lines.size() == 13);
  for (const auto& [from, to] : lines) {
    REQUIRE(std::abs(std::fmod(from[1], 3.0)) < 1e-9);
    REQUIRE(std::abs(from[1] - to[1]) < 1e-9);
    const double middle = (from[0] + to[0]) / 2.0;
    REQUIRE(!(middle > 15.0 && middle < 25.0 && from[1] > 10.0 && from[1] < 20.0));
  }
  double area = 0.0;
  for (const auto& piece : hatching::trapezoids(region)) {
    area += ((piece[1][0] - piece[0][0]) + (piece[2][0] - piece[3][0])) / 2.0 * (piece[2][1] - piece[1][1]);
  }
  REQUIRE(std::abs(area - (1200.0 - 100.0)) < 1e-9);
  // Inside the hole, the region is the hole; outside the outline, there is none.
  REQUIRE(hatching::regionAround(segments, {20.0, 15.0}).size() == 1);
  REQUIRE(hatching::regionAround(segments, {45.0, 5.0}).empty());
  // The four curves alone bound the rectangle.
  REQUIRE(hatching::regionOf(square).size() == 1);
  REQUIRE(hatching::regionOf({square[0], square[1], square[2]}).empty());
}

TEST_CASE("a crosshatch about a point fills the face of a view, leaves the hole and a note unhatched, follows the model, and is retained") {
  Plate t;
  const double hole = std::numbers::pi * 100.0;
  // Near the right end of the face, which a shorter block leaves.
  const Flat seed{t.high[0] - 5.0, t.centre[1]};
  const auto id = t.ok("drawingAnnotation.add", {{"kind", "crosshatch"}, {"view", t.top}, {"boundary", {{"point", seed}}}, {"angle", 0.0}})["id"].get<std::uint32_t>();
  Json laid = t.laid(id);
  REQUIRE(laid["state"] == "upToDate");
  REQUIRE(laid["loops"] == 2);
  REQUIRE(laid["pattern"] == "general");
  REQUIRE(std::abs(laid["distance"].get<double>() - 3.0) < 1e-12);
  // The circle as chords within 0.01 mm: the area within a square millimetre.
  REQUIRE(std::abs(laid["filledArea"].get<double>() - (6000.0 - hole)) < 1.0);
  Lines lines = linesOf(laid["items"]);
  // Sixty millimetres at 3: twenty levels, each line through the hole cut in two.
  REQUIRE(lines.levels.size() == 20);
  std::size_t through = 0;
  for (const long level : lines.levels) {
    through += std::abs(static_cast<double>(level) / 1000.0 - t.centre[1]) < 10.0 ? 1 : 0;
  }
  REQUIRE(lines.segments.size() == 20 + through);
  for (const auto& [from, to] : lines.segments) {
    REQUIRE(std::abs(std::remainder(from[1], 3.0)) < 1e-6);
    REQUIRE(std::hypot((from[0] + to[0]) / 2.0 - t.centre[0], from[1] - t.centre[1]) > 10.0 - 0.01);
    REQUIRE(std::min(from[0], to[0]) >= t.low[0] - 1e-6);
    REQUIRE(std::max(from[0], to[0]) <= t.high[0] + 1e-6);
  }
  REQUIRE(laid["items"][0]["width"] == 0.25);

  // A note inside the region is a text island: no line runs through its box grown by a millimetre.
  const auto note = t.ok("drawingAnnotation.add", {{"kind", "note"}, {"view", t.top}, {"origin", {t.low[0] + 5.0, t.high[1] - 5.0}}, {"text", "ISLAND"}})["id"].get<std::uint32_t>();
  laid = t.laid(id);
  const auto box = t.laid(note)["box"].get<std::array<double, 4>>();
  REQUIRE(laid["textIslands"] == 1);
  REQUIRE(laid["filledArea"].get<double>() < 6000.0 - hole - (box[2] - box[0]) * (box[3] - box[1]));
  for (const auto& [from, to] : linesOf(laid["items"]).segments) {
    const bool level = from[1] > box[1] - 1.0 && from[1] < box[3] + 1.0;
    REQUIRE(!(level && std::min(from[0], to[0]) < box[2] + 1.0 - 1e-6 && std::max(from[0], to[0]) > box[0] - 1.0 + 1e-6));
  }
  // A second note over the first: the two boxes are left out as one, not hatched twice.
  const auto second = t.ok("drawingAnnotation.add", {{"kind", "note"}, {"view", t.top}, {"origin", {t.low[0] + 8.0, t.high[1] - 6.0}}, {"text", "OVER"}})["id"].get<std::uint32_t>();
  laid = t.laid(id);
  REQUIRE(laid["textIslands"] == 1);
  const auto other = t.laid(second)["box"].get<std::array<double, 4>>();
  for (const auto& [from, to] : linesOf(laid["items"]).segments) {
    for (const auto& b : {box, other}) {
      const bool level = from[1] > b[1] - 1.0 && from[1] < b[3] + 1.0;
      REQUIRE(!(level && std::min(from[0], to[0]) < b[2] + 1.0 - 1e-6 && std::max(from[0], to[0]) > b[0] - 1.0 + 1e-6));
    }
  }
  t.ok("drawingAnnotation.update", {{"id", id}, {"islands", false}});
  REQUIRE(t.laid(id)["textIslands"] == 0);
  REQUIRE(t.drawing()["annotations"][0]["islands"] == false);
  t.ok("drawingAnnotation.update", {{"id", id}, {"islands", true}});
  t.ok("drawingAnnotation.remove", {{"id", note}});
  t.ok("drawingAnnotation.remove", {{"id", second}});

  // The text of a dimension inside the region is an island too.
  const Json view = t.ok("drawingView.curves", {{"id", t.top}});
  Json left;
  Json right;
  for (const Json& c : view["curves"]["visibleSharp"]) {
    if (c["type"] == "line" && std::abs(c["start"][0].get<double>() - c["end"][0].get<double>()) < 1e-9) {
      (std::abs(c["start"][0].get<double>() - t.low[0]) < 1e-6 ? left : right) = c["source"];
    }
  }
  const auto dimension = t.ok("drawingDimension.add", {{"view", t.top}, {"references", {{{"source", left}}, {{"source", right}}}}, {"position", {t.centre[0] + 25.0, t.centre[1] + 18.0}}})["id"];
  REQUIRE(t.laid(id)["textIslands"] == 1);
  t.ok("drawingDimension.remove", {{"id", dimension}});
  REQUIRE(t.laid(id)["textIslands"] == 0);

  // The hole made 30: the region is found again from the same point.
  const Json bigger = {{"points", {{{"type", "point"}, {"at", {50.0, 30.0, 20.0}}}}}, {"diameter", 30.0}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}};
  REQUIRE(errorOf(call(t.session, "feature.update", {{"doc", t.part}, {"id", 2}, {"params", bigger}})).empty());
  laid = t.laid(id);
  REQUIRE(laid["state"] == "upToDate");
  REQUIRE(std::abs(laid["filledArea"].get<double>() - (6000.0 - 225.0 * std::numbers::pi)) < 1.5);

  // The block made 70 long: the point is off the part, the crosshatch retained as it was last found, with the hole of 30.
  REQUIRE(errorOf(call(t.session, "feature.update", {{"doc", t.part}, {"id", 1}, {"params", {{"dx", 70.0}, {"dy", 60.0}, {"dz", 20.0}}}})).empty());
  laid = t.laid(id);
  REQUIRE(laid["state"] == "retained");
  REQUIRE(std::abs(laid["filledArea"].get<double>() - (6000.0 - 225.0 * std::numbers::pi)) < 1.5);
  REQUIRE(linesOf(laid["items"]).levels.size() == 20);
}

TEST_CASE("a hole grown over the point of a crosshatch, or boundary curves that do not all bound it, give no region up to date") {
  Plate t;
  // 13 mm right of the axis of the hole of 20: in the face, until the hole is made 30.
  const auto id = t.ok("drawingAnnotation.add", {{"kind", "crosshatch"}, {"view", t.top}, {"boundary", {{"point", {t.centre[0] + 13.0, t.centre[1]}}}}})["id"].get<std::uint32_t>();
  REQUIRE(t.laid(id)["loops"] == 2);
  const Json bigger = {{"points", {{{"type", "point"}, {"at", {50.0, 30.0, 20.0}}}}}, {"diameter", 30.0}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}};
  REQUIRE(errorOf(call(t.session, "feature.update", {{"doc", t.part}, {"id", 2}, {"params", bigger}})).empty());
  const Json laid = t.laid(id);
  REQUIRE(laid["state"] == "retained");
  REQUIRE(std::abs(laid["filledArea"].get<double>() - (6000.0 - 100.0 * std::numbers::pi)) < 1.0);

  // The circle of the hole and an edge of the outline: the edge bounds nothing of the disc.
  Json circle;
  Json edge;
  const Json curves = t.ok("drawingView.curves", {{"id", t.top}});
  for (const Json& c : curves["curves"]["visibleSharp"]) {
    (c["type"] == "circle" ? circle : edge) = c["source"];
  }
  const Json before = t.drawing();
  REQUIRE(errorOf(t.run("drawingAnnotation.add", {{"kind", "areaFill"}, {"view", t.top}, {"boundary", {{"curves", {circle, edge}}}}})) == "the boundary curves do not close a region");
  REQUIRE(t.drawing() == before);
  // Dots a millimetre apart over the whole face would be too many... at 0.5 mm, 24000 of them.
  REQUIRE(errorOf(t.run("drawingAnnotation.add", {{"kind", "areaFill"}, {"view", t.top}, {"boundary", {{"point", {t.low[0] + 2.0, t.low[1] + 2.0}}}}, {"pattern", "dots"}, {"distance", 0.5}})) ==
          "the dots of an area fill would be too many for its region: give a larger distance");
}

TEST_CASE("a region of a broken view is closed by its break lines") {
  Plate t;
  // Twenty millimetres of the plate taken away left of the hole, the gap 10 wide.
  t.ok("drawingView.update", {{"id", t.top}, {"breaks", Json::array({Json{{"direction", "horizontal"}, {"from", 10.0}, {"to", 30.0}}})}});
  const Json bounds = t.ok("drawingView.curves", {{"id", t.top}})["bounds"];
  const Flat low = bounds["min"].get<Flat>();
  const auto id = t.ok("drawingAnnotation.add", {{"kind", "crosshatch"}, {"view", t.top}, {"boundary", {{"point", {low[0] + 3.0, t.centre[1]}}}}})["id"].get<std::uint32_t>();
  const Json laid = t.laid(id);
  REQUIRE(laid["state"] == "upToDate");
  // The piece left of the break, 10 by 60, within the run of the break line across it.
  REQUIRE(laid["filledArea"].get<double>() > 500.0);
  REQUIRE(laid["filledArea"].get<double>() < 700.0);
  REQUIRE(laid["box"][2].get<double>() < low[0] + 13.0);
}

TEST_CASE("the region about a point among two hundred holes is found without testing every pair of segments") {
  // A plate 300 x 200 with 200 holes of 6 on a pitch of 14, each circle as chords within 0.01 mm.
  std::vector<std::array<Flat, 2>> segments{{{{0.0, 0.0}, {300.0, 0.0}}}, {{{300.0, 0.0}, {300.0, 200.0}}}, {{{300.0, 200.0}, {0.0, 200.0}}}, {{{0.0, 200.0}, {0.0, 0.0}}}};
  std::vector<Json> circles;
  for (int i = 0; i < 20; ++i) {
    for (int j = 0; j < 10; ++j) {
      circles.push_back({{"type", "circle"}, {"center", {17.0 + 14.0 * i, 37.0 + 14.0 * j}}, {"radius", 3.0}, {"startAngle", 0.0}, {"endAngle", 360.0}});
    }
  }
  const auto chords = hatching::segmentsOf(circles, 0.001);
  segments.insert(segments.end(), chords.begin(), chords.end());
  REQUIRE(segments.size() > 10000);
  const auto start = std::chrono::steady_clock::now();
  const auto region = hatching::regionAround(segments, {5.0, 5.0});
  const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
  INFO(segments.size() << " segments in " << seconds << " s");
  REQUIRE(region.size() == 201);
  // Each circle as chords encloses about 0.0126 mm2 less than it.
  REQUIRE(std::abs(hatching::areaOf(region) - (60000.0 - 200.0 * std::numbers::pi * 9.0)) < 3.0);
  // Measured 4.5 s in the unoptimised build with ASan and UBSan, where every test runs; testing every pair would take 300 million tests.
  CHECK(seconds < 20.0);
}

TEST_CASE("an area fill inside boundary curves, its colour exported, undone, redone, saved and opened") {
  Plate t;
  Json circle;
  const Json curves = t.ok("drawingView.curves", {{"id", t.top}});
  for (const Json& curve : curves["curves"]["visibleSharp"]) {
    if (curve["type"] == "circle") {
      circle = curve["source"];
    }
  }
  REQUIRE(circle.is_object());
  const auto id = t.ok("drawingAnnotation.add", {{"kind", "areaFill"}, {"view", t.top}, {"boundary", {{"curves", {circle}}}}, {"color", "#FF0000"}})["id"].get<std::uint32_t>();
  Json laid = t.laid(id);
  REQUIRE(laid["boundary"]["type"] == "curves");
  REQUIRE(laid["pattern"] == "solid");
  REQUIRE(laid["color"] == "#ff0000");
  REQUIRE(std::abs(laid["filledArea"].get<double>() - std::numbers::pi * 100.0) < 1.0);
  REQUIRE(laid["items"].size() == 1);
  REQUIRE(std::abs(fillArea(laid["items"]) - laid["filledArea"].get<double>()) < 1e-6);
  REQUIRE(std::all_of(laid["items"].begin(), laid["items"].end(), [](const Json& item) { return item["color"] == "#ff0000" && item["layer"] == "HATCH"; }));
  t.ok("drawingAnnotation.update", {{"id", id}, {"pattern", "dots"}, {"distance", 2.0}});
  laid = t.laid(id);
  // A dot every 2 mm over 314 mm2: about 78.
  REQUIRE(laid["items"].size() > 70);
  REQUIRE(laid["items"].size() < 88);

  const std::string svg = exported(t.session, t.doc, t.sheet, 0);
  REQUIRE(occurrences(svg, "fill=\"#ff0000\"") == laid["items"].size());
  const std::string pdf = exported(t.session, t.doc, t.sheet, 1);
  REQUIRE(pdf.find("1 0 0 RG 1 0 0 rg") != std::string::npos);
  const std::string dxf = exported(t.session, t.doc, t.sheet, 2);
  REQUIRE(dxf.find("420\n16711680\n") != std::string::npos);

  const Json made = t.drawing();
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  REQUIRE(t.drawing()["annotations"][0]["pattern"] == "solid");
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  REQUIRE(t.annotations().empty());
  REQUIRE(errorOf(call(t.session, "doc.redo", {{"doc", t.doc}})).empty());
  REQUIRE(errorOf(call(t.session, "doc.redo", {{"doc", t.doc}})).empty());
  REQUIRE(t.drawing() == made);

  const Json saved = call(t.session, "doc.save", {{"doc", t.doc}});
  REQUIRE(errorOf(saved).empty());
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "doc.state", {{"doc", opened["doc"]}})["drawing"] == made);
  REQUIRE(call(other, "drawingAnnotation.list", {{"doc", opened["doc"]}})["annotations"] == t.annotations());
  Json broken = Json::parse(saved["content"].get<std::string>());
  for (Json& part : broken["parts"]) {
    if (part["content"].contains("drawing")) {
      part["content"]["drawing"]["annotations"][0]["pattern"] = "general";
    }
  }
  REQUIRE(call(other, "doc.load", {{"content", broken.dump()}})["error"] == "the drawing of this file cannot be read");
}

TEST_CASE("a crosshatch that would find no region, or of a bad form, is refused and changes nothing") {
  Plate t;
  const Json before = t.drawing();
  const auto refused = [&](Json params, const std::string& error) {
    params["kind"] = params.value("kind", "crosshatch");
    params["view"] = t.top;
    INFO(params.dump());
    REQUIRE(errorOf(t.run("drawingAnnotation.add", params)) == error);
    REQUIRE(t.drawing() == before);
  };
  refused({{"boundary", {{"point", {t.low[0] - 20.0, t.centre[1]}}}}}, "no closed region of the view is around that point");
  refused({{"boundary", {{"curves", {{{"type", "edge"}, {"name", "nothing"}, {"body", "none"}}}}}}}, "the boundary curves do not close a region");
  refused({{"boundary", {{"point", t.centre}}}, {"pattern", "solid"}}, "the pattern of a crosshatch is general, steel, bronze or lead");
  refused({{"kind", "areaFill"}, {"boundary", {{"point", t.centre}}}, {"pattern", "lead"}}, "the pattern of an area fill is solid or dots");
  refused({{"boundary", {{"point", t.centre}}}, {"distance", 0.1}}, "the distance of a crosshatch is 0.5 to 50 mm on the sheet");
  refused({{"boundary", {{"point", t.centre}}}, {"angle", 180.0}}, "the angle of a crosshatch is from 0 to less than 180 degrees");
  refused({{"boundary", {{"point", t.centre}}}, {"color", "red"}}, "a colour is #rrggbb");
  refused({{"boundary", {{"point", t.centre}}}, {"origin", {1.0, 1.0}}}, "a crosshatch has no origin");
  refused(Json::object(), "a crosshatch has a boundary: a point inside a region, or the curves around it");
  // Inside the hole, the hole is the region; steel lines come in pairs a quarter of the distance apart.
  const auto id = t.ok("drawingAnnotation.add", {{"kind", "crosshatch"}, {"view", t.top}, {"boundary", {{"point", t.centre}}}, {"pattern", "steel"}, {"angle", 0.0}})["id"].get<std::uint32_t>();
  const Json laid = t.laid(id);
  REQUIRE(laid["loops"] == 1);
  REQUIRE(std::abs(laid["filledArea"].get<double>() - std::numbers::pi * 100.0) < 1.0);
  const Lines lines = linesOf(laid["items"]);
  for (const long level : lines.levels) {
    const double y = static_cast<double>(level) / 1000.0;
    REQUIRE((std::abs(std::remainder(y, 3.0)) < 1e-3 || std::abs(std::remainder(y - 0.75, 3.0)) < 1e-3));
  }
  REQUIRE(errorOf(t.run("drawingAnnotation.update", {{"id", id}, {"view", t.top}})) == "a crosshatch keeps its view");
}
