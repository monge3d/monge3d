// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The Hole Table: the holes a view shows along its direction of sight, each
// with its label, its place from an origin picked in the view and the text of
// its callout, drawn by the engine as a grid on the sheet with the labels
// beside the holes of the view.

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <map>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include "drawing_holes.hpp"

namespace model::drawing {

namespace {

using Point = std::array<double, 2>;
using holes::idOf;
using holes::pointOf;

constexpr double capital = 3.5;
constexpr double rowHeight = 2.0 * capital;
constexpr double cellPad = 2.0;
constexpr double labelGap = 1.0;
// The leader of a hole label, from the circle of the hole to its stub, and the axes of the origin, in sheet millimetres.
constexpr double leaderLength = 5.0;
constexpr double stubLength = 2.5;
constexpr double originRadius = 1.0;
constexpr double originAxis = 10.0;

// Characters to Skip of a hole table: I, O, Q, S, X and Z.
std::string groupLetters(std::size_t index) {
  static const std::string letters = "ABCDEFGHJKLMNPRTUVWY";
  std::string out;
  std::size_t n = index;
  do {
    out.insert(out.begin(), letters[n % letters.size()]);
    n = n / letters.size();
  } while (n-- > 0);
  return out;
}

Point toSheet(const Frame& frame, const Point& p) { return frame.toSheet(p); }

std::string coordinate(double millimetres, double lengthUnit) {
  if (lengthUnit == 1.0) {
    return decimal(millimetres, 2);
  }
  std::array<char, 64> buffer{};
  std::snprintf(buffer.data(), buffer.size(), "%.3f", millimetres / lengthUnit);
  return buffer.data();
}

std::vector<CalloutLine> descriptionOf(const Json& hole, const std::string& language, double lengthUnit) {
  std::vector<CalloutLine> lines = calloutOf(hole, language, false, lengthUnit);
  CalloutLine joined;
  for (std::size_t i = 0; i < lines.size(); ++i) {
    if (i > 0) {
      joined.push_back({false, " / "});
    }
    joined.insert(joined.end(), lines[i].begin(), lines[i].end());
  }
  return {joined};
}

// The point of the view a hole table measures from: a vertex, an end, or the centre of a circle.
Point originOf(const Primitive& p) {
  if (p.kind == Primitive::Kind::Line) {
    throw std::invalid_argument("the origin of a hole table is a vertex, the end of an edge or the centre of an arc");
  }
  return p.kind == Primitive::Kind::Circle ? p.center : p.start;
}

// The holes of a table as a drawing keeps them, checked: what its rows are written from.
Json keptHoles(const Json& holes) {
  if (!holes.is_array() || holes.size() > 10000) {
    throw std::invalid_argument("the holes a table keeps are a list");
  }
  Json out = Json::array();
  for (const Json& hole : holes) {
    Json kept = holeFrom(hole);
    kept["center"] = pointOf(hole.at("center"), "the centre of a hole");
    const Json& outer = hole.at("outer");
    if (!outer.is_number() || !(outer.get<double>() >= 0.0) || outer.get<double>() > 1e6) {
      throw std::invalid_argument("the outer radius of a hole is a number from 0 to 1e6");
    }
    kept["outer"] = outer;
    out.push_back(std::move(kept));
  }
  return out;
}

std::string memoryKey(const Json& annotation) { return Json{"holeTable", annotation.at("view"), annotation.at("references")}.dump(); }

const Json* recalled(const HoleFinder* finder, const Json& annotation) {
  if (finder == nullptr || finder->memory == nullptr || !annotation.contains("references")) {
    return nullptr;
  }
  const auto found = finder->memory->find(memoryKey(annotation));
  return found == finder->memory->end() ? nullptr : &found->second;
}

const char* headerOf(int column, const std::string& language) {
  static const std::array<const char*, 4> english{"HOLE", "X", "Y", "DESCRIPTION"};
  static const std::array<const char*, 4> french{"TROU", "X", "Y", "DESCRIPTION"};
  return language == "fr" ? french.at(column) : english.at(column);
}

}  // namespace

Json holeRows(const Json& holes, const std::array<double, 2>& origin, const std::string& language, double lengthUnit) {
  struct Row {
    Json hole;
    std::string description;
    double x = 0.0;
    double y = 0.0;
  };
  std::map<std::string, std::vector<Row>> groups;
  std::map<std::string, double> sizes;
  for (const Json& hole : holes) {
    Row row{hole, plainOf(descriptionOf(hole, language, lengthUnit)[0]), 0.0, 0.0};
    const Point c = hole.at("center").get<Point>();
    row.x = std::round((c[0] - origin[0]) * 1e6) / 1e6;
    row.y = std::round((c[1] - origin[1]) * 1e6) / 1e6;
    sizes[row.description] = hole.at("diameter").get<double>();
    groups[row.description].push_back(std::move(row));
  }
  std::vector<std::string> order;
  order.reserve(groups.size());
  for (const auto& [description, rows] : groups) {
    order.push_back(description);
  }
  // The smallest holes first.
  std::stable_sort(order.begin(), order.end(), [&](const std::string& a, const std::string& b) { return sizes[a] < sizes[b]; });
  Json out = Json::array();
  for (std::size_t g = 0; g < order.size(); ++g) {
    std::vector<Row>& rows = groups[order[g]];
    // Reading order: from the top row down, each row from the left.
    std::stable_sort(rows.begin(), rows.end(), [](const Row& a, const Row& b) { return std::abs(a.y - b.y) > 1e-6 ? a.y > b.y : a.x < b.x; });
    for (std::size_t k = 0; k < rows.size(); ++k) {
      out.push_back({{"label", groupLetters(g) + std::to_string(k + 1)},
                     {"x", rows[k].x},
                     {"y", rows[k].y},
                     {"description", rows[k].description},
                     {"hole", rows[k].hole}});
    }
  }
  return out;
}

Json madeHoleTable(const Json& drawing, const Json& params, const Resolver& resolve, const HoleFinder* finder, const Json* before) {
  if (finder == nullptr) {
    throw std::invalid_argument("hole tables are made by the session");
  }
  for (const auto& [key, value] : params.items()) {
    const bool known = key == "doc" || key == "origin" || key == "references" || (before == nullptr && (key == "kind" || key == "view")) ||
                       (before != nullptr && key == "id");
    if (!known) {
      throw std::invalid_argument(std::string("a holeTable ").append(before != nullptr && (key == "view" || key == "kind") ? "keeps its " : "has no ").append(key));
    }
  }
  Json a = before != nullptr ? *before : Json{{"kind", "holeTable"}};
  if (before == nullptr) {
    if (!params.contains("view")) {
      throw std::invalid_argument("a hole table lists the holes of a view");
    }
    a["view"] = idOf(params["view"], "the view of an annotation");
  }
  const std::uint32_t view = a["view"].get<std::uint32_t>();
  const Frame frame = frameOf(drawing, view);
  if (params.contains("references")) {
    const Json& given = params["references"];
    if (!given.is_array() || given.size() != 1) {
      throw std::invalid_argument("a hole table references one point of its view, its origin");
    }
    Json reference = referencesFrom(given, false)[0];
    if (reference.contains("near")) {
      const Point near = pointOf(reference["near"], "the point a reference is near");
      reference["near"] = frame.fromSheet(near);
    }
    const Primitive p = resolve(view, reference);
    originOf(p);
    a["references"] = Json::array({reference});
    a["measured"] = Json::array({holes::primitiveJson(p)});
  } else if (before == nullptr) {
    throw std::invalid_argument("a hole table needs its origin: a vertex or the centre of an arc of its view");
  }
  if (before == nullptr) {
    const Json listed = finder->along(view);
    if (listed.empty()) {
      throw std::invalid_argument("the view shows no hole along its direction of sight");
    }
    a["holes"] = keptHoles(listed);
  } else {
    // A retained table is still moved, keeping the holes it last kept.
    try {
      a["holes"] = keptHoles(finder->along(view));
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      // Under the key it was last laid out with, before its origin changed.
      const Json* last = recalled(finder, *before);
      a["holes"] = last != nullptr ? last->at("holes") : before->value("holes", Json::array());
    }
  }
  // Without an origin of its own, it is stacked above the title block with the other tables (`stackedCorner`).
  if (params.contains("origin") && params["origin"].is_null()) {
    a.erase("origin");
  } else if (params.contains("origin")) {
    a["origin"] = pointOf(params["origin"], "the origin of a hole table, its lower right corner on the sheet,");
  }
  return a;
}

Json laidHoleTable(const Json& drawing, const Json& annotation, const Resolver& resolve, const HoleFinder* finder) {
  const std::uint32_t view = annotation.at("view").get<std::uint32_t>();
  const Frame frame = frameOf(drawing, view);
  const Json sheet = holes::sheetOf(drawing, frame.sheet);
  const auto weights = display::weightsOf(sheet.at("width").get<double>(), sheet.at("height").get<double>());
  const std::string language = languageOf(drawing);
  bool retained = false;
  Point from{};
  Json measured;
  // What it showed when last laid out, else what it kept when last made or changed.
  const Json* last = recalled(finder, annotation);
  try {
    Json reference = annotation.at("references").at(0);
    const Primitive p = resolve(view, reference);
    from = originOf(p);
    measured = holes::primitiveJson(p);
  } catch (const kernel::GeometryFault&) {
    throw;
  } catch (const std::exception&) {
    retained = true;
    from = originOf(holes::primitiveOf(last != nullptr ? last->at("measured") : annotation.at("measured").at(0)));
  }
  // A view whose component went lists nothing, its origin lost: the table stays, retained, with the holes it last showed.
  Json found;
  try {
    if (finder == nullptr || retained) {
      throw std::invalid_argument("no hole finder");
    }
    found = finder->along(view);
    if (finder->memory != nullptr && finder->remember) {
      (*finder->memory)[memoryKey(annotation)] = {{"holes", keptHoles(found)}, {"measured", measured}};
    }
  } catch (const kernel::GeometryFault&) {
    throw;
  } catch (const std::exception&) {
    retained = true;
    found = last != nullptr ? last->at("holes") : annotation.value("holes", Json::array());
  }
  const Json rows = holeRows(found, from, language, frame.lengthUnit);

  // Column widths from the widest text, a header row on top, the lower right corner on the origin.
  std::array<double, 4> widths{};
  std::vector<CalloutLine> descriptions;
  for (int c = 0; c < 4; ++c) {
    widths.at(c) = display::advanceOf(headerOf(c, language), capital);
  }
  for (const Json& row : rows) {
    widths[0] = std::max(widths[0], display::advanceOf(row["label"].get<std::string>(), capital));
    widths[1] = std::max(widths[1], display::advanceOf(coordinate(row["x"].get<double>(), frame.lengthUnit), capital));
    widths[2] = std::max(widths[2], display::advanceOf(coordinate(row["y"].get<double>(), frame.lengthUnit), capital));
    descriptions.push_back(descriptionOf(row["hole"], language, frame.lengthUnit)[0]);
    widths[3] = std::max(widths[3], widthOf(descriptions.back(), capital));
  }
  double total = 0.0;
  for (double& w : widths) {
    w = std::max(w + 2.0 * cellPad, 12.0);
    total += w;
  }
  const Point corner = pointOf(annotation.at("origin"), "the origin of a hole table");
  const double x0 = corner[0] - total;
  const double y0 = corner[1];
  const double height = rowHeight * static_cast<double>(rows.size() + 1);
  const double y1 = y0 + height;
  std::vector<display::Item> items;
  const auto thin = [&](Point a, Point b) { items.push_back(display::line(display::Layer::Dimensions, weights[1], a, b)); };
  for (std::size_t r = 1; r <= rows.size(); ++r) {
    const double y = y1 - rowHeight * static_cast<double>(r);
    thin({x0, y}, {corner[0], y});
  }
  double x = x0;
  for (int c = 0; c < 3; ++c) {
    x += widths.at(c);
    thin({x, y0}, {x, y1});
  }
  items.push_back(display::rectangle(display::Layer::Dimensions, weights[0], x0, y0, total, height));
  const auto cellText = [&](const std::string& value, int column, std::size_t row) {
    double left = x0;
    for (int c = 0; c < column; ++c) {
      left += widths.at(c);
    }
    const double foot = y1 - rowHeight * static_cast<double>(row + 1) + (rowHeight - capital) / 2.0;
    items.push_back(display::text(display::Layer::Dimensions, value, {left + widths.at(column) / 2.0, foot}, capital, 0.0, display::Item::Anchor::Centre));
  };
  for (int c = 0; c < 4; ++c) {
    cellText(headerOf(c, language), c, 0);
  }
  Json listed = Json::array();
  for (std::size_t r = 0; r < rows.size(); ++r) {
    const Json& row = rows[r];
    cellText(row["label"].get<std::string>(), 0, r + 1);
    cellText(coordinate(row["x"].get<double>(), frame.lengthUnit), 1, r + 1);
    cellText(coordinate(row["y"].get<double>(), frame.lengthUnit), 2, r + 1);
    const double foot = y1 - rowHeight * static_cast<double>(r + 2) + (rowHeight - capital) / 2.0;
    drawLine(items, descriptions[r], {x0 + widths[0] + widths[1] + widths[2] + cellPad, foot}, capital, weights[1]);
    listed.push_back({{"label", row["label"]}, {"x", row["x"]}, {"y", row["y"]}, {"description", row["description"]}});
  }
  const Json box = holes::boxOf(items);
  // What stands in the view, after the grid: it stays on the view when the table is dragged.
  const std::size_t gridItems = items.size();
  // A box round each thing it puts in the view, the origin and each label with its leader: what placements keep clear of.
  Json viewBoxes = Json::array();
  const auto boxFrom = [&](std::size_t from) {
    viewBoxes.push_back(holes::boxOf(std::vector<display::Item>(items.begin() + static_cast<std::ptrdiff_t>(from), items.end())));
  };
  // The origin: its X and Y axes, arrowed and named, from a small circle on the point.
  const Point o = toSheet(frame, from);
  const auto axisOf = [&](const Point& step) {
    const Point p = toSheet(frame, {from[0] + step[0], from[1] + step[1]});
    const double l = std::hypot(p[0] - o[0], p[1] - o[1]);
    return l < 1e-12 ? step : Point{(p[0] - o[0]) / l, (p[1] - o[1]) / l};
  };
  items.push_back(display::circle(display::Layer::Dimensions, weights[1], o, originRadius));
  for (const auto& [step, name] : {std::pair{Point{1.0, 0.0}, "X"}, std::pair{Point{0.0, 1.0}, "Y"}}) {
    const Point d = axisOf(step);
    const Point tip{o[0] + d[0] * originAxis, o[1] + d[1] * originAxis};
    items.push_back(display::line(display::Layer::Dimensions, weights[1], {o[0] + d[0] * originRadius, o[1] + d[1] * originRadius}, tip));
    items.push_back(holes::arrowItem(tip, d));
    const Point at{tip[0] + d[0] * (capital * 0.6), tip[1] + d[1] * (capital * 0.6) - capital / 2.0};
    items.push_back(display::text(display::Layer::Dimensions, name, at, capital, 0.0, display::Item::Anchor::Centre));
  }
  boxFrom(gridItems);
  // The label of each hole up and to the right of it, on a leader whose arrow ends on its widest circle (its
  // entry or its exit) and whose stub carries the label.
  Json labels = Json::array();
  for (const Json& row : rows) {
    const Point c = toSheet(frame, row["hole"].at("center").get<Point>());
    const Json& hole = row["hole"];
    const double r = std::max(hole.value("outer", 0.0), hole.contains("exitChamfer") ? hole["exitChamfer"].value("diameter", 0.0) / 2.0 : 0.0) * frame.scale;
    constexpr double diagonal = 0.7071067811865476;
    const std::size_t first = items.size();
    const Point tip{c[0] + r * diagonal, c[1] + r * diagonal};
    const Point elbow{c[0] + (r + leaderLength) * diagonal, c[1] + (r + leaderLength) * diagonal};
    const Point end{elbow[0] + stubLength, elbow[1]};
    items.push_back(display::line(display::Layer::Dimensions, weights[1], tip, elbow));
    items.push_back(display::line(display::Layer::Dimensions, weights[1], elbow, end));
    items.push_back(holes::arrowItem(tip, {tip[0] - elbow[0], tip[1] - elbow[1]}));
    const Point foot{end[0] + labelGap, elbow[1] - capital / 2.0};
    items.push_back(display::text(display::Layer::Dimensions, row["label"].get<std::string>(), foot, capital, 0.0, display::Item::Anchor::Left));
    labels.push_back({{"label", row["label"]}, {"at", foot}, {"center", c}, {"tip", tip}});
    boxFrom(first);
  }
  Json laid = {{"kind", "holeTable"},
               {"view", view},
               {"sheet", frame.sheet},
               {"state", retained ? "retained" : "upToDate"},
               {"origin", corner},
               {"holeOrigin", o},
               {"viewItems", items.size() - gridItems},
               {"viewBoxes", viewBoxes},
               {"columns", Json::array({headerOf(0, language), headerOf(1, language), headerOf(2, language), headerOf(3, language)})},
               {"rows", listed},
               {"labels", labels}};
  if (annotation.contains("id")) {
    laid["id"] = annotation["id"];
  }
  display::List list;
  list.items = items;
  laid["items"] = display::toJson(list)["items"];
  laid["box"] = box;
  return laid;
}

void checkHoleTable(const Json& drawing, const Json& annotation) {
  for (const auto& [key, value] : annotation.items()) {
    if (key != "id" && key != "kind" && key != "view" && key != "origin" && key != "references" && key != "measured" && key != "holes") {
      throw std::invalid_argument("a hole table has no " + key);
    }
  }
  frameOf(drawing, idOf(annotation.at("view"), "the view of an annotation"));
  if (annotation.contains("origin")) {
    pointOf(annotation["origin"], "an origin");
  }
  const Json& references = annotation.at("references");
  if (!references.is_array() || references.size() != 1 || !annotation.at("measured").is_array() || annotation["measured"].size() != 1) {
    throw std::invalid_argument("a hole table keeps one origin and what it measured");
  }
  referencesFrom(references, true);
  originOf(holes::primitiveOf(annotation["measured"][0]));
  if (annotation.contains("holes") && keptHoles(annotation["holes"]) != annotation["holes"]) {
    throw std::invalid_argument("the holes a table keeps are not in their form");
  }
}

}  // namespace model::drawing
