// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// An ASCII DXF of release 2000 (AC1015) written by hand: the tables, blocks and
// objects that release requires, and the display list in model space, one
// layer per kind of line, dimensions exploded into lines, solids and texts.

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <map>
#include <stdexcept>
#include <numbers>
#include <string>
#include <utility>
#include <vector>

#include "drawing_crosshatch.hpp"
#include "drawing_export.hpp"

namespace model::drawing::display {

namespace {

class Writer {
 public:
  void pair(int code, const std::string& value) {
    std::array<char, 8> head{};
    std::snprintf(head.data(), head.size(), "%3d\n", code);
    out_ += head.data();
    out_ += value;
    out_ += '\n';
  }
  void pair(int code, double value) { pair(code, number(value)); }
  void integer(int code, long value) { pair(code, std::to_string(value)); }
  std::string handle() {
    std::array<char, 16> text{};
    std::snprintf(text.data(), text.size(), "%X", next_++);
    return text.data();
  }
  void point(int code, Point p) {
    pair(code, p[0]);
    pair(code + 10, p[1]);
    pair(code + 20, 0.0);
  }
  std::string take() { return std::move(out_); }
  unsigned seed() const { return next_; }

 private:
  std::string out_;
  unsigned next_ = 0x20;
};

// DXF text is in the code page of the header; what lies outside ASCII is written \U+XXXX, and
// beyond the Basic Multilingual Plane, which that escape cannot reach, "?". A "%" is written
// "%%%", the control code of a literal percent, so that "%%c" in a text is not turned into a
// diameter sign. R2000 holds at most 256 characters in a text: it is cut before the escape
// or control code that would cross that limit.
std::string dxfText(const std::string& utf8) {
  constexpr std::size_t limit = 256;
  std::string out;
  for (std::size_t i = 0; i < utf8.size();) {
    const auto lead = static_cast<unsigned char>(utf8[i]);
    std::uint32_t cp = lead;
    std::size_t length = 1;
    if (lead >= 0xf0) {
      cp = lead & 0x07U;
      length = 4;
    } else if (lead >= 0xe0) {
      cp = lead & 0x0fU;
      length = 3;
    } else if (lead >= 0xc0) {
      cp = lead & 0x1fU;
      length = 2;
    }
    for (std::size_t k = 1; k < length && i + k < utf8.size(); ++k) {
      cp = (cp << 6U) | (static_cast<unsigned char>(utf8[i + k]) & 0x3fU);
    }
    i += length;
    std::string piece;
    if (cp == '%') {
      piece = "%%%";
    } else if (cp >= 0x20 && cp < 0x7f) {
      piece = std::string(1, static_cast<char>(cp));
    } else if (cp > 0xffff) {
      piece = "?";
    } else if (cp >= 0x80) {
      std::array<char, 16> escape{};
      std::snprintf(escape.data(), escape.size(), "\\U+%04X", static_cast<unsigned>(cp));
      piece = escape.data();
    }
    if (out.size() + piece.size() > limit) {
      break;
    }
    out += piece;
  }
  return out;
}

// In hundredths of a millimetre, as group 370 takes it.
long lineweight(double width) { return std::lround(width * 100.0); }

void table(Writer& w, const char* name, int count, const std::string& handle) {
  w.pair(0, "TABLE");
  w.pair(2, name);
  w.pair(5, handle);
  w.pair(330, "0");
  w.pair(100, "AcDbSymbolTable");
  w.integer(70, count);
}

void record(Writer& w, const char* type, const std::string& owner, const char* subclass, const std::string& name) {
  w.pair(0, type);
  w.pair(5, w.handle());
  w.pair(330, owner);
  w.pair(100, "AcDbSymbolTableRecord");
  w.pair(100, subclass);
  w.pair(2, name);
  w.integer(70, 0);
}

constexpr const char* dashedType = "ISO02W100";
constexpr const char* chainType = "ISO04W100";

int nearestIndex(int rgb) {
  static constexpr std::array<std::array<int, 3>, 9> palette{{{255, 0, 0}, {255, 255, 0}, {0, 255, 0}, {0, 255, 255}, {0, 0, 255}, {255, 0, 255}, {0, 0, 0}, {128, 128, 128}, {192, 192, 192}}};
  int best = 7;
  int closest = 1 << 30;
  for (std::size_t i = 0; i < palette.size(); ++i) {
    const int dr = ((rgb >> 16) & 0xff) - palette.at(i)[0];
    const int dg = ((rgb >> 8) & 0xff) - palette.at(i)[1];
    const int db = (rgb & 0xff) - palette.at(i)[2];
    if (dr * dr + dg * dg + db * db < closest) {
      closest = dr * dr + dg * dg + db * db;
      best = static_cast<int>(i) + 1;
    }
  }
  return best;
}

void entity(Writer& w, const char* type, const std::string& owner, const Item& item, const char* subclass) {
  w.pair(0, type);
  w.pair(5, w.handle());
  w.pair(330, owner);
  w.pair(100, "AcDbEntity");
  w.pair(8, item.layerName.empty() ? std::string(layerNames.at(static_cast<std::size_t>(item.layer))) : item.layerName);
  // The hidden layer is dashed itself; elsewhere a line type other than continuous goes on the entity.
  if (item.style == Item::LineStyle::Chain) {
    w.pair(6, chainType);
  } else if (item.style == Item::LineStyle::Dashed && item.layer != Layer::Hidden) {
    w.pair(6, dashedType);
  }
  if (item.kind != Item::Kind::Arrow && item.kind != Item::Kind::Fill && item.kind != Item::Kind::Text) {
    w.integer(370, lineweight(item.width));
  }
  if (!item.color.empty()) {
    // Group 420, a true colour 0xRRGGBB, which readers prefer to the colour of the layer, after group 62, the
    // nearest of the first nine colours of the AutoCAD index, for readers of release 2000 that know no other.
    const auto rgb = static_cast<int>(std::stoul(item.color.substr(1), nullptr, 16));
    w.integer(62, nearestIndex(rgb));
    w.integer(420, rgb);
  }
  w.pair(100, subclass);
}

}  // namespace

std::string dxf(const List& list) {
  Writer body;
  const auto dash = dashOf(list.thin);
  const char* dashed = dashedType;

  body.pair(0, "SECTION");
  body.pair(2, "CLASSES");
  body.pair(0, "ENDSEC");
  body.pair(0, "SECTION");
  body.pair(2, "TABLES");

  const std::string vports = body.handle();
  table(body, "VPORT", 1, vports);
  record(body, "VPORT", vports, "AcDbViewportTableRecord", "*Active");
  body.pair(10, 0.0);
  body.pair(20, 0.0);
  body.pair(11, 1.0);
  body.pair(21, 1.0);
  body.pair(12, list.width / 2.0);
  body.pair(22, list.height / 2.0);
  body.pair(40, list.height);
  body.pair(41, list.width / list.height);
  // The view direction: looking down Z onto the sheet.
  body.pair(16, 0.0);
  body.pair(26, 0.0);
  body.pair(36, 1.0);
  body.pair(0, "ENDTAB");

  const std::string ltypes = body.handle();
  table(body, "LTYPE", 5, ltypes);
  for (const char* name : {"ByBlock", "ByLayer", "Continuous"}) {
    record(body, "LTYPE", ltypes, "AcDbLinetypeTableRecord", name);
    body.pair(3, std::string(name) == "Continuous" ? "Solid line" : "");
    body.integer(72, 65);
    body.integer(73, 0);
    body.pair(40, 0.0);
  }
  record(body, "LTYPE", ltypes, "AcDbLinetypeTableRecord", dashed);
  body.pair(3, "ISO 128-2 type 02.1, dashed: dashes of 12 widths, gaps of 3");
  body.integer(72, 65);
  body.integer(73, 2);
  body.pair(40, dash[0] + dash[1]);
  body.pair(49, dash[0]);
  body.integer(74, 0);
  body.pair(49, -dash[1]);
  body.integer(74, 0);
  const auto chain = chainOf(list.thin);
  record(body, "LTYPE", ltypes, "AcDbLinetypeTableRecord", chainType);
  body.pair(3, "ISO 128-2 type 04.1, long-dashed dotted: dashes of 24 widths, gaps of 3, dots");
  body.integer(72, 65);
  body.integer(73, 4);
  body.pair(40, chain[0] + chain[1] + chain[2] + chain[3]);
  for (const double element : {chain[0], -chain[1], chain[2], -chain[3]}) {
    body.pair(49, element);
    body.integer(74, 0);
  }
  body.pair(0, "ENDTAB");

  std::vector<std::string> named;
  for (const Item& item : list.items) {
    if (!item.layerName.empty() && std::find(named.begin(), named.end(), item.layerName) == named.end()) {
      named.push_back(item.layerName);
    }
  }
  const std::string layers = body.handle();
  table(body, "LAYER", static_cast<int>(layerNames.size() + named.size()) + 1, layers);
  record(body, "LAYER", layers, "AcDbLayerTableRecord", "0");
  body.integer(62, 7);
  body.pair(6, "Continuous");
  body.integer(370, -3);
  for (std::size_t i = 0; i < layerNames.size(); ++i) {
    const auto layer = static_cast<Layer>(i);
    record(body, "LAYER", layers, "AcDbLayerTableRecord", layerNames.at(i));
    // Colour 7 is black on a white sheet and white on a black screen.
    body.integer(62, 7);
    body.pair(6, layer == Layer::Hidden ? dashed : "Continuous");
    const double width = layer == Layer::Visible ? list.thick : layer == Layer::Border ? 0.7 : list.thin;
    body.integer(370, lineweight(width));
  }
  for (const std::string& name : named) {
    record(body, "LAYER", layers, "AcDbLayerTableRecord", name);
    body.integer(62, 7);
    body.pair(6, "Continuous");
    body.integer(370, lineweight(list.thin));
  }
  body.pair(0, "ENDTAB");

  const std::string styles = body.handle();
  table(body, "STYLE", 1, styles);
  record(body, "STYLE", styles, "AcDbTextStyleTableRecord", "Standard");
  body.pair(40, 0.0);
  body.pair(41, 1.0);
  body.pair(50, 0.0);
  body.integer(71, 0);
  body.pair(42, 3.5);
  body.pair(3, "osifont.ttf");
  body.pair(4, "");
  body.pair(0, "ENDTAB");

  for (const char* name : {"VIEW", "UCS"}) {
    table(body, name, 0, body.handle());
    body.pair(0, "ENDTAB");
  }

  const std::string appids = body.handle();
  table(body, "APPID", 1, appids);
  record(body, "APPID", appids, "AcDbRegAppTableRecord", "ACAD");
  body.pair(0, "ENDTAB");

  const std::string dimstyles = body.handle();
  table(body, "DIMSTYLE", 1, dimstyles);
  body.pair(100, "AcDbDimStyleTable");
  body.pair(0, "DIMSTYLE");
  body.pair(105, body.handle());
  body.pair(330, dimstyles);
  body.pair(100, "AcDbSymbolTableRecord");
  body.pair(100, "AcDbDimStyleTableRecord");
  body.pair(2, "Standard");
  body.integer(70, 0);
  body.pair(0, "ENDTAB");

  const std::string blockRecords = body.handle();
  table(body, "BLOCK_RECORD", 2, blockRecords);
  const std::string modelSpace = body.handle();
  const std::string paperSpace = body.handle();
  for (const auto& [name, handle] : {std::pair{"*Model_Space", modelSpace}, std::pair{"*Paper_Space", paperSpace}}) {
    body.pair(0, "BLOCK_RECORD");
    body.pair(5, handle);
    body.pair(330, blockRecords);
    body.pair(100, "AcDbSymbolTableRecord");
    body.pair(100, "AcDbBlockTableRecord");
    body.pair(2, name);
  }
  body.pair(0, "ENDTAB");
  body.pair(0, "ENDSEC");

  body.pair(0, "SECTION");
  body.pair(2, "BLOCKS");
  for (const auto& [name, owner] : {std::pair{"*Model_Space", modelSpace}, std::pair{"*Paper_Space", paperSpace}}) {
    const bool paper = owner == paperSpace;
    body.pair(0, "BLOCK");
    body.pair(5, body.handle());
    body.pair(330, owner);
    body.pair(100, "AcDbEntity");
    if (paper) {
      body.integer(67, 1);
    }
    body.pair(8, "0");
    body.pair(100, "AcDbBlockBegin");
    body.pair(2, name);
    body.integer(70, 0);
    body.point(10, {0.0, 0.0});
    body.pair(3, name);
    body.pair(1, "");
    body.pair(0, "ENDBLK");
    body.pair(5, body.handle());
    body.pair(330, owner);
    body.pair(100, "AcDbEntity");
    if (paper) {
      body.integer(67, 1);
    }
    body.pair(8, "0");
    body.pair(100, "AcDbBlockEnd");
  }
  body.pair(0, "ENDSEC");

  body.pair(0, "SECTION");
  body.pair(2, "ENTITIES");
  for (const Item& item : list.items) {
    if (item.layer == Layer::Shading) {
      continue;
    }
    switch (item.kind) {
      case Item::Kind::Line:
        entity(body, "LINE", modelSpace, item, "AcDbLine");
        body.point(10, item.points[0]);
        body.point(11, item.points[1]);
        break;
      case Item::Kind::Polyline:
        entity(body, "LWPOLYLINE", modelSpace, item, "AcDbPolyline");
        body.integer(90, static_cast<long>(item.points.size()));
        // Bit 128 runs the line type pattern on across the vertices, as a dashed outline must.
        body.integer(70, (item.closed ? 1 : 0) | 128);
        for (const Point& p : item.points) {
          body.pair(10, p[0]);
          body.pair(20, p[1]);
        }
        break;
      case Item::Kind::Arc:
        entity(body, item.whole() ? "CIRCLE" : "ARC", modelSpace, item, "AcDbCircle");
        body.point(10, item.center);
        body.pair(40, item.radius);
        if (!item.whole()) {
          body.pair(100, "AcDbArc");
          body.pair(50, item.startAngle);
          body.pair(51, item.endAngle);
        }
        break;
      case Item::Kind::Ellipse: {
        entity(body, "ELLIPSE", modelSpace, item, "AcDbEllipse");
        body.point(10, item.center);
        const double r = item.rotation * std::numbers::pi / 180.0;
        body.point(11, {item.radius * std::cos(r), item.radius * std::sin(r)});
        body.pair(210, 0.0);
        body.pair(220, 0.0);
        body.pair(230, 1.0);
        body.pair(40, item.radius > 0.0 ? item.minor / item.radius : 1.0);
        const double start = item.whole() ? 0.0 : item.startAngle * std::numbers::pi / 180.0;
        body.pair(41, start);
        body.pair(42, item.whole() ? 2.0 * std::numbers::pi : item.endAngle * std::numbers::pi / 180.0);
        break;
      }
      case Item::Kind::Arrow:
      case Item::Kind::Fill:
        if (!item.rings.empty()) {
          // A fill of several loops goes as the trapezoids that tile it by the even-odd rule, a SOLID each.
          std::vector<hatching::Loop> loops(1);
          for (std::size_t i = 0; i < item.points.size(); ++i) {
            if (std::find(item.rings.begin(), item.rings.end(), i) != item.rings.end()) {
              loops.emplace_back();
            }
            loops.back().push_back(item.points[i]);
          }
          for (const hatching::Loop& t : hatching::trapezoids(loops)) {
            entity(body, "SOLID", modelSpace, item, "AcDbTrace");
            // SOLID takes its corners in a Z: the third is across from the second.
            body.point(10, t[0]);
            body.point(11, t[1]);
            body.point(12, t[3]);
            body.point(13, t[2]);
          }
          break;
        }
        // A SOLID has three or four corners: a polygon goes as a fan of triangles from its first.
        for (std::size_t i = 1; i + 1 < item.points.size(); ++i) {
          entity(body, "SOLID", modelSpace, item, "AcDbTrace");
          body.point(10, item.points[0]);
          body.point(11, item.points[i]);
          body.point(12, item.points[i + 1]);
          body.point(13, item.points[i + 1]);
        }
        break;
      case Item::Kind::Text:
        entity(body, "TEXT", modelSpace, item, "AcDbText");
        body.point(10, item.center);
        body.pair(40, item.height);
        body.pair(1, dxfText(item.text));
        body.pair(50, item.angle);
        body.pair(7, "Standard");
        if (item.anchor != Item::Anchor::Left) {
          body.integer(72, item.anchor == Item::Anchor::Centre ? 1 : 2);
          body.point(11, item.center);
        }
        body.pair(100, "AcDbText");
        break;
    }
  }
  body.pair(0, "ENDSEC");

  body.pair(0, "SECTION");
  body.pair(2, "OBJECTS");
  const std::string root = body.handle();
  const std::string groups = body.handle();
  body.pair(0, "DICTIONARY");
  body.pair(5, root);
  body.pair(330, "0");
  body.pair(100, "AcDbDictionary");
  body.integer(281, 1);
  body.pair(3, "ACAD_GROUP");
  body.pair(350, groups);
  body.pair(0, "DICTIONARY");
  body.pair(5, groups);
  body.pair(330, root);
  body.pair(100, "AcDbDictionary");
  body.integer(281, 1);
  body.pair(0, "ENDSEC");
  body.pair(0, "EOF");

  Writer head;
  head.pair(0, "SECTION");
  head.pair(2, "HEADER");
  head.pair(9, "$ACADVER");
  head.pair(1, "AC1015");
  head.pair(9, "$DWGCODEPAGE");
  head.pair(3, "ANSI_1252");
  head.pair(9, "$HANDSEED");
  std::array<char, 16> seed{};
  std::snprintf(seed.data(), seed.size(), "%X", body.seed());
  head.pair(5, seed.data());
  head.pair(9, "$INSUNITS");
  head.integer(70, 4);
  head.pair(9, "$MEASUREMENT");
  head.integer(70, 1);
  head.pair(9, "$LWDISPLAY");
  head.integer(290, 1);
  head.pair(9, "$EXTMIN");
  head.point(10, {0.0, 0.0});
  head.pair(9, "$EXTMAX");
  head.point(10, {list.width, list.height});
  head.pair(9, "$LIMMIN");
  head.pair(10, 0.0);
  head.pair(20, 0.0);
  head.pair(9, "$LIMMAX");
  head.pair(10, list.width);
  head.pair(20, list.height);
  head.pair(9, "$LTSCALE");
  head.pair(40, 1.0);
  head.pair(0, "ENDSEC");
  return head.take() + body.take();
}

}  // namespace model::drawing::display

