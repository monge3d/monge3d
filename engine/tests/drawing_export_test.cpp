// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <map>
#include <numbers>
#include <regex>
#include <sstream>
#include <string>
#include <vector>

#include "assembly_support.hpp"
#include "drawing_export.hpp"

using namespace assembled;

namespace {

struct Exported {
  std::uint16_t status = 0;
  std::string bytes;
};

Exported exportOf(Session& session, std::uint32_t doc, std::uint32_t sheet, std::uint32_t format) {
  protocol::Writer body;
  body.u32(doc);
  body.u32(sheet);
  body.u32(format);
  Exported out;
  const auto response = exchange(session, std::move(body), protocol::Opcode::ExportDrawing, out.status);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  if (out.status != 0) {
    out.bytes = reader.string();
    return out;
  }
  const auto bytes = reader.array<char>();
  out.bytes.assign(bytes.begin(), bytes.end());
  return out;
}

bool near(const Json& value, double expected) { return std::abs(value.get<double>() - expected) < 1e-6; }

Json sourceWhere(const Json& laid, const std::function<bool(const Json&)>& picks) {
  for (const Json& curve : laid["curves"]["visibleSharp"]) {
    if (picks(curve)) {
      return curve["source"];
    }
  }
  FAIL("no curve of the view is the one looked for");
  return {};
}

// A block 100 x 60 x 20 with a hole of 20 through it, its drawing on an A3 sheet at 1:2: a top view
// whose origin is at (100, 150), a view projected below it and one to its right, with hidden lines,
// and three dimensions of the top view.
struct Sheet {
  Session session{"test"};
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;
  std::vector<Json> views;
  Json dimensions;

