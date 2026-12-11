// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "drawing_export.hpp"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <numbers>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include "drawing_annotations.hpp"
#include "drawing_crosshatch.hpp"
#include "drawing_holes.hpp"
#include "drawing_lists.hpp"
#include "drawing_table.hpp"

namespace model::drawing {
namespace display {

namespace {

Point pointOf(const Json& value) { return {value.at(0).get<double>(), value.at(1).get<double>()}; }

}  // namespace

Item line(Layer layer, double width, Point from, Point to) {
  Item item;
  item.kind = Item::Kind::Line;
  item.layer = layer;
  item.width = width;
  item.points = {from, to};
  return item;
}

Item rectangle(Layer layer, double width, double x, double y, double w, double h) {
  Item item;
  item.kind = Item::Kind::Polyline;
  item.layer = layer;
  item.width = width;
  item.points = {{x, y}, {x + w, y}, {x + w, y + h}, {x, y + h}};
  item.closed = true;
  return item;
}

Item circle(Layer layer, double width, Point center, double radius) {
  Item item;
  item.kind = Item::Kind::Arc;
  item.layer = layer;
  item.width = width;
  item.center = center;
  item.radius = radius;
  return item;
}

Item text(Layer layer, std::string value, Point at, double height, double angle, Item::Anchor anchor) {
  Item item;
  item.kind = Item::Kind::Text;
  item.layer = layer;
  item.text = std::move(value);
  item.center = at;
  item.height = height;
  item.angle = angle;
  item.anchor = anchor;
  return item;
}

namespace {

Item curveItem(const Json& curve, Layer layer, double width, bool dashed) {
  Item item;
  item.layer = layer;
  item.width = width;
  item.style = dashed ? Item::LineStyle::Dashed : Item::LineStyle::Continuous;
  const std::string type = curve.at("type").get<std::string>();
  if (type == "line") {
    item.kind = Item::Kind::Line;
    item.points = {pointOf(curve.at("start")), pointOf(curve.at("end"))};
  } else if (type == "polyline") {
    item.kind = Item::Kind::Polyline;
    for (const Json& point : curve.at("points")) {
      item.points.push_back(pointOf(point));
    }
  } else if (type == "circle" || type == "ellipse") {
    item.kind = type == "circle" ? Item::Kind::Arc : Item::Kind::Ellipse;
    item.center = pointOf(curve.at("center"));
    item.radius = curve.value(type == "circle" ? "radius" : "majorRadius", 0.0);
    item.minor = type == "circle" ? item.radius : curve.value("minorRadius", 0.0);
    item.rotation = curve.value("rotation", 0.0);
    item.startAngle = curve.value("startAngle", 0.0);
    item.endAngle = curve.value("endAngle", 360.0);
  } else {
    throw std::invalid_argument("a drawing curve of type " + type + " cannot be exported");
  }
  return item;
}

void dimension(List& list, const Json& laid, const Json& style) {
  const double thin = list.thin;
  if (laid.contains("dimensionLine")) {
    list.items.push_back(line(Layer::Dimensions, thin, pointOf(laid["dimensionLine"].at("start")), pointOf(laid["dimensionLine"].at("end"))));
  }
  for (const char* key : {"dimensionArc", "symbolArc"}) {
    if (laid.contains(key)) {
      const Json& arc = laid[key];
      Item item = circle(Layer::Dimensions, thin, pointOf(arc.at("center")), arc.at("radius").get<double>());
      item.startAngle = arc.at("startAngle").get<double>();
      item.endAngle = arc.at("endAngle").get<double>();
      list.items.push_back(item);
    }
  }
  for (const Json& extension : laid.value("extensionLines", Json::array())) {
    list.items.push_back(line(Layer::Dimensions, thin, pointOf(extension.at("start")), pointOf(extension.at("end"))));
  }
  // As `arrowPolygon` in the interface: a closed filled triangle `arrowLength` long, `arrowAngle` wide at its tip.
  const double length = style.value("arrowLength", 3.0);
  const double half = length * std::tan(style.value("arrowAngle", 30.0) * std::numbers::pi / 360.0);
  for (const Json& arrow : laid.value("arrows", Json::array())) {
    const Point tip = pointOf(arrow.at("tip"));
    Point d = pointOf(arrow.at("direction"));
    const double norm = std::hypot(d[0], d[1]);
    d = norm > 0.0 ? Point{d[0] / norm, d[1] / norm} : Point{1.0, 0.0};
    const Point base{tip[0] - d[0] * length, tip[1] - d[1] * length};
    Item item;
    item.kind = Item::Kind::Arrow;
    item.layer = Layer::Dimensions;
    item.points = {tip, {base[0] - d[1] * half, base[1] + d[0] * half}, {base[0] + d[1] * half, base[1] - d[0] * half}};
    list.items.push_back(item);
  }
  list.items.push_back(text(Layer::Dimensions, laid.value("text", ""), pointOf(laid.at("textPosition")), laid.value("textHeight", 3.5),
                            laid.value("textAngle", 0.0), Item::Anchor::Centre));
  dimensionTextItems(list, laid);
}

}  // namespace

Point pointAt(const Item& curve, double degrees) {
  const double t = degrees * std::numbers::pi / 180.0;
  const double r = curve.rotation * std::numbers::pi / 180.0;
  const double minor = curve.kind == Item::Kind::Ellipse ? curve.minor : curve.radius;
  const double u = curve.radius * std::cos(t);
  const double v = minor * std::sin(t);
  return {curve.center[0] + u * std::cos(r) - v * std::sin(r), curve.center[1] + u * std::sin(r) + v * std::cos(r)};
}

std::string number(double value) {
  // A sheet is at most 10000 mm wide: anything beyond a billion is a fault, and would not fit the buffer.
  if (!std::isfinite(value) || std::abs(value) > 1e9) {
    throw std::invalid_argument("a drawing to export holds a coordinate that is not finite or beyond 1e9 mm");
  }
  std::array<char, 64> buffer{};
  const int size = std::snprintf(buffer.data(), buffer.size(), "%.6f", value);
  if (size <= 0 || static_cast<std::size_t>(size) >= buffer.size()) {
    throw std::invalid_argument("a coordinate of the drawing could not be written");
  }
  std::string out(buffer.data(), static_cast<std::size_t>(size));
  while (out.back() == '0') {
    out.pop_back();
  }
  if (out.back() == '.') {
    out.pop_back();
  }
  return out == "-0" ? "0" : out;
}

std::vector<Item> dimensionItems(const Json& laid, double thin) {
  List list;
  list.thin = thin;
  dimension(list, laid, laid.value("style", Json::object()));
  std::erase_if(list.items, [](const Item& item) { return item.kind == Item::Kind::Text && item.text.empty(); });
  return std::move(list.items);
}

List build(const Json& sheet) {
  List list;
  list.width = sheet.at("width").get<double>();
  list.height = sheet.at("height").get<double>();
  const auto weights = weightsOf(list.width, list.height);
  list.thick = weights[0];
  list.thin = weights[1];
  // The shading of every view first: a PDF draws in the order of the list, and no view's fills may cover another's lines.
  for (const Json& view : sheet.value("views", Json::array())) {
    for (const Json& polygon : view.value("shading", Json::array())) {
      Item fill;
      fill.kind = Item::Kind::Fill;
      fill.layer = Layer::Shading;
      fill.width = shadingSeam;
      fill.closed = true;
      fill.color = polygon.at("color").get<std::string>();
      for (const Json& at : polygon.at("points")) {
        fill.points.push_back(pointOf(at));
      }
      for (const Json& ring : polygon.value("rings", Json::array())) {
        fill.rings.push_back(fill.points.size());
        for (const Json& at : ring) {
          fill.points.push_back(pointOf(at));
        }
      }
      list.items.push_back(std::move(fill));
    }
  }
  sheetFrame(list, sheet);
  for (const Json& view : sheet.value("views", Json::array())) {
    const std::string wire = view.value("wireColor", "");
    for (const auto& [category, curves] : view.at("curves").items()) {
      const bool hidden = category.starts_with("hidden");
      for (const Json& curve : curves) {
        list.items.push_back(curveItem(curve, hidden ? Layer::Hidden : Layer::Visible, hidden ? list.thin : list.thick, hidden));
        if (!hidden) {
          list.items.back().color = wire;
        }
      }
    }
    for (const Json& item : view.value("items", Json::array())) {
      list.items.push_back(fromJson(item));
    }
    for (const Json& inherited : view.value("pmi", Json::array())) {
      for (const Json& item : inherited.at("items")) {
        list.items.push_back(fromJson(item));
      }
    }
  }
  const Json style = sheet.value("style", Json::object());
  // A retained dimension or annotation is written in the colour the sheet draws it in.
  const auto retainedFrom = [&](std::size_t first, const Json& laid) {
    if (laid.value("state", "upToDate") == "retained") {
      for (std::size_t index = first; index < list.items.size(); ++index) {
        list.items[index].color = retainedColour;
      }
    }
  };
  for (const Json& laid : sheet.value("dimensions", Json::array())) {
    const std::size_t first = list.items.size();
    dimension(list, laid, style);
    retainedFrom(first, laid);
  }
  for (const Json& laid : sheet.value("annotations", Json::array())) {
    const std::size_t first = list.items.size();
    // Hole callouts and the tables are laid out from the model, which their items alone carry here.
    if (holeKind(laid.value("kind", "")) || listKind(laid.value("kind", "")) || hatchKind(laid.value("kind", "")) ||
        tabularKind(laid.value("kind", ""))) {
      for (const Json& item : laid.value("items", Json::array())) {
        list.items.push_back(fromJson(item));
      }
    } else {
      for (Item& item : annotationItems(laid, list.thin)) {
        list.items.push_back(std::move(item));
      }
    }
    retainedFrom(first, laid);
  }
  for (const Json& laid : sheet.value("sketches", Json::array())) {
    for (const Json& item : laid.value("items", Json::array())) {
      list.items.push_back(fromJson(item));
    }
    for (const Json& shown : laid.value("dimensions", Json::array())) {
      dimension(list, shown, style);
    }
    for (const Json& symbol : laid.value("symbols", Json::array())) {
      for (const Json& item : symbol.at("items")) {
        list.items.push_back(fromJson(item));
      }
    }
  }
  std::erase_if(list.items, [](const Item& item) { return item.kind == Item::Kind::Text && item.text.empty(); });
  return list;
}

namespace {

std::string escapeXml(const std::string& value) {
  std::string out;
  for (const char c : value) {
    switch (c) {
      case '&': out += "&amp;"; break;
      case '<': out += "&lt;"; break;
      case '>': out += "&gt;"; break;
      case '"': out += "&quot;"; break;
      default:
        // Not allowed in XML 1.0: a display list should hold none, and an SVG must stay well formed.
        if (static_cast<unsigned char>(c) >= 0x20) {
          out += c;
        }
    }
  }
  return out;
}

}  // namespace

std::string svg(const List& list) {
  const auto x = [](double value) { return number(value); };
  const auto y = [&](double value) { return number(list.height - value); };
  const auto at = [&](Point p) { return x(p[0]) + " " + y(p[1]); };
  std::string out = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n";
  out += R"(<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width=")" + number(list.width) + R"(mm" height=")" + number(list.height) +
         R"(mm" viewBox="0 0 )" + number(list.width) + " " + number(list.height) + "\">\n";
  const auto dash = dashOf(list.thin);
  const auto chain = chainOf(list.thin);
  for (std::size_t layer = 0; layer < layerNames.size(); ++layer) {
    // See `shadingSeam`.
    const std::string crisp = static_cast<Layer>(layer) == Layer::Shading ? R"( shape-rendering="crispEdges" stroke-width=")" + number(shadingSeam) + "\"" : "";
    out += R"(<g id=")" + std::string(layerNames[layer]) + R"(" fill="none" stroke="#000" stroke-linecap="round" stroke-linejoin="round")" + crisp + ">\n";
    for (const Item& item : list.items) {
      if (static_cast<std::size_t>(item.layer) != layer) {
        continue;
      }
      std::string stroke = " stroke-width=\"" + number(item.width) + "\"";
      if (!item.color.empty()) {
        stroke += " stroke=\"" + item.color + "\"";
      }
      if (item.style == Item::LineStyle::Dashed) {
        stroke += " stroke-dasharray=\"" + number(dash[0]) + " " + number(dash[1]) + R"(" stroke-linecap="butt")";
      } else if (item.style == Item::LineStyle::Chain) {
        stroke += " stroke-dasharray=\"" + number(chain[0]) + " " + number(chain[1]) + " " + number(chain[2]) + " " + number(chain[3]) + R"(" stroke-linecap="butt")";
      }
      switch (item.kind) {
        case Item::Kind::Line:
          out += "<line x1=\"" + x(item.points[0][0]) + "\" y1=\"" + y(item.points[0][1]) + "\" x2=\"" + x(item.points[1][0]) + "\" y2=\"" +
                 y(item.points[1][1]) + "\"" + stroke + "/>\n";
          break;
        case Item::Kind::Polyline: {
          std::string d;
          for (std::size_t i = 0; i < item.points.size(); ++i) {
            d += (i == 0 ? "M" : " L") + at(item.points[i]);
          }
          out += "<path d=\"" + d;
          out += item.closed ? " Z\"" : "\"";
          out += stroke + "/>\n";
          break;
        }
        case Item::Kind::Arc:
        case Item::Kind::Ellipse: {
          const bool ellipse = item.kind == Item::Kind::Ellipse;
          const double minor = ellipse ? item.minor : item.radius;
          // Counterclockwise on the sheet is sweep 0 once y is turned down.
          const std::string rotation = number(ellipse ? -item.rotation : 0.0);
          if (item.whole() && !ellipse) {
            out += "<circle cx=\"" + x(item.center[0]) + "\" cy=\"" + y(item.center[1]) + "\" r=\"" + number(item.radius) + "\"" + stroke + "/>\n";
          } else if (item.whole()) {
            out += "<ellipse cx=\"" + x(item.center[0]) + "\" cy=\"" + y(item.center[1]) + "\" rx=\"" + number(item.radius) + "\" ry=\"" + number(minor) +
                   "\" transform=\"rotate(" + rotation + " " + at(item.center);
            out += ")\"" + stroke + "/>\n";
          } else {
            const bool large = item.endAngle - item.startAngle > 180.0;
            out += "<path d=\"M" + at(pointAt(item, item.startAngle)) + " A" + number(item.radius) + " " + number(minor) + " " + rotation;
            out += large ? " 1 0 " : " 0 0 ";
            out += at(pointAt(item, item.endAngle)) + "\"" + stroke + "/>\n";
          }
          break;
        }
        case Item::Kind::Arrow:
        case Item::Kind::Fill: {
          std::string points;
          for (const Point& p : item.points) {
            points += (points.empty() ? "" : " ") + x(p[0]) + "," + y(p[1]);
          }
          const std::string ink = item.color.empty() ? std::string("#000") : item.color;
          if (item.layer == Layer::Shading && item.rings.empty()) {
            out.append("<polygon points=\"").append(points).append("\" fill=\"").append(ink).append("\" stroke=\"").append(ink).append("\"/>\n");
            break;
          }
          if (item.rings.empty()) {
            out.append("<polygon points=\"").append(points).append("\" fill=\"").append(ink).append("\" stroke=\"none\"/>\n");
            break;
          }
          std::string path;
          for (std::size_t i = 0; i < item.points.size(); ++i) {
            const bool starts = i == 0 || std::find(item.rings.begin(), item.rings.end(), i) != item.rings.end();
            path += (i == 0 ? "M" : starts ? " Z M" : " L") + x(item.points[i][0]) + " " + y(item.points[i][1]);
          }
          out.append("<path d=\"").append(path).append(" Z\" fill=\"").append(ink).append(R"(" fill-rule="evenodd" stroke=")");
          out.append(item.layer == Layer::Shading ? ink : std::string("none")).append("\"/>\n");
          break;
        }
        case Item::Kind::Text: {
          out += "<text x=\"" + x(item.center[0]) + "\" y=\"" + y(item.center[1]) + "\" font-size=\"" + number(item.height * emPerCap()) +
                 R"(" font-family="osifont, 'DejaVu Sans', sans-serif" fill=")" + (item.color.empty() ? std::string("#000") : item.color) + R"(" stroke="none")";
          if (item.anchor != Item::Anchor::Left) {
            out += item.anchor == Item::Anchor::Centre ? " text-anchor=\"middle\"" : " text-anchor=\"end\"";
          }
          if (item.angle != 0.0) {
            out += " transform=\"rotate(" + number(-item.angle) + " " + at(item.center) + ")\"";
          }
          out += ">" + escapeXml(item.text) + "</text>\n";
          break;
        }
      }
    }
    out += "</g>\n";
  }
  out += "</svg>\n";
  return out;
}

}  // namespace display

std::string exportSheet(const Json& sheet, ExportFormat format) {
  const display::List list = display::build(sheet);
  switch (format) {
    case ExportFormat::Svg: return display::svg(list);
    case ExportFormat::Pdf: return display::pdf(list);
    case ExportFormat::Dxf: return display::dxf(list);
  }
  throw std::invalid_argument("unknown drawing export format");
}

std::string exportPdf(const std::vector<Json>& sheets) {
  std::vector<display::List> lists;
  lists.reserve(sheets.size());
  for (const Json& sheet : sheets) {
    lists.push_back(display::build(sheet));
  }
  return display::pdf(lists);
}

}  // namespace model::drawing