namespace model::drawing {

namespace {

// The layers and colours of the flat pattern display: centre lines red up and blue down, tangent lines magenta,
// interior cutouts cyan, the exterior in the colour of the layer.
struct PatternKind {
  const char* layer;
  const char* color;
  display::Item::LineStyle style;
  bool thick;
};

const std::map<std::string, PatternKind>& patternKinds() {
  using Style = display::Item::LineStyle;
  static const std::map<std::string, PatternKind> known = {{"exterior", {"EXTERIOR", "", Style::Continuous, true}},
                                                           {"interiorCutout", {"INTERIOR_CUTOUTS", "#00ffff", Style::Continuous, true}},
                                                           {"bendUpCentre", {"BEND_UP_CENTERLINES", "#ff0000", Style::Chain, false}},
                                                           {"bendDownCentre", {"BEND_DOWN_CENTERLINES", "#0000ff", Style::Chain, false}},
                                                           {"bendTangent", {"BEND_TANGENT_LINES", "#ff00ff", Style::Continuous, false}}};
  return known;
}

// Two decimals at most, trailing zeros left out.
std::string rounded(double value) { return display::number(std::round(value * 100.0) / 100.0); }

}  // namespace

const std::vector<std::string>& flatPatternKinds() {
  static const std::vector<std::string> kinds = {"exterior", "interiorCutout", "bendUpCentre", "bendDownCentre", "bendTangent"};
  return kinds;
}

std::vector<display::Item> flatPatternItems(const Json& pattern, const std::vector<std::string>& kinds, display::Point origin, double scale, double thick, double thin,
                                            bool labels) {
  using display::Item;
  const auto& known = patternKinds();
  for (const std::string& kind : kinds) {
    if (!known.contains(kind)) {
      throw std::invalid_argument("unknown kind of flat pattern curve: " + kind);
    }
  }
  const auto at = [&](const Json& point) { return display::Point{origin[0] + scale * point.at(0).get<double>(), origin[1] + scale * point.at(1).get<double>()}; };
  std::vector<Item> items;
  items.reserve(pattern.at("curves").size() + pattern.at("bends").size());
  for (const Json& curve : pattern.at("curves")) {
    const std::string kind = curve.at("kind").get<std::string>();
    const auto found = known.find(kind);
    if (found == known.end() || (kind != "exterior" && std::find(kinds.begin(), kinds.end(), kind) == kinds.end())) {
      continue;
    }
    Item item;
    item.layer = display::Layer::Visible;
    item.layerName = found->second.layer;
    item.color = found->second.color;
    item.style = found->second.style;
    item.width = found->second.thick ? thick : thin;
    const std::string type = curve.at("type").get<std::string>();
    if (type == "arc") {
      item.kind = Item::Kind::Arc;
      item.center = at(curve.at("center"));
      item.radius = scale * curve.at("radius").get<double>();
      item.startAngle = curve.at("startAngle").get<double>();
      item.endAngle = curve.at("endAngle").get<double>();
    } else {
      item.kind = type == "line" ? Item::Kind::Line : Item::Kind::Polyline;
      item.points.reserve(curve.at("points").size());
      for (const Json& point : curve.at("points")) {
        item.points.push_back(at(point));
      }
    }
    items.push_back(std::move(item));
  }
  if (!labels) {
    return items;
  }
  constexpr double height = 2.5;
  constexpr double gap = 1.0;
  for (const Json& bend : pattern.at("bends")) {
    if (!bend.contains("label") || !bend.contains("at")) {
      continue;
    }
    // Aligned on the centre line, its foot a gap above it, never upside down.
    double angle = bend.value("along", 0.0);
    while (angle > 90.0 + 1e-9) {
      angle -= 180.0;
    }
    while (angle <= -90.0 + 1e-9) {
      angle += 180.0;
    }
    const double radians = angle * std::numbers::pi / 180.0;
    const display::Point middle = at(bend.at("at"));
    const display::Point foot{middle[0] - gap * std::sin(radians), middle[1] + gap * std::cos(radians)};
    items.push_back(display::text(display::Layer::Dimensions, bend.at("label").get<std::string>(), foot, height, angle, Item::Anchor::Centre));
  }
  return items;
}

std::vector<display::Item> bendTableItems(const Json& pattern, display::Point corner, double thick, double thin) {
  constexpr double capital = 3.5;
  constexpr double rowHeight = 2.0 * capital;
  constexpr double pad = 2.0;
  const std::array<const char*, 4> headers{"BEND ID", "BEND RADIUS", "BEND ANGLE", "BEND DIRECTION"};
  std::vector<std::array<std::string, 4>> rows;
  rows.reserve(pattern.at("bends").size());
  for (const Json& bend : pattern.at("bends")) {
    const std::string direction = bend.at("direction").get<std::string>() == "up" ? "UP" : "DOWN";
    rows.push_back({std::to_string(bend.at("sequence").get<int>()), rounded(bend.at("radius").get<double>()), rounded(bend.at("angle").get<double>()) + "°", direction});
  }
  std::array<double, 4> widths{};
  for (std::size_t c = 0; c < headers.size(); ++c) {
    widths.at(c) = display::advanceOf(headers.at(c), capital);
    for (const auto& row : rows) {
      widths.at(c) = std::max(widths.at(c), display::advanceOf(row.at(c), capital));
    }
    widths.at(c) += 2.0 * pad;
  }
  const double total = widths[0] + widths[1] + widths[2] + widths[3];
  const double height = rowHeight * static_cast<double>(rows.size() + 1);
  const double x0 = corner[0];
  const double y1 = corner[1];
  const double y0 = y1 - height;
  std::vector<display::Item> items;
  items.reserve(4 * rows.size() + 8);
  items.push_back(display::rectangle(display::Layer::Dimensions, thick, x0, y0, total, height));
  for (std::size_t r = 1; r <= rows.size(); ++r) {
    const double y = y1 - rowHeight * static_cast<double>(r);
    items.push_back(display::line(display::Layer::Dimensions, r == 1 ? thick : thin, {x0, y}, {x0 + total, y}));
  }
  double x = x0;
  for (std::size_t c = 0; c + 1 < widths.size(); ++c) {
    x += widths.at(c);
    items.push_back(display::line(display::Layer::Dimensions, thin, {x, y0}, {x, y1}));
  }
  const auto cell = [&](const std::string& value, std::size_t column, std::size_t row) {
    double left = x0;
    for (std::size_t c = 0; c < column; ++c) {
      left += widths.at(c);
    }
    const double foot = y1 - rowHeight * static_cast<double>(row + 1) + (rowHeight - capital) / 2.0;
    items.push_back(display::text(display::Layer::Dimensions, value, {left + widths.at(column) / 2.0, foot}, capital, 0.0, display::Item::Anchor::Centre));
  };
  for (std::size_t c = 0; c < headers.size(); ++c) {
    cell(headers.at(c), c, 0);
  }
  for (std::size_t r = 0; r < rows.size(); ++r) {
    for (std::size_t c = 0; c < headers.size(); ++c) {
      cell(rows[r].at(c), c, r + 1);
    }
  }
  return items;
}

std::string flatPatternDxf(const Json& pattern, const std::vector<std::string>& kinds) {
  const auto low = pattern.at("minimum").get<std::array<double, 2>>();
  display::List list;
  list.items = flatPatternItems(pattern, kinds, {-low[0], -low[1]}, 1.0, list.thin, list.thin, false);
  for (const display::Item& item : list.items) {
    for (const display::Point& point : item.points) {
      list.width = std::max(list.width, point[0]);
      list.height = std::max(list.height, point[1]);
    }
    if (item.kind == display::Item::Kind::Arc) {
      list.width = std::max(list.width, item.center[0] + item.radius);
      list.height = std::max(list.height, item.center[1] + item.radius);
    }
  }
  list.width = std::max(list.width, 1.0);
  list.height = std::max(list.height, 1.0);
  return display::dxf(list);
}

}  // namespace model::drawing