  Sheet() {
    const std::uint32_t part = blockPart(session, "holed", 100.0, 60.0, 20.0);
    const Json hole = call(session, "feature.add", {{"doc", part}, {"type", "hole"}, {"params", {{"points", {{{"type", "point"}, {"at", {50.0, 30.0, 20.0}}}}}, {"diameter", 20.0}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}}}});
    REQUIRE(errorOf(hole).empty());
    const Json created = call(session, "drawing.create", {{"part", part}, {"sheet", {{"scale", "1:2"}}}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    sheet = created["sheet"].get<std::uint32_t>();
    const Json top = ok("drawingView.add", {{"sheet", sheet}, {"orientation", "top"}, {"origin", {100.0, 150.0}}, {"options", {{"hidden", true}}}});
    const auto id = top["id"].get<std::uint32_t>();
    ok("drawingView.add", {{"type", "projected"}, {"parent", id}, {"side", "below"}, {"distance", 60.0}});
    ok("drawingView.add", {{"type", "projected"}, {"parent", id}, {"side", "right"}, {"distance", 90.0}});
    const Json state = call(session, "doc.state", {{"doc", doc}});
    for (const Json& view : state["drawing"]["views"]) {
      views.push_back(ok("drawingView.curves", {{"id", view["id"]}}));
    }
    const Json& laid = views.front();
    const auto vertical = [](double x) { return [x](const Json& c) { return c["type"] == "line" && near(c["start"][0], x) && near(c["end"][0], x); }; };
    const auto horizontal = [](double y) { return [y](const Json& c) { return c["type"] == "line" && near(c["start"][1], y) && near(c["end"][1], y); }; };
    const Json pickLeft = {{"source", sourceWhere(laid, vertical(100.0))}};
    const Json pickRight = {{"source", sourceWhere(laid, vertical(150.0))}};
    const Json pickBottom = {{"source", sourceWhere(laid, horizontal(150.0))}};
    const Json pickTop = {{"source", sourceWhere(laid, horizontal(180.0))}};
    const Json pickHole = {{"source", sourceWhere(laid, [](const Json& c) { return c["type"] == "circle" && near(c["radius"], 5.0); })}};
    ok("drawingDimension.add", {{"view", id}, {"references", {pickLeft, pickRight}}, {"position", {125.0, 190.0}}});
    ok("drawingDimension.add", {{"view", id}, {"references", {pickBottom, pickTop}}, {"position", {90.0, 165.0}}});
    ok("drawingDimension.add", {{"view", id}, {"references", {pickHole}}, {"position", {140.0, 175.0}}});
    dimensions = ok("drawingDimension.list", Json::object())["dimensions"];
    REQUIRE(dimensions.size() == 3);
  }

  Json ok(const std::string& method, Json params) {
    params["doc"] = doc;
    Json result = call(session, method, params);
    INFO(method << " " << result.dump());
    REQUIRE(errorOf(result).empty());
    return result;
  }

  std::string exported(std::uint32_t format) {
    const Exported out = exportOf(session, doc, sheet, format);
    INFO(out.bytes.substr(0, 200));
    REQUIRE(out.status == 0);
    return out.bytes;
  }
};

// What the display list of a sheet must hold, counted from what the engine laid out.
struct Tally {
  int lines = 0;
  int wholeCircles = 0;
  int arcs = 0;
  int wholeEllipses = 0;
  int ellipseArcs = 0;
  int polylines = 0;
  int arrows = 0;
  int texts = 0;
  int hidden = 0;
};

Tally tally(const std::vector<Json>& views, const Json& dimensions, const Json& frame) {
  Tally t;
  for (const Json& view : views) {
    for (const auto& [category, curves] : view["curves"].items()) {
      for (const Json& curve : curves) {
        const bool whole = curve.value("endAngle", 0.0) - curve.value("startAngle", 0.0) >= 360.0 - 1e-9;
        t.hidden += category.starts_with("hidden") ? 1 : 0;
        if (curve["type"] == "line") {
          ++t.lines;
        } else if (curve["type"] == "polyline") {
          ++t.polylines;
        } else if (curve["type"] == "circle") {
          ++(whole ? t.wholeCircles : t.arcs);
        } else {
          ++(whole ? t.wholeEllipses : t.ellipseArcs);
        }
      }
    }
  }
  for (const Json& laid : dimensions) {
    t.lines += (laid.contains("dimensionLine") ? 1 : 0) + static_cast<int>(laid["extensionLines"].size());
    t.arcs += laid.contains("dimensionArc") ? 1 : 0;
    t.arrows += static_cast<int>(laid["arrows"].size());
    ++t.texts;
  }
  for (const Json& item : frame["items"]) {
    t.lines += item["kind"] == "line" ? 1 : 0;
    t.polylines += item["kind"] == "polyline" ? 1 : 0;
    t.wholeCircles += item["kind"] == "arc" ? 1 : 0;
    t.texts += item["kind"] == "text" ? 1 : 0;
  }
  return t;
}

int occurrences(const std::string& text, const std::string& what) {
  int count = 0;
  for (std::size_t at = text.find(what); at != std::string::npos; at = text.find(what, at + what.size())) {
    ++count;
  }
  return count;
}

// The group code and value pairs of a DXF, checked well formed.
std::vector<std::pair<int, std::string>> dxfPairs(const std::string& text) {
  std::vector<std::pair<int, std::string>> pairs;
  std::istringstream in(text);
  std::string code;
  std::string value;
  while (std::getline(in, code)) {
    REQUIRE(std::getline(in, value));
    std::size_t used = 0;
    const int number = std::stoi(code, &used);
    REQUIRE(used == code.size());
    REQUIRE(number >= 0);
    REQUIRE(number <= 1071);
    pairs.emplace_back(number, value);
  }
  return pairs;
}

struct DxfEntity {
  std::string type;
  std::multimap<int, std::string> groups;
  double get(int code) const { return std::stod(groups.find(code)->second); }
};

std::vector<DxfEntity> dxfEntities(const std::vector<std::pair<int, std::string>>& pairs) {
  std::vector<DxfEntity> entities;
  bool inside = false;
  for (std::size_t i = 0; i < pairs.size(); ++i) {
    const auto& [code, value] = pairs[i];
    if (code == 2 && i > 0 && pairs[i - 1].second == "SECTION") {
      inside = value == "ENTITIES";
    } else if (inside && code == 0 && value != "ENDSEC") {
      entities.push_back({value, {}});
    } else if (inside && code == 0) {
      inside = false;
    } else if (inside && !entities.empty()) {
      entities.back().groups.emplace(code, value);
    }
  }
  return entities;
}

std::map<std::string, int> countByType(const std::vector<DxfEntity>& entities) {
  std::map<std::string, int> counts;
  for (const DxfEntity& entity : entities) {
    ++counts[entity.type];
  }
  return counts;
}

double numberAfter(const std::string& text, const std::string& key, std::size_t from = 0) {
  const std::size_t at = text.find(key, from);
  REQUIRE(at != std::string::npos);
  return std::stod(text.substr(at + key.size()));
}

// The structure of a PDF: the cross-reference table points at each object, every object but the catalog is referenced, every stream has its length.
void checkPdf(const std::string& pdf) {
  REQUIRE(pdf.starts_with("%PDF-1.4\n"));
  REQUIRE(pdf.ends_with("%%EOF\n"));
  const std::size_t xref = static_cast<std::size_t>(numberAfter(pdf, "startxref\n", pdf.rfind("startxref")));
  REQUIRE(pdf.compare(xref, 5, "xref\n") == 0);
  std::istringstream table(pdf.substr(xref + 5));
  int first = -1;
  int count = 0;
  table >> first >> count;
  REQUIRE(first == 0);
  REQUIRE(count > 1);
  REQUIRE(static_cast<int>(numberAfter(pdf, "/Size ", pdf.rfind("trailer"))) == count);
  std::string offset;
  std::string generation;
  std::string kind;
  table >> offset >> generation >> kind;
  REQUIRE(kind == "f");
  for (int object = 1; object < count; ++object) {
    table >> offset >> generation >> kind;
    REQUIRE(offset.size() == 10);
    REQUIRE(kind == "n");
    const std::string header = std::to_string(object) + " 0 obj\n";
    INFO("object " << object);
    REQUIRE(pdf.compare(std::stoul(offset), header.size(), header) == 0);
    const std::string reference = std::to_string(object) + " 0 R";
    REQUIRE(pdf.find(reference) != std::string::npos);
  }
  REQUIRE(pdf.find("/Root 1 0 R") != std::string::npos);
  for (std::size_t at = pdf.find("stream\n"); at != std::string::npos; at = pdf.find("stream\n", at + 1)) {
    if (at >= 3 && pdf.compare(at - 3, 3, "end") == 0) {
      continue;
    }
    const std::size_t dictionary = pdf.rfind("/Length ", at);
    const auto length = static_cast<std::size_t>(numberAfter(pdf, "/Length ", dictionary));
    const std::size_t data = at + 7;
    REQUIRE(pdf.find("endstream", data + length) <= data + length + 1);
    at = data + length;
  }
}

}  // namespace

TEST_CASE("a sheet exports to SVG with an element for each curve, dimension and line of its frame") {
  Sheet s;
  const Tally t = tally(s.views, s.dimensions, s.ok("sheet.frame", {{"id", s.sheet}}));
  REQUIRE(t.hidden > 0);
  REQUIRE(t.wholeCircles > 2);
  const std::string svg = s.exported(0);
  REQUIRE(svg.starts_with("<?xml"));
  REQUIRE(svg.find("width=\"420mm\" height=\"297mm\" viewBox=\"0 0 420 297\"") != std::string::npos);
  CHECK(occurrences(svg, "<line ") == t.lines);
  CHECK(occurrences(svg, "<circle ") == t.wholeCircles);
  CHECK(occurrences(svg, "<ellipse ") == t.wholeEllipses);
  CHECK(occurrences(svg, "<path ") == t.arcs + t.ellipseArcs + t.polylines);
  CHECK(occurrences(svg, "<polygon ") == t.arrows);
  CHECK(occurrences(svg, "<text ") == t.texts);
  // ISO 128-2 on A3: visible 0.5, hidden 0.25 dashed 3 / 0.75.
  CHECK(occurrences(svg, "stroke-dasharray=\"3 0.75\"") == t.hidden);
  CHECK(occurrences(svg, "stroke-width=\"0.5\"") > 0);
  for (const char* layer : {"BORDER", "VISIBLE", "HIDDEN", "DIMENSIONS", "TEXT"}) {
    CHECK(svg.find("<g id=\"" + std::string(layer) + "\"") != std::string::npos);
  }
  CHECK(svg.find(">holed</text>") != std::string::npos);
  CHECK(svg.find(">1:2</text>") != std::string::npos);
  CHECK(svg.find(">1/1</text>") != std::string::npos);
  CHECK(svg.find(">\xc3\x98" "20</text>") != std::string::npos);
  // The left edge of the top view, x 100 from y 150 to 180 on the sheet, is y 147 to 117 once turned down.
  const std::regex line(R"re(<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)" stroke-width="0.5"/>)re");
  int found = 0;
  for (std::sregex_iterator it(svg.begin(), svg.end(), line), end; it != end; ++it) {
    const double x1 = std::stod((*it)[1]);
    const double y1 = std::stod((*it)[2]);
    const double x2 = std::stod((*it)[3]);
    const double y2 = std::stod((*it)[4]);
    if (std::abs(x1 - 100.0) < 1e-6 && std::abs(x2 - 100.0) < 1e-6 && std::abs(std::min(y1, y2) - 117.0) < 1e-6 && std::abs(std::max(y1, y2) - 147.0) < 1e-6) {
      ++found;
    }
  }
  CHECK(found == 1);
}

TEST_CASE("a sheet exports to a DXF of release 2000 with an entity for each element, on its layer") {
  Sheet s;
  const Tally t = tally(s.views, s.dimensions, s.ok("sheet.frame", {{"id", s.sheet}}));
  const std::string dxf = s.exported(2);
  const auto pairs = dxfPairs(dxf);
  REQUIRE(pairs.front() == std::pair<int, std::string>{0, "SECTION"});
  REQUIRE(pairs.back() == std::pair<int, std::string>{0, "EOF"});
  const auto value = [&](const std::string& variable) {
    for (std::size_t i = 0; i + 1 < pairs.size(); ++i) {
      if (pairs[i].first == 9 && pairs[i].second == variable) {
        return pairs[i + 1].second;
      }
    }
    return std::string();
  };
  CHECK(value("$ACADVER") == "AC1015");
  CHECK(value("$INSUNITS") == "4");
  int sections = 0;
  int ends = 0;
  std::map<std::string, std::string> layers;
  std::vector<std::string> handles;
  for (std::size_t i = 0; i < pairs.size(); ++i) {
    sections += pairs[i].second == "SECTION" && pairs[i].first == 0 ? 1 : 0;
    ends += pairs[i].second == "ENDSEC" && pairs[i].first == 0 ? 1 : 0;
    if (pairs[i].first == 0 && pairs[i].second == "LAYER" && pairs[i + 1].first == 5) {
      std::string name;
      std::string type;
      for (std::size_t k = i + 1; pairs[k].first != 0; ++k) {
        name = pairs[k].first == 2 ? pairs[k].second : name;
        type = pairs[k].first == 6 ? pairs[k].second : type;
      }
      layers[name] = type;
    }
    if (pairs[i].first == 5 || pairs[i].first == 105) {
      handles.push_back(pairs[i].second);
    }
  }
  CHECK(sections == 6);
  CHECK(ends == 6);
  CHECK(layers["VISIBLE"] == "Continuous");
  CHECK(layers["HIDDEN"] == "ISO02W100");
  for (const char* layer : {"BORDER", "DIMENSIONS", "TEXT", "0"}) {
    CHECK(layers.contains(layer));
  }
  std::sort(handles.begin(), handles.end());
  CHECK(std::adjacent_find(handles.begin(), handles.end()) == handles.end());

  const auto entities = dxfEntities(pairs);
  auto counts = countByType(entities);
  CHECK(counts["LINE"] == t.lines);
  CHECK(counts["CIRCLE"] == t.wholeCircles);
  CHECK(counts["ARC"] == t.arcs);
  CHECK(counts["ELLIPSE"] == t.wholeEllipses + t.ellipseArcs);
  CHECK(counts["LWPOLYLINE"] == t.polylines);
  CHECK(counts["SOLID"] == t.arrows);
  CHECK(counts["TEXT"] == t.texts);
  int hidden = 0;
  int leftEdge = 0;
  for (const DxfEntity& entity : entities) {
    REQUIRE(entity.groups.contains(5));
    REQUIRE(entity.groups.contains(8));
    hidden += entity.groups.find(8)->second == "HIDDEN" ? 1 : 0;
    if (entity.type == "LINE" && entity.groups.find(8)->second == "VISIBLE") {
      CHECK(entity.get(370) == 50);
      const double x1 = entity.get(10);
      const double y1 = entity.get(20);
      const double x2 = entity.get(11);
      const double y2 = entity.get(21);
      if (std::abs(x1 - 100.0) < 1e-6 && std::abs(x2 - 100.0) < 1e-6 && std::abs(std::min(y1, y2) - 150.0) < 1e-6 && std::abs(std::max(y1, y2) - 180.0) < 1e-6) {
        ++leftEdge;
      }
    }
  }
  CHECK(hidden == t.hidden);
  CHECK(leftEdge == 1);
  CHECK(dxf.find("\n\\U+00D820\n") != std::string::npos);
}

TEST_CASE("a sheet exports to a PDF 1.4 of the size of the sheet, with osifont embedded") {
  Sheet s;
  const std::string pdf = s.exported(1);
  checkPdf(pdf);
  const std::size_t box = pdf.find("/MediaBox [0 0 ");
  REQUIRE(box != std::string::npos);
  std::istringstream size(pdf.substr(box + 15));
  double width = 0.0;
  double height = 0.0;
  size >> width >> height;
  CHECK(std::abs(width - 1190.55) < 0.01);
  CHECK(std::abs(height - 841.89) < 0.01);
  CHECK(pdf.find("/Subtype /TrueType /BaseFont /osifont") != std::string::npos);
  CHECK(pdf.find("/FontFile2 7 0 R") != std::string::npos);
  CHECK(pdf.find("/Encoding /WinAnsiEncoding") != std::string::npos);
  // Ø is 0xD8 in WinAnsi; the hidden lines are dashed 3 / 0.75 mm, the drawing being in millimetres.
  CHECK(pdf.find("(\xd8" "20) Tj") != std::string::npos);
  CHECK(pdf.find("(holed) Tj") != std::string::npos);
  CHECK(pdf.find("[3 0.75] 0 d") != std::string::npos);
  CHECK(pdf.find("2.834646 0 0 2.834646 0 0 cm") != std::string::npos);
  // The left edge of the top view, in millimetres of the sheet.
  CHECK((pdf.find("100 150 m\n100 180 l\nS") != std::string::npos || pdf.find("100 180 m\n100 150 l\nS") != std::string::npos));
}

TEST_CASE("DXF texts stay literal and within release 2000, polylines run their dashes on, and wild coordinates are refused") {
  const auto dimension = [](std::string text) {
    return Json{{"text", std::move(text)}, {"textPosition", {100.0, 100.0}}, {"textHeight", 3.5}, {"textAngle", 0.0}};
  };
  const Json polyline = {{"type", "polyline"}, {"points", {{0.0, 0.0}, {1.0, 1.0}, {2.0, 0.0}}}};
  // 120 bytes 0xc3 read as 60 characters U+00C3, each a whole escape of 7 characters.
  const Json sheet = {{"width", 420.0},
                      {"height", 297.0},
                      {"title", ""},
                      {"views", {{{"curves", {{"hiddenSharp", {polyline}}}}}}},
                      {"dimensions", {dimension("%%c 50% \xf0\x9d\x84\x9e"), dimension(std::string(300, 'x')), dimension(std::string(40, 'x') + std::string(120, '\xc3')), dimension("")}}};
  const auto entities = dxfEntities(dxfPairs(model::drawing::exportSheet(sheet, model::drawing::ExportFormat::Dxf)));
  std::vector<std::string> texts;
  int polylines = 0;
  for (const DxfEntity& e : entities) {
    if (e.type == "TEXT") {
      texts.push_back(e.groups.find(1)->second);
    }
    if (e.type == "LWPOLYLINE") {
      CHECK((std::stoi(e.groups.find(70)->second) & 128) == 128);
      ++polylines;
    }
  }
  model::drawing::display::List frame;
  frame.width = 420.0;
  frame.height = 297.0;
  model::drawing::display::sheetFrame(frame, sheet);
  const auto count = [&](model::drawing::display::Item::Kind kind) {
    return std::count_if(frame.items.begin(), frame.items.end(), [&](const auto& item) { return item.kind == kind; });
  };
  CHECK(polylines == count(model::drawing::display::Item::Kind::Polyline) + 1);
  // The empty title and the empty dimension text are not written: the texts of the frame and three dimensions.
  REQUIRE(static_cast<long>(texts.size()) == count(model::drawing::display::Item::Kind::Text) + 3);
  CHECK(std::find(texts.begin(), texts.end(), "%%%%%%c 50%%% ?") != texts.end());
  CHECK(std::find(texts.begin(), texts.end(), std::string(256, 'x')) != texts.end());
  const auto cut = std::find_if(texts.begin(), texts.end(), [](const std::string& t) { return t.starts_with(std::string(40, 'x') + "\\U+00C3"); });
  REQUIRE(cut != texts.end());
  CHECK(cut->size() == 40 + 7 * 30);

  const Json far = {{"type", "line"}, {"start", {0.0, 0.0}}, {"end", {1e12, 0.0}}};
  const Json wild = {{"width", 420.0}, {"height", 297.0}, {"views", {{{"curves", {{"visibleSharp", {far}}}}}}}};
  for (const auto format : {model::drawing::ExportFormat::Svg, model::drawing::ExportFormat::Pdf, model::drawing::ExportFormat::Dxf}) {
    CHECK_THROWS_AS(model::drawing::exportSheet(wild, format), std::invalid_argument);
  }
}

TEST_CASE("a sheet whose master is closed still exports, without its views, and keeps the name the screen shows") {
  Session session("test");
  const auto part = call(session, "doc.create")["doc"].get<std::uint32_t>();
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "block"}, {"params", {{"dx", 40.0}, {"dy", 30.0}, {"dz", 5.0}}}})).empty());
  const Json created = call(session, "drawing.create", {{"part", part}, {"name", "D1"}});
  REQUIRE(errorOf(created).empty());
  const auto doc = created["doc"].get<std::uint32_t>();
  const auto sheet = created["sheet"].get<std::uint32_t>();
  REQUIRE(errorOf(call(session, "drawingView.add", {{"doc", doc}, {"sheet", sheet}, {"orientation", "front"}, {"origin", {100.0, 150.0}}})).empty());

  // A master part without a name: the title is the drawing's name, not the empty name of the part.
  const Exported open = exportOf(session, doc, sheet, 0);
  REQUIRE(open.status == 0);
  CHECK(open.bytes.find(">D1</text>") != std::string::npos);
  CHECK(occurrences(open.bytes, "<line ") > 7);

  REQUIRE(errorOf(call(session, "doc.close", {{"doc", part}})).empty());
  for (const std::uint32_t format : {1U, 2U}) {
    const Exported closed = exportOf(session, doc, sheet, format);
    INFO(closed.bytes.substr(0, 200));
    CHECK(closed.status == 0);
  }
  const Exported closed = exportOf(session, doc, sheet, 0);
  INFO(closed.bytes.substr(0, 200));
  REQUIRE(closed.status == 0);
  // The lines of the frame alone: nothing of the view.
  int frameLines = 0;
  const Json frame = call(session, "sheet.frame", {{"doc", doc}, {"id", sheet}});
  for (const Json& item : frame["items"]) {
    frameLines += item["kind"] == "line" ? 1 : 0;
  }
  CHECK(occurrences(closed.bytes, "<line ") == frameLines);
  CHECK(closed.bytes.find(">D1</text>") != std::string::npos);
}

TEST_CASE("an A4 portrait sheet exports at its size, and a bad request is refused") {
  Session session("test");
  const std::uint32_t part = blockPart(session, "plate", 40.0, 30.0, 5.0);
  const Json created = call(session, "drawing.create", {{"part", part}, {"sheet", {{"size", "A4"}, {"orientation", "portrait"}}}});
  REQUIRE(errorOf(created).empty());
  const auto doc = created["doc"].get<std::uint32_t>();
  const auto sheet = created["sheet"].get<std::uint32_t>();
  REQUIRE(errorOf(call(session, "drawingView.add", {{"doc", doc}, {"sheet", sheet}, {"orientation", "front"}, {"origin", {100.0, 150.0}}})).empty());

  const Exported svg = exportOf(session, doc, sheet, 0);
  REQUIRE(svg.status == 0);
  CHECK(svg.bytes.find("viewBox=\"0 0 210 297\"") != std::string::npos);
  const Exported pdf = exportOf(session, doc, sheet, 1);
  REQUIRE(pdf.status == 0);
  checkPdf(pdf.bytes);
  CHECK(pdf.bytes.find("/MediaBox [0 0 595.275591 841.889764]") != std::string::npos);
  const Exported dxf = exportOf(session, doc, sheet, 2);
  REQUIRE(dxf.status == 0);
  CHECK(dxf.bytes.find("$EXTMAX\n 10\n210\n 20\n297\n") != std::string::npos);

  CHECK(exportOf(session, doc, sheet, 3).status != 0);
  CHECK(exportOf(session, doc, sheet + 7, 0).status != 0);
  CHECK(exportOf(session, part, 1, 0).status != 0);
  CHECK(exportOf(session, 999, 1, 0).status != 0);
}

TEST_CASE("arcs, ellipses and polylines keep their exact geometry in each format, and large sheets take thicker lines") {
  Json arc = {{"type", "circle"}, {"center", {50.0, 50.0}}, {"radius", 10.0}, {"startAngle", 0.0}, {"endAngle", 90.0}};
  Json ellipse = {{"type", "ellipse"}, {"center", {200.0, 100.0}}, {"majorRadius", 20.0}, {"minorRadius", 10.0}, {"rotation", 30.0}, {"startAngle", 0.0}, {"endAngle", 360.0}};
  Json polyline = {{"type", "polyline"}, {"points", {{0.0, 0.0}, {1.0, 1.0}, {2.0, 0.0}}}};
  Json line = {{"type", "line"}, {"start", {10.0, 10.0}}, {"end", {30.0, 10.0}}};
  Json view = {{"curves", {{"visibleSharp", {arc, ellipse}}, {"visibleSmooth", {polyline}}, {"hiddenSharp", {line}}}}};
  Json sheet = {{"width", 594.0}, {"height", 420.0}, {"scale", 1.0}, {"projection", "third"}, {"title", "A <b>"}, {"views", {view}}};

  const std::string svg = model::drawing::exportSheet(sheet, model::drawing::ExportFormat::Svg);
  // Counterclockwise from (60, 50) to (50, 60) on the sheet, which is 420 high.
  CHECK(svg.find("<path d=\"M60 370 A10 10 0 0 0 50 360\" stroke-width=\"0.7\"/>") != std::string::npos);
  CHECK(svg.find("<ellipse cx=\"200\" cy=\"320\" rx=\"20\" ry=\"10\" transform=\"rotate(-30 200 320)\"") != std::string::npos);
  CHECK(svg.find("<path d=\"M0 420 L1 419 L2 420\"") != std::string::npos);
  CHECK(svg.find("stroke-dasharray=\"4.2 1.05\"") != std::string::npos);
  CHECK(svg.find(">A &lt;b&gt;</text>") != std::string::npos);

  const auto entities = dxfEntities(dxfPairs(model::drawing::exportSheet(sheet, model::drawing::ExportFormat::Dxf)));
  int checked = 0;
  for (const DxfEntity& e : entities) {
    if (e.type == "ARC") {
      CHECK(e.get(40) == 10.0);
      CHECK(e.get(50) == 0.0);
      CHECK(e.get(51) == 90.0);
      CHECK(e.get(370) == 70);
      ++checked;
    } else if (e.type == "ELLIPSE") {
      CHECK(std::abs(e.get(11) - 20.0 * std::cos(std::numbers::pi / 6.0)) < 1e-6);
      CHECK(std::abs(e.get(21) - 10.0) < 1e-6);
      CHECK(e.get(40) == 0.5);
      CHECK(std::abs(e.get(42) - 2.0 * std::numbers::pi) < 1e-6);
      ++checked;
    } else if (e.type == "LINE" && e.groups.find(8)->second == "HIDDEN") {
      CHECK(e.get(370) == 35);
      ++checked;
    }
  }
  CHECK(checked == 3);

  const std::string pdf = model::drawing::exportSheet(sheet, model::drawing::ExportFormat::Pdf);
  checkPdf(pdf);
  // A quarter circle is one Bézier from (60, 50) to (50, 60).
  CHECK(pdf.find("60 50 m\n60 55.522847 55.522847 60 50 60 c\nS") != std::string::npos);
  CHECK(pdf.find("[4.2 1.05] 0 d") != std::string::npos);
}

TEST_CASE("the whole drawing exports to one PDF of a page per sheet, each of its size and numbered n/N; SVG and DXF take one sheet") {
  Sheet s;
  const Json second = s.ok("sheet.add", {{"size", "A4"}, {"orientation", "portrait"}, {"name", "Details"}});
  s.ok("drawingView.add", {{"sheet", second["id"]}, {"orientation", "front"}, {"origin", {105.0, 200.0}}});
  const Exported whole = exportOf(s.session, s.doc, 0, 1);
  INFO(whole.bytes.substr(0, 200));
  REQUIRE(whole.status == 0);
  checkPdf(whole.bytes);
  CHECK(whole.bytes.find("/Kids [3 0 R 5 0 R] /Count 2") != std::string::npos);
  // The font after the pages, shared by both.
  CHECK(whole.bytes.find("/FontFile2 9 0 R") != std::string::npos);
  std::vector<std::pair<double, double>> sizes;
  for (std::size_t at = whole.bytes.find("/MediaBox [0 0 "); at != std::string::npos; at = whole.bytes.find("/MediaBox [0 0 ", at + 1)) {
    std::istringstream size(whole.bytes.substr(at + 15));
    double width = 0.0;
    double height = 0.0;
    size >> width >> height;
    sizes.emplace_back(width, height);
  }
  REQUIRE(sizes.size() == 2);
  CHECK(std::abs(sizes[0].first - 1190.55) < 0.01);
  CHECK(std::abs(sizes[0].second - 841.89) < 0.01);
  CHECK(std::abs(sizes[1].first - 595.28) < 0.01);
  CHECK(std::abs(sizes[1].second - 841.89) < 0.01);
  CHECK(whole.bytes.find("(1/2) Tj") != std::string::npos);
  CHECK(whole.bytes.find("(2/2) Tj") != std::string::npos);
  CHECK(whole.bytes.find("(1/2) Tj") < whole.bytes.find("(2/2) Tj"));
  // A sheet alone stays a one-page file, its number counted among all.
  const Exported alone = exportOf(s.session, s.doc, second["id"].get<std::uint32_t>(), 1);
  REQUIRE(alone.status == 0);
  CHECK(alone.bytes.find("/Count 1") != std::string::npos);
  CHECK(alone.bytes.find("(2/2) Tj") != std::string::npos);
  for (const std::uint32_t format : {0U, 2U}) {
    const Exported refused = exportOf(s.session, s.doc, 0, format);
    CHECK(refused.status != 0);
    CHECK(refused.bytes.find("holds one sheet") != std::string::npos);
  }
}

TEST_CASE("a view whose Automatic Update is off keeps what it showed until Update Views, undone, saved and reopened") {
  Session session{"test"};
  const std::uint32_t part = blockPart(session, "late", 100.0, 60.0, 20.0);
  const Json created = call(session, "drawing.create", {{"part", part}, {"sheet", {{"scale", "1:2"}}}});
  REQUIRE(errorOf(created).empty());
  const auto doc = created["doc"].get<std::uint32_t>();
  const auto ok = [&](const std::string& method, Json params) {
    params["doc"] = doc;
    Json result = call(session, method, params);
    INFO(method << " " << result.dump());
    REQUIRE(errorOf(result).empty());
    return result;
  };
  const auto width = [](const Json& laid) { return laid["bounds"]["max"][0].get<double>() - laid["bounds"]["min"][0].get<double>(); };
  const Json frozen = ok("drawingView.add", {{"sheet", created["sheet"]}, {"orientation", "top"}, {"origin", {100.0, 150.0}}, {"options", {{"autoUpdate", false}}}})["id"];
  const Json live = ok("drawingView.add", {{"sheet", created["sheet"]}, {"orientation", "top"}, {"origin", {100.0, 50.0}}})["id"];
  const Json detail = ok("drawingView.add", {{"type", "detail"}, {"parent", frozen}, {"center", {150.0, 165.0}}, {"radius", 30.0}, {"origin", {300.0, 200.0}}})["id"];
  const auto stored = [&](const Json& id) {
    const Json state = ok("doc.state", Json::object());
    for (const Json& view : state["drawing"]["views"]) {
      if (view["id"] == id) {
        return view;
      }
    }
    FAIL("no view " << id);
    return Json();
  };
  REQUIRE(stored(frozen)["options"]["autoUpdate"] == false);
  REQUIRE(stored(frozen).contains("updated"));
  REQUIRE_FALSE(stored(live)["options"].contains("autoUpdate"));
  REQUIRE_FALSE(stored(detail).contains("updated"));
  // The block spans x 100 to 150 on the sheet at 1:2: a dimension of the delayed view measures what it shows.
  const Json top = ok("drawingView.curves", {{"id", frozen}});
  REQUIRE(std::abs(width(top) - 50.0) < 1e-6);
  const Json left = sourceWhere(top, [](const Json& c) { return c["type"] == "line" && near(c["start"][0], 100.0) && near(c["end"][0], 100.0); });
  const Json right = sourceWhere(top, [](const Json& c) { return c["type"] == "line" && near(c["start"][0], 150.0) && near(c["end"][0], 150.0); });
  const Json dimension =
      ok("drawingDimension.add", {{"view", frozen}, {"references", {{{"source", left}}, {{"source", right}}}}, {"position", {125.0, 190.0}}})["id"];
  const auto measured = [&] {
    const Json listed = ok("drawingDimension.list", Json::object());
    for (const Json& each : listed["dimensions"]) {
      if (each["id"] == dimension) {
        return each["value"].get<double>();
      }
    }
    FAIL("no dimension");
    return 0.0;
  };
  REQUIRE(std::abs(measured() - 100.0) < 1e-6);
  CHECK(ok("drawing.outOfDate", Json::object())["views"].empty());

  // The block 50 longer: the view that follows the model shows it, the delayed one and its detail go out of date.
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", part}, {"id", 1}, {"params", {{"dx", 150.0}, {"dy", 60.0}, {"dz", 20.0}}}})).empty());
  CHECK(std::abs(width(ok("drawingView.curves", {{"id", live}})) - 75.0) < 1e-6);
  CHECK(std::abs(width(ok("drawingView.curves", {{"id", frozen}})) - 50.0) < 1e-6);
  CHECK(std::abs(measured() - 100.0) < 1e-6);
  const Json late = ok("drawing.outOfDate", Json::object());
  CHECK(late["views"] == Json::array({frozen, detail}));
  CHECK(late["sheets"] == Json::array({created["sheet"]}));
  // The PDF is that of the views as they stand: nothing is updated before exporting.
  const Exported before = exportOf(session, doc, created["sheet"].get<std::uint32_t>(), 1);
  REQUIRE(before.status == 0);
  CHECK((before.bytes.find("150 150 m\n150 180 l\nS") != std::string::npos || before.bytes.find("150 180 m\n150 150 l\nS") != std::string::npos));

  // Refused whole, nothing changed.
  for (const Json& bad : {Json{{"views", "all"}}, Json{{"views", Json::array()}}, Json{{"views", {999}}}, Json{{"sheet", 1}}}) {
    Json params = bad;
    params["doc"] = doc;
    CHECK_FALSE(errorOf(call(session, "drawing.updateViews", params)).empty());
  }
  CHECK(ok("drawing.outOfDate", Json::object())["views"].size() == 2);
  // Updating the view that follows the model changes nothing.
  CHECK(ok("drawing.updateViews", {{"views", {live}}})["updated"].empty());

  // Updating the detail updates the view it follows.
  CHECK(ok("drawing.updateViews", {{"views", {detail}}})["updated"] == Json::array({frozen}));
  CHECK(ok("drawing.outOfDate", Json::object())["views"].empty());
  CHECK(std::abs(width(ok("drawingView.curves", {{"id", frozen}})) - 75.0) < 1e-6);
  CHECK(std::abs(measured() - 150.0) < 1e-6);

  // An update is one step of undo of the drawing.
  ok("doc.undo", Json::object());
  CHECK(std::abs(width(ok("drawingView.curves", {{"id", frozen}})) - 50.0) < 1e-6);
  CHECK(ok("drawing.outOfDate", Json::object())["views"].size() == 2);
  ok("doc.redo", Json::object());
  CHECK(std::abs(width(ok("drawingView.curves", {{"id", frozen}})) - 75.0) < 1e-6);
  CHECK(ok("drawing.outOfDate", Json::object())["views"].empty());

  // Saved and reopened: the option and the stamp come back.
  const Json saved = ok("doc.save", Json::object());
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  const Json state = call(other, "doc.state", {{"doc", opened["doc"]}});
  CHECK(state["drawing"]["views"][0]["options"]["autoUpdate"] == false);
  CHECK(state["drawing"]["views"][0]["updated"] == stored(frozen)["updated"]);
  // The kept bodies are in the file, and were updated from the part as it is: the view is up to date.
  CHECK(opened["problems"].empty());
  CHECK(call(other, "drawing.outOfDate", {{"doc", opened["doc"]}})["views"].empty());
  CHECK(std::abs(width(call(other, "drawingView.curves", {{"doc", opened["doc"]}, {"id", frozen}})) - 75.0) < 1e-6);

  // A feature renamed changes no geometry: the view stays up to date.
  REQUIRE(errorOf(call(session, "feature.rename", {{"doc", part}, {"id", 1}, {"name", "Slab"}})).empty());
  CHECK(ok("drawing.outOfDate", Json::object())["views"].empty());

  // Automatic Update on again: the view follows the model and keeps no stamp.
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", part}, {"id", 1}, {"params", {{"dx", 120.0}, {"dy", 60.0}, {"dz", 20.0}}}})).empty());
  CHECK(std::abs(width(ok("drawingView.curves", {{"id", frozen}})) - 75.0) < 1e-6);
  ok("drawingView.update", {{"id", frozen}, {"options", {{"autoUpdate", true}}}});
  CHECK_FALSE(stored(frozen).contains("updated"));
  CHECK_FALSE(stored(frozen)["options"].contains("autoUpdate"));
  CHECK(std::abs(width(ok("drawingView.curves", {{"id", frozen}})) - 60.0) < 1e-6);
  CHECK(ok("drawing.outOfDate", Json::object())["views"].empty());

  // Closed and opened again in the same session: its kept bodies come from the file, with the copy of
  // the part the file holds, the block 150 long as it was saved, so the view is up to date.
  REQUIRE(errorOf(call(session, "doc.close", {{"doc", doc}})).empty());
  const Json again = call(session, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(again).empty());
  CHECK(call(session, "drawing.outOfDate", {{"doc", again["doc"]}})["views"].empty());
  CHECK(std::abs(width(call(session, "drawingView.curves", {{"doc", again["doc"]}, {"id", frozen}})) - 75.0) < 1e-6);
}

TEST_CASE("views made from a delayed view start with what it keeps, are checked against it, and go out of date with it") {
  Session session{"test"};
  const std::uint32_t part = blockPart(session, "late", 100.0, 60.0, 20.0);
  const Json created = call(session, "drawing.create", {{"part", part}, {"sheet", {{"scale", "1:2"}}}});
  REQUIRE(errorOf(created).empty());
  const auto doc = created["doc"].get<std::uint32_t>();
  const auto run = [&](const std::string& method, Json params) {
    params["doc"] = doc;
    return call(session, method, params);
  };
  const auto width = [](const Json& laid) { return laid["bounds"]["max"][0].get<double>() - laid["bounds"]["min"][0].get<double>(); };
  const Json top = run("drawingView.add", {{"sheet", created["sheet"]}, {"orientation", "top"}, {"origin", {100.0, 200.0}}, {"options", {{"autoUpdate", false}}}})["id"];
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", part}, {"id", 1}, {"params", {{"dx", 150.0}, {"dy", 60.0}, {"dz", 20.0}}}})).empty());
  const Json below = run("drawingView.add", {{"type", "projected"}, {"parent", top}, {"side", "below"}, {"distance", 60.0}});
  REQUIRE(errorOf(below).empty());
  CHECK(std::abs(width(run("drawingView.curves", {{"id", below["id"]}})) - 50.0) < 1e-6);
  // A cut at x 120 crosses the block of 150 but not the block of 100 the view keeps: refused, nothing made.
  const Json beyond = run("drawingView.add", {{"type", "section"}, {"parent", top}, {"side", "right"}, {"distance", 120.0}, {"line", {{"points", {{120.0, 30.0}}}}}});
  CHECK_FALSE(errorOf(beyond).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["drawing"]["views"].size() == 2);
  const Json section = run("drawingView.add", {{"type", "section"}, {"parent", top}, {"side", "right"}, {"distance", 120.0}, {"line", {{"points", {{80.0, 30.0}}}}}});
  REQUIRE(errorOf(section).empty());
  CHECK(run("drawing.outOfDate", Json::object())["views"] == Json::array({top, below["id"], section["id"]}));
  CHECK(run("drawing.updateViews", Json::object())["updated"] == Json::array({top, below["id"], section["id"]}));
  CHECK(std::abs(width(run("drawingView.curves", {{"id", below["id"]}})) - 75.0) < 1e-6);
  CHECK(run("drawing.outOfDate", Json::object())["views"].empty());

  // Its part closed: the views keep what they show, are out of date, and a detail is still made on them.
  REQUIRE(errorOf(call(session, "doc.close", {{"doc", part}})).empty());
  CHECK(run("drawing.outOfDate", Json::object())["views"].size() == 3);
  const Json detail = run("drawingView.add", {{"type", "detail"}, {"parent", top}, {"center", {150.0, 215.0}}, {"radius", 20.0}, {"origin", {300.0, 250.0}}});
  CHECK(errorOf(detail).empty());
  CHECK(errorOf(run("drawingView.curves", {{"id", top}})).empty());
  CHECK(run("drawing.updateViews", Json::object())["updated"].empty());
}

TEST_CASE("a delayed view keeps its frozen geometry in the file, shared between views, and a corrupt copy leaves it out of date") {
  Session session{"test"};
  const std::uint32_t part = blockPart(session, "kept", 100.0, 60.0, 20.0);
  const Json created = call(session, "drawing.create", {{"part", part}, {"sheet", {{"scale", "1:2"}}}});
  REQUIRE(errorOf(created).empty());
  const auto doc = created["doc"].get<std::uint32_t>();
  const auto ok = [&](Session& in, std::uint32_t at, const std::string& method, Json params) {
    params["doc"] = at;
    Json result = call(in, method, params);
    INFO(method << " " << result.dump());
    REQUIRE(errorOf(result).empty());
    return result;
  };
  const auto width = [](const Json& laid) { return laid["bounds"]["max"][0].get<double>() - laid["bounds"]["min"][0].get<double>(); };
  const auto delayed = [&](double y) {
    return ok(session, doc, "drawingView.add",
              {{"sheet", created["sheet"]}, {"orientation", "top"}, {"origin", {100.0, y}}, {"options", {{"autoUpdate", false}}}})["id"];
  };
  const Json first = delayed(150.0);
  const Json second = delayed(50.0);
  // The block spans 100 at 1:2: 50 on the sheet. A dimension between its ends names edges of the kept body.
  const Json top = ok(session, doc, "drawingView.curves", {{"id", first}});
  REQUIRE(std::abs(width(top) - 50.0) < 1e-6);
  const Json left = sourceWhere(top, [](const Json& c) { return c["type"] == "line" && near(c["start"][0], 100.0) && near(c["end"][0], 100.0); });
  const Json right = sourceWhere(top, [](const Json& c) { return c["type"] == "line" && near(c["start"][0], 150.0) && near(c["end"][0], 150.0); });
  const Json dimension = ok(session, doc, "drawingDimension.add",
                            {{"view", first}, {"references", {{{"source", left}}, {{"source", right}}}}, {"position", {125.0, 190.0}}})["id"];
  const auto measured = [&](Session& in, std::uint32_t at) {
    const Json listed = ok(in, at, "drawingDimension.list", Json::object());
    for (const Json& each : listed["dimensions"]) {
      if (each["id"] == dimension) {
        return each["value"].get<double>();
      }
    }
    FAIL("no dimension");
    return 0.0;
  };
  REQUIRE(std::abs(measured(session, doc) - 100.0) < 1e-6);

  // Saved with the part unchanged: both views froze the same body, written once; reopened, up to date.
  const Json unchanged = ok(session, doc, "doc.save", Json::object());
  const Json unchangedFile = Json::parse(unchanged["content"].get<std::string>());
  const Json& keptUnchanged = unchangedFile["parts"][0]["content"]["keptViews"];
  CHECK(keptUnchanged["solids"].size() == 1);
  CHECK(keptUnchanged["views"].size() == 2);
  {
    Session reopened{"test"};
    const Json opened = call(reopened, "doc.load", {{"content", unchanged["content"]}});
    REQUIRE(errorOf(opened).empty());
    CHECK(opened["problems"].empty());
    const auto at = opened["doc"].get<std::uint32_t>();
    CHECK(ok(reopened, at, "drawing.outOfDate", Json::object())["views"].empty());
    CHECK(std::abs(width(ok(reopened, at, "drawingView.curves", {{"id", first}})) - 50.0) < 1e-6);
  }

  // The block 50 longer, then saved: reopened, the views show the block as they froze it, and are out of date.
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", part}, {"id", 1}, {"params", {{"dx", 150.0}, {"dy", 60.0}, {"dz", 20.0}}}})).empty());
  REQUIRE(ok(session, doc, "drawing.outOfDate", Json::object())["views"] == Json::array({first, second}));
  const Json changed = ok(session, doc, "doc.save", Json::object());
  {
    Session reopened{"test"};
    const Json opened = call(reopened, "doc.load", {{"content", changed["content"]}});
    REQUIRE(errorOf(opened).empty());
    CHECK(opened["problems"].empty());
    const auto at = opened["doc"].get<std::uint32_t>();
    CHECK(std::abs(width(ok(reopened, at, "drawingView.curves", {{"id", first}})) - 50.0) < 1e-6);
    CHECK(std::abs(width(ok(reopened, at, "drawingView.curves", {{"id", second}})) - 50.0) < 1e-6);
    CHECK(std::abs(measured(reopened, at) - 100.0) < 1e-6);
    CHECK(ok(reopened, at, "drawing.outOfDate", Json::object())["views"] == Json::array({first, second}));
    // Updated: the block as it is now, 150 long.
    CHECK(ok(reopened, at, "drawing.updateViews", Json::object())["updated"] == Json::array({first, second}));
    CHECK(ok(reopened, at, "drawing.outOfDate", Json::object())["views"].empty());
    CHECK(std::abs(width(ok(reopened, at, "drawingView.curves", {{"id", first}})) - 75.0) < 1e-6);
    CHECK(std::abs(measured(reopened, at) - 150.0) < 1e-6);
    // Archived with its history into another session: undo brings the frozen block back, since the bodies
    // of the stamps the undo steps name are archived too.
    Json archived = call(reopened, "session.save", {{"history", true}});
    REQUIRE(errorOf(archived).empty());
    Session restored{"test"};
    const Json back = call(restored, "session.restore", archived);
    REQUIRE(errorOf(back).empty());
    CHECK(back["problems"].empty());
    CHECK(std::abs(width(ok(restored, at, "drawingView.curves", {{"id", first}})) - 75.0) < 1e-6);
    ok(restored, at, "doc.undo", Json::object());
    CHECK(std::abs(width(ok(restored, at, "drawingView.curves", {{"id", first}})) - 50.0) < 1e-6);
    CHECK(ok(restored, at, "drawing.outOfDate", Json::object())["views"] == Json::array({first, second}));
  }

  // A file whose copy of the geometry is damaged opens: the views show the part as it is, out of date,
  // and the problem is said. Garbled, cut short, badly indexed, or not even an object.
  const auto damaged = [&](const std::function<void(Json&)>& damage) {
    Json file = Json::parse(changed["content"].get<std::string>());
    damage(file["parts"][0]["content"]["keptViews"]);
    Session reopened{"test"};
    const Json opened = call(reopened, "doc.load", {{"content", file.dump()}});
    REQUIRE(errorOf(opened).empty());
    const auto at = opened["doc"].get<std::uint32_t>();
    CHECK(ok(reopened, at, "drawing.outOfDate", Json::object())["views"] == Json::array({first, second}));
    CHECK(std::abs(width(ok(reopened, at, "drawingView.curves", {{"id", first}})) - 75.0) < 1e-6);
    REQUIRE_FALSE(opened["problems"].empty());
    CHECK(opened["problems"][0]["type"] == "keptView");
    CHECK(opened["problems"][0]["message"].get<std::string>().find("cannot be read") != std::string::npos);
    return opened["problems"].size();
  };
  CHECK(damaged([](Json& kept) {
          std::string text = kept["solids"][0].get<std::string>();
          text.replace(text.size() / 2, 8, "garbled!");
          kept["solids"][0] = text;
        }) == 2);
  // A text without size and checksum, as linked geometry in older parts holds, is not taken for a kept view.
  CHECK(damaged([](Json& kept) { kept["solids"][0] = "monge3d-solid 1\n2\nnot\na solid\nCASCADE Topology V1, (c) Matra-Datavision\nLocations 3\n1\n"; }) == 2);
  CHECK(damaged([](Json& kept) {
          const std::string text = kept["solids"][0].get<std::string>();
          kept["solids"][0] = text.substr(0, text.size() / 2);
        }) == 2);
  CHECK(damaged([](Json& kept) {
          kept["views"][0]["bodies"][0]["solid"] = 7;
          kept["views"][1]["occurrences"] = Json::array();
        }) == 2);
  CHECK(damaged([](Json& kept) { kept = "garbage"; }) == 1);

  // A file written before the geometry was saved opens as it did: out of date, nothing said.
  Json older = Json::parse(changed["content"].get<std::string>());
  older["parts"][0]["content"].erase("keptViews");
  Session reopened{"test"};
  const Json opened = call(reopened, "doc.load", {{"content", older.dump()}});
  REQUIRE(errorOf(opened).empty());
  CHECK(opened["problems"].empty());
  CHECK(call(reopened, "drawing.outOfDate", {{"doc", opened["doc"]}})["views"] == Json::array({first, second}));

  // A view id or a feature beyond 32 bits is refused, not wrapped round: that view is said, the other kept.
  CHECK(damaged([](Json& kept) { kept["views"][0]["view"] = 4294967297ULL; }) == 1);
  CHECK(damaged([](Json& kept) { kept["views"][0]["bodies"][0]["feature"] = 4294967297ULL; }) == 1);
}

TEST_CASE("kept views: a copy and a replacement keep their own, undo steps share a body, history and stamps") {
  Session session{"test"};
  const std::uint32_t part = blockPart(session, "kept", 100.0, 60.0, 20.0);
  const Json created = call(session, "drawing.create", {{"part", part}, {"sheet", {{"scale", "1:2"}}}});
  REQUIRE(errorOf(created).empty());
  const auto doc = created["doc"].get<std::uint32_t>();
  const auto ok = [&](std::uint32_t at, const std::string& method, Json params) {
    params["doc"] = at;
    Json result = call(session, method, params);
    INFO(method << " " << result.dump());
    REQUIRE(errorOf(result).empty());
    return result;
  };
  const auto width = [&](std::uint32_t at, const Json& view) {
    const Json laid = ok(at, "drawingView.curves", {{"id", view}});
    return laid["bounds"]["max"][0].get<double>() - laid["bounds"]["min"][0].get<double>();
  };
  const auto stampOf = [&](std::uint32_t at, const Json& view) {
    const Json state = ok(at, "doc.state", Json::object());
    for (const Json& each : state["drawing"]["views"]) {
      if (each["id"] == view) {
        return each.value("updated", std::uint64_t{0});
      }
    }
    FAIL("no view");
    return std::uint64_t{0};
  };
  const Json view = ok(doc, "drawingView.add",
                       {{"sheet", created["sheet"]}, {"orientation", "top"}, {"origin", {100.0, 150.0}}, {"options", {{"autoUpdate", false}}}})["id"];
  const std::uint64_t firstStamp = stampOf(doc, view);

  // Automatic Update on and off again, the part unchanged: a second stamp of the same body. With its history,
  // the session writes both stamps and the body once; without, the current stamp alone.
  ok(doc, "drawingView.update", {{"id", view}, {"options", {{"autoUpdate", true}}}});
  ok(doc, "drawingView.update", {{"id", view}, {"options", {{"autoUpdate", false}}}});
  const std::uint64_t secondStamp = stampOf(doc, view);
  REQUIRE(secondStamp > firstStamp);
  const auto keptIn = [&](const Json& saved) {
    for (const Json& entry : saved["documents"]) {
      if (entry["doc"] == doc) {
        return Json::parse(entry["content"].get<std::string>()).value("keptViews", Json());
      }
    }
    return Json();
  };
  const Json withHistory = call(session, "session.save", {{"history", true}});
  CHECK(keptIn(withHistory)["views"].size() == 2);
  CHECK(keptIn(withHistory)["solids"].size() == 1);
  const Json alone = call(session, "session.save", Json::object());
  REQUIRE(keptIn(alone)["views"].size() == 1);
  CHECK(keptIn(alone)["views"][0]["updated"] == secondStamp);
  CHECK(keptIn(call(session, "session.save", {{"kept", false}})).is_null());
  // Restored without history, then saved with it: the first stamp, absent from what was restored, is not written.
  {
    Session restored{"test"};
    REQUIRE(errorOf(call(restored, "session.restore", alone)).empty());
    const Json again = call(restored, "session.save", {{"history", true}});
    for (const Json& entry : again["documents"]) {
      if (entry["doc"] == doc) {
        const Json kept = Json::parse(entry["content"].get<std::string>())["keptViews"];
        REQUIRE(kept["views"].size() == 1);
        CHECK(kept["views"][0]["updated"] == secondStamp);
      }
    }
  }

  // The block 50 longer, the drawing saved, then opened again as a copy while it is open: each keeps its
  // own bodies, and updating the copy leaves the original as it was.
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", part}, {"id", 1}, {"params", {{"dx", 150.0}, {"dy", 60.0}, {"dz", 20.0}}}})).empty());
  const Json saved = ok(doc, "doc.save", Json::object());
  const Json copy = call(session, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(copy).empty());
  const auto copied = copy["doc"].get<std::uint32_t>();
  REQUIRE(copied != doc);
  CHECK(std::abs(width(copied, view) - 50.0) < 1e-6);
  CHECK(std::abs(width(doc, view) - 50.0) < 1e-6);
  CHECK(ok(copied, "drawing.updateViews", Json::object())["updated"] == Json::array({view}));
  CHECK(std::abs(width(copied, view) - 75.0) < 1e-6);
  CHECK(std::abs(width(doc, view) - 50.0) < 1e-6);
  CHECK(ok(doc, "drawing.outOfDate", Json::object())["views"] == Json::array({view}));

  // Opened with `replace`: the drawing takes the place of the open one, under its id, with the bodies of the file.
  REQUIRE(errorOf(call(session, "doc.close", {{"doc", copied}})).empty());
  ok(doc, "drawing.updateViews", Json::object());
  REQUIRE(std::abs(width(doc, view) - 75.0) < 1e-6);
  const Json replaced = call(session, "doc.load", {{"content", saved["content"]}, {"replace", true}});
  REQUIRE(errorOf(replaced).empty());
  CHECK(replaced["doc"] == doc);
  CHECK(std::abs(width(doc, view) - 50.0) < 1e-6);
  CHECK(stampOf(doc, view) == secondStamp);
  CHECK(ok(doc, "drawing.outOfDate", Json::object())["views"] == Json::array({view}));

  // A stamp handed out after opening a file is above every stamp it names, kept bodies or not.
  Json far = Json::parse(saved["content"].get<std::string>());
  const std::uint64_t farStamp = 4000000000000000000ULL;
  far["parts"][0]["content"].erase("keptViews");
  far["parts"][0]["content"]["drawing"]["views"][0]["updated"] = farStamp;
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", far.dump()}});
  REQUIRE(errorOf(opened).empty());
  const Json updated = call(other, "drawing.updateViews", {{"doc", opened["doc"]}});
  REQUIRE(errorOf(updated).empty());
  CHECK(call(other, "doc.state", {{"doc", opened["doc"]}})["drawing"]["views"][0]["updated"].get<std::uint64_t>() > farStamp);
}

TEST_CASE("the pages of the whole drawing's PDF follow the order of the sheets") {
  Sheet s;
  const Json second = s.ok("sheet.add", {{"size", "A4"}, {"orientation", "portrait"}, {"name", "Details"}});
  s.ok("sheet.move", {{"id", second["id"]}, {"to", 0}});
  const Exported whole = exportOf(s.session, s.doc, 0, 1);
  REQUIRE(whole.status == 0);
  checkPdf(whole.bytes);
  const std::string& pdf = whole.bytes;
  // The body of object `n`, from its header to its end.
  const auto object = [&](const std::string& n) {
    const std::size_t from = pdf.find("\n" + n + " 0 obj");
    REQUIRE(from != std::string::npos);
    return pdf.substr(from, pdf.find("endobj", from) - from);
  };
  std::smatch kids;
  REQUIRE(std::regex_search(pdf, kids, std::regex(R"(/Kids \[(\d+) 0 R (\d+) 0 R\] /Count 2)")));
  const std::array<std::pair<double, std::string>, 2> expected{{{595.28, "(1/2) Tj"}, {1190.55, "(2/2) Tj"}}};
  for (std::size_t page = 0; page < 2; ++page) {
    const std::string body = object(kids[page + 1].str());
    std::smatch box;
    REQUIRE(std::regex_search(body, box, std::regex(R"(/MediaBox \[0 0 ([0-9.]+) )")));
    CHECK(std::abs(std::stod(box[1].str()) - expected.at(page).first) < 0.01);
    std::smatch contents;
    REQUIRE(std::regex_search(body, contents, std::regex(R"(/Contents (\d+) 0 R)")));
    CHECK(object(contents[1].str()).find(expected.at(page).second) != std::string::npos);
  }
}

TEST_CASE("the dimensions and the breaks of a view go with it to another sheet") {
  Sheet s;
  const auto top = s.views.front()["view"].get<std::uint32_t>();
  s.ok("drawingView.update", {{"id", top}, {"breaks", Json::array({Json{{"direction", "horizontal"}, {"from", 2.0}, {"to", 38.0}}})}});
  const Json broken = s.ok("drawingView.curves", {{"id", top}});
  const Json before = s.ok("drawingDimension.list", {{"sheet", s.sheet}})["dimensions"];
  REQUIRE(before.size() == 3);
  const auto second = s.ok("sheet.add", Json::object())["id"].get<std::uint32_t>();
  s.ok("drawingView.update", {{"id", top}, {"sheet", second}});
  CHECK(s.ok("drawingDimension.list", {{"sheet", s.sheet}})["dimensions"].empty());
  const Json after = s.ok("drawingDimension.list", {{"sheet", second}})["dimensions"];
  REQUIRE(after.size() == 3);
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK(after[k]["sheet"] == second);
    CHECK(after[k]["state"] == "upToDate");
    CHECK(after[k]["text"] == before[k]["text"]);
    CHECK(after[k]["dimensionLine"] == before[k]["dimensionLine"]);
  }
  const Json moved = s.ok("drawingView.curves", {{"id", top}});
  CHECK(moved["sheet"] == second);
  CHECK(moved["bounds"] == broken["bounds"]);
  CHECK(s.ok("doc.state", Json::object())["drawing"]["views"][0]["breaks"].size() == 1);
}

TEST_CASE("the exports carry the sheet references of a section view apart from its parent, and a copied view takes its dimensions") {
  Sheet s;
  const auto top = s.views.front()["view"].get<std::uint32_t>();
  const auto second = s.ok("sheet.add", {{"name", "Details"}})["id"].get<std::uint32_t>();
  const auto cut = s.ok("drawingView.add", {{"type", "section"}, {"parent", top}, {"side", "above"}, {"distance", 60.0}, {"line", {{"points", {{0.0, 30.0}}}}}})["id"];
  s.ok("drawingView.update", {{"id", cut}, {"sheet", second}});
  const std::string label = s.ok("drawingView.curves", {{"id", cut}})["items"].back()["text"].get<std::string>();
  REQUIRE(label.starts_with("SHEET 1 ZONE "));
  const std::string mark = "SHEET 2 ZONE ";
  for (std::uint32_t format : {0U, 2U}) {
    const std::string onSecond = exportOf(s.session, s.doc, second, format).bytes;
    CHECK(onSecond.find(label) != std::string::npos);
    const std::string onFirst = exportOf(s.session, s.doc, s.sheet, format).bytes;
    CHECK(occurrences(onFirst, mark) == 2);
  }

  // The copy of the top view on the second sheet takes its three dimensions, measuring as they do.
  const auto copy = s.ok("drawingView.copy", {{"id", top}, {"sheet", second}})["id"];
  const Json copied = s.ok("drawingDimension.list", {{"sheet", second}})["dimensions"];
  REQUIRE(copied.size() == 3);
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK(copied[k]["view"] == copy);
    CHECK(copied[k]["text"] == s.dimensions[k]["text"]);
  }
  CHECK(s.ok("drawingDimension.list", {{"sheet", s.sheet}})["dimensions"] == s.dimensions);
}

TEST_CASE("a feature control frame attached to a dimension of a copied view is attached to that dimension's copy") {
  Sheet s;
  const auto top = s.views.front()["view"].get<std::uint32_t>();
  const auto dimension = s.dimensions[0]["id"];
  s.ok("drawingAnnotation.add", {{"kind", "featureControlFrame"}, {"attach", {{"dimension", dimension}}}, {"characteristic", "perpendicularity"}, {"tolerance", "0.02"},
                                 {"datums", {{{"letter", "A"}}}}});
  const auto second = s.ok("sheet.add", {{"name", "Details"}})["id"].get<std::uint32_t>();
  s.ok("drawingView.copy", {{"id", top}, {"sheet", second}});
  const Json copiedDimensions = s.ok("drawingDimension.list", {{"sheet", second}})["dimensions"];
  const Json frames = s.ok("drawingAnnotation.list", {{"sheet", second}})["annotations"];
  REQUIRE(frames.size() == 1);
  CHECK(frames[0]["kind"] == "featureControlFrame");
  CHECK(frames[0]["attachedTo"] == copiedDimensions[0]["id"]);
  CHECK(frames[0]["attachedTo"] != dimension);
  const Json original = s.ok("drawingAnnotation.list", {{"sheet", s.sheet}})["annotations"];
  REQUIRE(original.size() == 1);
  CHECK(original[0]["attachedTo"] == dimension);
}

namespace {

// The texts of the PMI a view inherits.
std::vector<Json> inheritedTexts(const Json& laid) {
  std::vector<Json> texts;
  for (const Json& pmi : laid.value("pmi", Json::array())) {
    for (const Json& item : pmi["items"]) {
      if (item["kind"] == "text") {
        texts.push_back(item);
      }
    }
  }
  return texts;
}

}  // namespace

TEST_CASE("a drawing view inherits the PMI of its model view or those parallel to it, drawn on its sheet at its scale and exported") {
  Session session{"test"};
  const std::uint32_t part = blockPart(session, "block", 100.0, 60.0, 20.0);
  const auto save = [&](const Json& pmi) { REQUIRE(errorOf(call(session, "pmi.save", {{"doc", part}, {"pmi", pmi}})).empty()); };
  const Json front = {{"name", "Note 1"}, {"type", "note"}, {"text", "DEBURR"}, {"refs", Json::array()},
                      {"plane", {{"origin", {0.0, 0.0, 0.0}}, {"normal", {0.0, -1.0, 0.0}}, {"xAxis", {1.0, 0.0, 0.0}}}},
                      {"origin", {40.0, 30.0}}, {"views", Json::array({"Front"})}, {"allViews", false}};
  save(front);
  Json top = front;
  top["name"] = "Note 2";
  top["text"] = "TOP SIDE";
  top["plane"] = {{"origin", {0.0, 0.0, 20.0}}, {"normal", {0.0, 0.0, 1.0}}, {"xAxis", {1.0, 0.0, 0.0}}};
  save(top);
  const Json listed = call(session, "pmi.list", {{"doc", part}});
  Json model;
  for (const Json& item : listed["pmi"][0]["laid"]["items"]) {
    if (item["kind"] == "text") {
      model = item;
    }
  }
  REQUIRE(model["text"] == "DEBURR");
  const double x = model["at"][0].get<double>();
  const double y = model["at"][1].get<double>();

  const Json created = call(session, "drawing.create", {{"part", part}, {"sheet", {{"scale", "1:2"}}}});
  REQUIRE(errorOf(created).empty());
  const auto doc = created["doc"].get<std::uint32_t>();
  const auto ok = [&](const std::string& method, Json params) {
    params["doc"] = doc;
    Json result = call(session, method, params);
    INFO(method << " " << result.dump());
    REQUIRE(errorOf(result).empty());
    return result;
  };
  const Json frontView = ok("drawingView.add", {{"sheet", created["sheet"]}, {"orientation", "front"}, {"origin", {100.0, 150.0}}, {"options", {{"pmi", "modelView"}}}})["id"];
  const auto laid = [&](const Json& view) { return ok("drawingView.curves", {{"id", view}}); };

  // Only the note of the Front model view, its plane square to the view; at the scale of the view, where the part puts it.
  std::vector<Json> texts = inheritedTexts(laid(frontView));
  REQUIRE(texts.size() == 1);
  CHECK(texts[0]["text"] == "DEBURR");
  CHECK_THAT(texts[0]["at"][0].get<double>(), WithinAbs(100.0 + 0.5 * x, 1e-6));
  CHECK_THAT(texts[0]["at"][1].get<double>(), WithinAbs(150.0 + 0.5 * y, 1e-6));
  CHECK_THAT(texts[0]["height"].get<double>(), WithinAbs(0.5 * model["height"].get<double>(), 1e-9));
  CHECK_THAT(texts[0]["angle"].get<double>(), WithinAbs(0.0, 1e-9));
  CHECK(laid(frontView)["pmi"][0]["name"] == "Note 1");

  // A view seen along no model view showing them, or without the option, inherits none; Parallel takes every PMI square to it.
  const Json plain = ok("drawingView.add", {{"sheet", created["sheet"]}, {"orientation", "top"}, {"origin", {300.0, 150.0}}})["id"];
  CHECK(inheritedTexts(laid(plain)).empty());
  ok("drawingView.update", {{"id", plain}, {"options", {{"pmi", "modelView"}}}});
  CHECK(inheritedTexts(laid(plain)).empty());
  ok("drawingView.update", {{"id", plain}, {"options", {{"pmi", "parallel"}}}});
  texts = inheritedTexts(laid(plain));
  REQUIRE(texts.size() == 1);
  CHECK(texts[0]["text"] == "TOP SIDE");
  CHECK(ok("doc.state", Json::object())["drawing"]["views"][1]["options"]["pmi"] == "parallel");
  ok("drawingView.update", {{"id", plain}, {"options", {{"pmi", "none"}}}});
  CHECK_FALSE(ok("doc.state", Json::object())["drawing"]["views"][1]["options"].contains("pmi"));

  // Seen from behind, a text keeps the box it covers and still reads from left to right.
  const Json back = ok("drawingView.add", {{"sheet", created["sheet"]}, {"orientation", "back"}, {"origin", {300.0, 60.0}}, {"options", {{"pmi", "parallel"}}}})["id"];
  texts = inheritedTexts(laid(back));
  REQUIRE(texts.size() == 1);
  CHECK(texts[0]["anchor"] == "end");
  CHECK_THAT(texts[0]["angle"].get<double>(), WithinAbs(0.0, 1e-9));
  CHECK_THAT(texts[0]["at"][0].get<double>(), WithinAbs(300.0 - 0.5 * x, 1e-6));

  // The exports draw them.
  const Exported svg = exportOf(session, doc, created["sheet"].get<std::uint32_t>(), 0);
  REQUIRE(svg.status == 0);
  CHECK(svg.bytes.find(">DEBURR<") != std::string::npos);
  CHECK(svg.bytes.find(">TOP SIDE<") == std::string::npos);

  // The view follows the PMI: a change of its text, its deletion.
  Json changed = front;
  changed["text"] = "DEBURR ALL EDGES";
  save(changed);
  texts = inheritedTexts(laid(frontView));
  REQUIRE(texts.size() == 1);
  CHECK(texts[0]["text"] == "DEBURR ALL EDGES");
  REQUIRE(errorOf(call(session, "pmi.delete", {{"doc", part}, {"name", "Note 1"}})).empty());
  CHECK(inheritedTexts(laid(frontView)).empty());

  CHECK_FALSE(errorOf(call(session, "drawingView.update", {{"doc", doc}, {"id", frontView}, {"options", {{"pmi", "all"}}}})).empty());
}
