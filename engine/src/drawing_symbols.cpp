// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The display items of each annotation. Symbols are drawn as lines, arcs and
// fills rather than glyphs, which osifont may lack; only letters, digits, Ø
// and the signs of WinAnsi are written as text.

#include <algorithm>
#include <array>
#include <cmath>
#include <numbers>
#include <string>
#include <string_view>
#include <vector>

#include "drawing_annotations.hpp"
#include "drawing_lists.hpp"

namespace model::drawing::display {

namespace {

using LineStyle = Item::LineStyle;

// ISO 3098 and ISO 1101 for capitals 3.5 high: a frame of feature control is twice as high.
constexpr double capital = 3.5;
constexpr double cell = 2.0 * capital;
constexpr double cellPad = 1.2;
// As the dimensions (entry 57): arrows 3 mm, 30 degrees at the tip.
constexpr double arrowLength = 3.0;
constexpr double arrowAngle = 30.0;
constexpr double dotRadius = 0.6;
constexpr double leaderGap = 1.0;
constexpr double aroundRadius = 1.5;
constexpr double tan30 = std::numbers::inv_sqrt3;

Point plus(const Point& a, const Point& b) { return {a[0] + b[0], a[1] + b[1]}; }
Point minus(const Point& a, const Point& b) { return {a[0] - b[0], a[1] - b[1]}; }
Point times(const Point& a, double s) { return {a[0] * s, a[1] * s}; }
double norm(const Point& a) { return std::hypot(a[0], a[1]); }
Point unit(const Point& a) {
  const double l = norm(a);
  return l < 1e-12 ? Point{1.0, 0.0} : times(a, 1.0 / l);
}

struct Box {
  double x0 = 0.0;
  double y0 = 0.0;
  double x1 = 0.0;
  double y1 = 0.0;
};

class Pen {
 public:
  Pen(std::vector<Item>& items, double thin) : items_(items), thin_(thin) {}

  void line(Point a, Point b, LineStyle style = LineStyle::Continuous) {
    Item item = display::line(Layer::Dimensions, thin_, a, b);
    item.style = style;
    items_.push_back(item);
  }
  void polyline(std::vector<Point> points, bool closed) {
    Item item;
    item.kind = Item::Kind::Polyline;
    item.layer = Layer::Dimensions;
    item.width = thin_;
    item.points = std::move(points);
    item.closed = closed;
    items_.push_back(std::move(item));
  }
  void fill(std::vector<Point> points) {
    Item item;
    item.kind = Item::Kind::Fill;
    item.layer = Layer::Dimensions;
    item.points = std::move(points);
    items_.push_back(std::move(item));
  }
  void circle(Point c, double r, LineStyle style = LineStyle::Continuous) {
    Item item = display::circle(Layer::Dimensions, thin_, c, r);
    item.style = style;
    items_.push_back(item);
  }
  void arc(Point c, double r, double from, double to, LineStyle style = LineStyle::Continuous) {
    Item item = display::circle(Layer::Dimensions, thin_, c, r);
    item.startAngle = from;
    item.endAngle = to;
    item.style = style;
    items_.push_back(item);
  }
  void disc(Point c, double r) {
    std::vector<Point> points;
    for (int k = 0; k < 16; ++k) {
      const double a = k * std::numbers::pi / 8.0;
      points.push_back({c[0] + r * std::cos(a), c[1] + r * std::sin(a)});
    }
    fill(std::move(points));
  }
  void write(const std::string& value, Point foot, double height, Item::Anchor anchor = Item::Anchor::Left) {
    if (!value.empty()) {
      items_.push_back(display::text(Layer::Dimensions, value, foot, height, 0.0, anchor));
    }
  }
  // A filled arrow with its tip at `tip`, pointing along `towards`.
  void arrow(Point tip, Point towards) {
    const Point d = unit(towards);
    const double half = arrowLength * std::tan(arrowAngle * std::numbers::pi / 360.0);
    const Point base = minus(tip, times(d, arrowLength));
    Item item;
    item.kind = Item::Kind::Arrow;
    item.layer = Layer::Dimensions;
    item.points = {tip, {base[0] - d[1] * half, base[1] + d[0] * half}, {base[0] + d[1] * half, base[1] - d[0] * half}};
    items_.push_back(item);
  }
  double thin() const { return thin_; }

 private:
  std::vector<Item>& items_;
  double thin_;
};

// The end of a leader at its terminal: an arrow, a dot or nothing.
void terminal(Pen& pen, const std::string& style, Point tip, Point from) {
  if (style == "dot") {
    pen.disc(tip, dotRadius);
  } else if (style != "none") {
    pen.arrow(tip, minus(tip, from));
  }
}

// Leaders from the left or right side of `box`, at height `y`, each to its terminal, with a stub when asked.
void leadersFrom(Pen& pen, const Json& laid, const Box& box, double y, double gap) {
  const std::string style = laid.value("arrow", "arrow");
  const bool stub = laid.value("stub", true);
  const double stubLength = laid.value("stubLength", 5.0);
  const std::string around = laid.value("around", "");
  for (const Json& leader : laid.value("leaders", Json::array())) {
    const Point end = leader.at("end").get<Point>();
    const bool left = end[0] < (box.x0 + box.x1) / 2.0;
    const Point attach{left ? box.x0 - gap : box.x1 + gap, y};
    Point from = attach;
    if (stub) {
      from = {attach[0] + (left ? -stubLength : stubLength), y};
      pen.line(attach, from);
    }
    pen.line(from, end);
    terminal(pen, style, end, from);
    // ISO 1101 all around, ASME Y14.5 all over: one or two circles where the leader bends.
    if (!around.empty()) {
      pen.circle(from, aroundRadius);
      if (around == "allOver") {
        pen.circle(from, aroundRadius + 0.6);
      }
    }
  }
}

std::vector<std::string> linesOf(const std::string& text) {
  std::vector<std::string> lines;
  std::string current;
  for (const char c : text) {
    if (c == '\n') {
      lines.push_back(current);
      current.clear();
    } else {
      current += c;
    }
  }
  lines.push_back(current);
  return lines;
}

// U+2322, the arc length mark ISO 129-1 writes before a value: osifont has no glyph for it, so it is drawn
// as the arc of an Arc Length dimension (entry 75) is, alike on screen and in every export.
constexpr std::string_view arcMark = "\xE2\x8C\xA2";
constexpr double arcMarkWidth = 1.0;
constexpr double arcMarkChord = 0.8;
constexpr double arcMarkRise = 0.3;

// The pieces of a line of a note between its arc length marks.
std::vector<std::string> piecesOf(const std::string& line) {
  std::vector<std::string> pieces;
  std::size_t from = 0;
  for (std::size_t at = line.find(arcMark); at != std::string::npos; at = line.find(arcMark, from)) {
    pieces.push_back(line.substr(from, at - from));
    from = at + arcMark.size();
  }
  pieces.push_back(line.substr(from));
  return pieces;
}

double noteLineWidth(const std::string& line, double height) {
  const std::vector<std::string> pieces = piecesOf(line);
  double width = static_cast<double>(pieces.size() - 1) * arcMarkWidth * height;
  for (const std::string& piece : pieces) {
    width += advanceOf(piece, height);
  }
  return width;
}

void writeNoteLine(Pen& pen, const std::string& line, Point foot, double height) {
  double x = foot[0];
  const std::vector<std::string> pieces = piecesOf(line);
  for (std::size_t k = 0; k < pieces.size(); ++k) {
    const std::string& piece = pieces[k];
    // SVG collapses the spaces at the ends of a text: they are kept as a shift of the text instead.
    const std::size_t first = piece.find_first_not_of(' ');
    if (first != std::string::npos) {
      pen.write(piece.substr(first, piece.find_last_not_of(' ') - first + 1), {x + advanceOf(piece.substr(0, first), height), foot[1]}, height);
    }
    x += advanceOf(piece, height);
    if (k + 1 < pieces.size()) {
      const double half = arcMarkChord * height / 2.0;
      const double rise = arcMarkRise * height;
      const double radius = (half * half + rise * rise) / (2.0 * rise);
      const double sweep = std::asin(half / radius) * 180.0 / std::numbers::pi;
      const double top = foot[1] + 0.9 * height;
      pen.arc({x + arcMarkWidth * height / 2.0, top - radius}, radius, 90.0 - sweep, 90.0 + sweep);
      x += arcMarkWidth * height;
    }
  }
}

// The text a note shows, its references read, written line by line from the top left corner of its box,
// each line placed in the box by the alignment of the note and underlined when it asks.
void note(Pen& pen, const Json& laid) {
  const Point origin = laid.at("origin").get<Point>();
  const double height = laid.value("height", capital);
  const double pitch = 1.6 * height;
  const std::vector<std::string> lines = linesOf(laid.value("resolved", laid.value("text", "")));
  const std::string align = laid.value("align", "left");
  const double share = align == "center" ? 0.5 : align == "right" ? 1.0 : 0.0;
  const bool underline = laid.value("underline", false);
  std::vector<double> widths;
  double width = 0.0;
  for (const std::string& line : lines) {
    widths.push_back(noteLineWidth(line, height));
    width = std::max(width, widths.back());
  }
  for (std::size_t i = 0; i < lines.size(); ++i) {
    const Point foot{origin[0] + (width - widths[i]) * share, origin[1] - height - static_cast<double>(i) * pitch};
    writeNoteLine(pen, lines[i], foot, height);
    if (underline && widths[i] > 0.0) {
      pen.line({foot[0], foot[1] - 0.25 * height}, {foot[0] + widths[i], foot[1] - 0.25 * height});
    }
  }
  const double bottom = origin[1] - height - static_cast<double>(lines.size() - 1) * pitch - (underline ? 0.25 * height : 0.0);
  const Box box{origin[0], bottom, origin[0] + width, origin[1]};
  leadersFrom(pen, laid, box, origin[1] - height / 2.0, leaderGap);
}

// ISO 1101 characteristics, drawn in a square cell centred on `c`, `u` the capital height.
void characteristic(Pen& pen, const std::string& name, Point c, double u) {
  const auto at = [&](double x, double y) { return Point{c[0] + x * u, c[1] + y * u}; };
  if (name == "straightness") {
    pen.line(at(-0.6, 0), at(0.6, 0));
  } else if (name == "flatness") {
    pen.polyline({at(-0.65, -0.3), at(0.35, -0.3), at(0.65, 0.3), at(-0.35, 0.3)}, true);
  } else if (name == "circularity") {
    pen.circle(c, 0.5 * u);
  } else if (name == "cylindricity") {
    pen.circle(c, 0.4 * u);
    // Two lines at 60 degrees tangent to the circle.
    const Point d{0.5, 0.86602540378};
    const Point n{-d[1], d[0]};
    for (const double side : {-1.0, 1.0}) {
      const Point m = plus(c, times(n, side * 0.4 * u));
      pen.line(minus(m, times(d, 0.62 * u)), plus(m, times(d, 0.62 * u)));
    }
  } else if (name == "lineProfile" || name == "surfaceProfile") {
    pen.arc(at(0, -0.3), 0.6 * u, 0.0, 180.0);
    if (name == "surfaceProfile") {
      pen.line(at(-0.6, -0.3), at(0.6, -0.3));
    }
  } else if (name == "parallelism") {
    for (const double x : {-0.22, 0.22}) {
      pen.line(at(x - 0.3, -0.5), at(x + 0.3, 0.5));
    }
  } else if (name == "perpendicularity") {
    pen.line(at(0, -0.5), at(0, 0.55));
    pen.line(at(-0.6, -0.5), at(0.6, -0.5));
  } else if (name == "angularity") {
    pen.line(at(-0.6, -0.5), at(0.6, -0.5));
    pen.line(at(-0.6, -0.5), at(0.6, -0.5 + 1.2 * tan30));
  } else if (name == "position") {
    pen.circle(c, 0.35 * u);
    pen.line(at(-0.6, 0), at(0.6, 0));
    pen.line(at(0, -0.6), at(0, 0.6));
  } else if (name == "concentricity") {
    pen.circle(c, 0.25 * u);
    pen.circle(c, 0.5 * u);
  } else if (name == "symmetry") {
    pen.line(at(-0.6, 0), at(0.6, 0));
    pen.line(at(-0.35, 0.3), at(0.35, 0.3));
    pen.line(at(-0.35, -0.3), at(0.35, -0.3));
  } else if (name == "circularRunout" || name == "totalRunout") {
    const auto runout = [&](double x) {
      const Point tail = at(x - 0.25, -0.5);
      const Point tip = at(x + 0.25, 0.55);
      const Point d = unit(minus(tip, tail));
      const double length = 0.45 * u;
      const double half = length * std::tan(arrowAngle * std::numbers::pi / 360.0);
      const Point base = minus(tip, times(d, length));
      pen.line(tail, base);
      pen.fill({tip, {base[0] - d[1] * half, base[1] + d[0] * half}, {base[0] + d[1] * half, base[1] - d[0] * half}});
      return tail;
    };
    if (name == "circularRunout") {
      runout(0.0);
    } else {
      const Point a = runout(-0.25);
      const Point b = runout(0.3);
      pen.line(a, b);
    }
  }
}

// A letter in a circle: the modifiers of ISO 1101 (M, L, F, P, U) and of datums (M, L).
void modifier(Pen& pen, const std::string& letter, Point left) {
  const double r = 0.55 * capital;
  const Point c{left[0] + r, left[1]};
  pen.circle(c, r);
  pen.write(letter, {c[0], c[1] - 0.35 * capital}, 0.7 * capital, Item::Anchor::Centre);
}

// What a cell of a frame shows, left to right: texts and circled letters, 0.6 apart.
struct Piece {
  std::string text;
  bool circled = false;
};
constexpr double pieceGap = 0.6;

double widthOf(const std::vector<Piece>& pieces) {
  double width = 0.0;
  for (const Piece& piece : pieces) {
    width += (width > 0.0 ? pieceGap : 0.0) + (piece.circled ? 1.1 * capital : advanceOf(piece.text, capital));
  }
  return width;
}

void writePieces(Pen& pen, const std::vector<Piece>& pieces, double x, double middle) {
  for (const Piece& piece : pieces) {
    if (piece.circled) {
      modifier(pen, piece.text, {x, middle});
      x += 1.1 * capital + pieceGap;
    } else {
      pen.write(piece.text, {x, middle - capital / 2.0}, capital);
      x += advanceOf(piece.text, capital) + pieceGap;
    }
  }
}

// The tolerance cell in the order of ISO 1101:2017 (its figure of the tolerance indicator): zone and value, then the zone
// combination (CZ), the specified offset (UZ), the derived feature (P and its length), the material requirement, the free state.
std::vector<Piece> tolerancePieces(const Json& row) {
  const std::string zone = row.value("zone", "");
  std::vector<Piece> pieces{{(zone == "diameter" ? "Ø" : zone == "sphericalDiameter" ? "SØ" : "") + row.value("tolerance", "")}};
  if (row.value("cz", false)) {
    pieces.push_back({"CZ"});
  }
  if (row.contains("unequal")) {
    pieces.push_back({"UZ" + row["unequal"].get<std::string>()});
  }
  if (row.contains("projected")) {
    pieces.push_back({"P", true});
    if (!row["projected"].get<std::string>().empty()) {
      pieces.push_back({row["projected"].get<std::string>()});
    }
  }
  if (!row.value("material", "").empty()) {
    pieces.push_back({row["material"].get<std::string>(), true});
  }
  if (row.value("freeState", false)) {
    pieces.push_back({"F", true});
  }
  return pieces;
}

// One row of a frame laid out: the width of each cell after the symbol, with what it shows.
struct Row {
  std::string characteristic;
  std::vector<std::vector<Piece>> cells;
  std::vector<double> widths;
  double total = 0.0;
};

Row rowOf(const Json& row, bool symbol) {
  Row out;
  out.characteristic = symbol ? row.value("characteristic", "position") : "";
  out.cells.push_back(tolerancePieces(row));
  for (const Json& datum : row.value("datums", Json::array())) {
    std::vector<Piece> pieces{{datum.value("letter", "")}};
    if (!datum.value("modifier", "").empty()) {
      pieces.push_back({datum["modifier"].get<std::string>(), true});
    }
    out.cells.push_back(std::move(pieces));
  }
  for (const auto& pieces : out.cells) {
    out.widths.push_back(std::max(cell, 2.0 * cellPad + widthOf(pieces)));
    out.total += out.widths.back();
  }
  return out;
}

// ASME's "between" symbol: a line with an arrowhead at each end, as long as two capitals.
void between(Pen& pen, const Json& indicator, Point foot) {
  const std::string from = indicator.value("from", "");
  double x = foot[0];
  pen.write(from, {x, foot[1]}, capital);
  x += advanceOf(from, capital) + pieceGap;
  const double y = foot[1] + capital / 2.0;
  const double length = 2.0 * capital;
  const double head = 0.3 * capital;
  pen.line({x, y}, {x + length, y});
  pen.fill({{x, y}, {x + 2.0 * head, y + head * 0.6}, {x + 2.0 * head, y - head * 0.6}});
  pen.fill({{x + length, y}, {x + length - 2.0 * head, y + head * 0.6}, {x + length - 2.0 * head, y - head * 0.6}});
  pen.write(indicator.value("to", ""), {x + length + pieceGap, foot[1]}, capital);
}

// ISO 1101 frames stacked one under the other, or an ASME Y14.5 composite frame whose symbol cell spans its rows.
void controlFrame(Pen& pen, const Json& laid) {
  const bool composite = laid.value("composite", false);
  std::vector<Row> rows{rowOf(laid, true)};
  for (const Json& segment : laid.value("segments", Json::array())) {
    rows.push_back(rowOf(segment, !composite));
  }
  double total = 0.0;
  for (const Row& row : rows) {
    total = std::max(total, cell + row.total);
  }
  Point origin = laid.at("origin").get<Point>();
  if (laid.contains("topCentre")) {
    const Point top = laid["topCentre"].get<Point>();
    origin = {top[0] - total / 2.0, top[1] - cell / 2.0};
  }
  const double top = origin[1] + cell / 2.0;
  const double bottom = top - cell * static_cast<double>(rows.size());
  if (composite) {
    pen.polyline({{origin[0], bottom}, {origin[0] + cell, bottom}, {origin[0] + cell, top}, {origin[0], top}}, true);
    characteristic(pen, rows[0].characteristic, {origin[0] + cell / 2.0, (top + bottom) / 2.0}, capital);
  }
  for (std::size_t i = 0; i < rows.size(); ++i) {
    const Row& row = rows[i];
    const double y1 = top - cell * static_cast<double>(i);
    const double y0 = y1 - cell;
    const double middle = (y0 + y1) / 2.0;
    const double right = origin[0] + cell + row.total;
    pen.polyline({{origin[0] + (composite ? cell : 0.0), y0}, {right, y0}, {right, y1}, {origin[0] + (composite ? cell : 0.0), y1}}, true);
    if (!composite) {
      characteristic(pen, row.characteristic, {origin[0] + cell / 2.0, middle}, capital);
    }
    double x = origin[0] + cell;
    for (std::size_t k = 0; k < row.cells.size(); ++k) {
      pen.line({x, y0}, {x, y1});
      // The tolerance is written from the left of its cell, a datum centred in its own.
      const double start = k == 0 ? x + cellPad : x + (row.widths[k] - widthOf(row.cells[k])) / 2.0;
      writePieces(pen, row.cells[k], start, middle);
      x += row.widths[k];
    }
  }
  if (laid.contains("between")) {
    between(pen, laid["between"], {origin[0], bottom - 1.5 - capital});
  }
  leadersFrom(pen, laid, {origin[0], bottom, origin[0] + total, top}, origin[1], 0.0);
}

// The point of a datum target (ISO 5459): a cross of two lines at 45 degrees.
void targetCross(Pen& pen, Point c) {
  const double h = 1.5;
  pen.line({c[0] - h, c[1] - h}, {c[0] + h, c[1] + h});
  pen.line({c[0] - h, c[1] + h}, {c[0] + h, c[1] - h});
}

// A datum target of ISO 5459: a circle cut by a horizontal line, the size of an area above, the letter and number below;
// its leader, with no arrowhead, to a cross, a line between two crosses or an area outlined by a chain line, hatched or not.
void datumTarget(Pen& pen, const Json& laid) {
  const Point centre = laid.at("origin").get<Point>();
  const std::string target = laid.value("target", "point");
  const bool rectangle = laid.value("area", "circle") == "rectangle";
  const std::string width = laid.value("width", "");
  const std::string height = laid.value("height", "");
  const std::string upper = target != "area" ? "" : rectangle ? width + "×" + height : "Ø" + width;
  const std::string lower = laid.value("letter", "") + std::to_string(laid.value("number", 1));
  const double small = 0.7 * capital;
  // As small as a circle twice a frame cell across, grown until both texts fit their halves.
  double r = cell;
  const auto fits = [&](double depth, double w) { return r * r - depth * depth >= (w / 2.0 + 0.4) * (w / 2.0 + 0.4); };
  while (r < 40.0 && !(fits(r / 2.0 + capital / 2.0, advanceOf(lower, capital)) && fits(0.8 + small, advanceOf(upper, small)))) {
    r += 0.25;
  }
  pen.circle(centre, r);
  pen.line({centre[0] - r, centre[1]}, {centre[0] + r, centre[1]});
  pen.write(upper, {centre[0], centre[1] + 0.8}, small, Item::Anchor::Centre);
  pen.write(lower, {centre[0], centre[1] - r / 2.0 - capital / 2.0}, capital, Item::Anchor::Centre);

  const double scale = laid.value("scale", 1.0);
  for (const Json& leader : laid.value("leaders", Json::array())) {
    const Point end = leader.at("end").get<Point>();
    const Point u = unit(leader.value("tangent", Json::array({1.0, 0.0})).get<Point>());
    const Point v{-u[1], u[0]};
    const Point toward = unit(minus(centre, end));
    Point tip = end;
    if (target == "point") {
      targetCross(pen, end);
    } else if (target == "line") {
      const double half = std::stod(width) * scale / 2.0;
      const Point a = minus(end, times(u, half));
      const Point b = plus(end, times(u, half));
      targetCross(pen, a);
      targetCross(pen, b);
      pen.line(a, b, LineStyle::Chain);
    } else {
      const double a = std::stod(width) * scale / 2.0;
      const double b = rectangle ? std::stod(height) * scale / 2.0 : a;
      const auto at = [&](double x, double y) { return plus(end, plus(times(u, x), times(v, y))); };
      if (rectangle) {
        const std::array<Point, 4> corners{at(-a, -b), at(a, -b), at(a, b), at(-a, b)};
        for (std::size_t k = 0; k < corners.size(); ++k) {
          pen.line(corners.at(k), corners.at((k + 1) % corners.size()), LineStyle::Chain);
        }
        // The leader stops on the outline, where the line to the symbol leaves the rectangle.
        const double du = std::abs(toward[0] * u[0] + toward[1] * u[1]);
        const double dv = std::abs(toward[0] * v[0] + toward[1] * v[1]);
        tip = plus(end, times(toward, std::min(du > 1e-9 ? a / du : 1e18, dv > 1e-9 ? b / dv : 1e18)));
      } else {
        pen.circle(end, a, LineStyle::Chain);
        tip = plus(end, times(toward, a));
      }
      if (laid.value("hatched", true)) {
        // Lines at 45 degrees to the outline, 1.5 apart, each clipped to the area.
        const double root = std::numbers::sqrt2;
        const double reach = (a + b) / root;
        // The engine refuses a target over 1000 mm drawn; a view scaled up later is held to as many lines as that allows.
        for (int k = 0; -reach + 0.75 + (1.5 * k) < reach && k < 1000; ++k) {
          const double s = -reach + 0.75 + (1.5 * k);
          double t0 = 0.0;
          double t1 = 0.0;
          if (rectangle) {
            t0 = std::max(-a * root - s, -b * root + s);
            t1 = std::min(a * root - s, b * root + s);
          } else if (std::abs(s) < a) {
            t0 = -std::sqrt(a * a - s * s);
            t1 = -t0;
          }
          if (t1 - t0 > 1e-6) {
            pen.line(at((s + t0) / root, (t0 - s) / root), at((s + t1) / root, (t1 - s) / root));
          }
        }
      }
    }
    if (norm(minus(tip, centre)) > r) {
      pen.line(plus(centre, times(unit(minus(tip, centre)), r)), tip);
    }
  }
}

void datumFeature(Pen& pen, const Json& laid) {
  const Point centre = laid.at("origin").get<Point>();
  const double half = cell / 2.0;
  pen.polyline({{centre[0] - half, centre[1] - half}, {centre[0] + half, centre[1] - half}, {centre[0] + half, centre[1] + half}, {centre[0] - half, centre[1] + half}}, true);
  pen.write(laid.value("letter", ""), {centre[0], centre[1] - capital / 2.0}, capital, Item::Anchor::Centre);
  // ISO 5459: an equilateral triangle on the feature, its base as wide as a capital, joined to the frame.
  const double base = capital;
  const double rise = base * 0.86602540378;
  for (const Json& leader : laid.value("leaders", Json::array())) {
    const Point end = leader.at("end").get<Point>();
    const Point tangent = unit(leader.value("tangent", Json::array({1.0, 0.0})).get<Point>());
    Point normal{-tangent[1], tangent[0]};
    const Point toward = minus(centre, end);
    if (normal[0] * toward[0] + normal[1] * toward[1] < 0.0) {
      normal = times(normal, -1.0);
    }
    const Point a = plus(end, times(tangent, base / 2.0));
    const Point b = minus(end, times(tangent, base / 2.0));
    const Point apex = plus(end, times(normal, rise));
    if (laid.value("filled", true)) {
      pen.fill({a, b, apex});
    } else {
      pen.polyline({a, b, apex}, true);
    }
    if (leader.contains("base")) {
      // On the extension of the edge: the line from its end to past the triangle.
      const Point from = leader["base"].get<Point>();
      const Point d = unit(minus(end, from));
      pen.line(from, plus(end, times(d, base / 2.0 + 1.0)));
    }
    const Point d = minus(apex, centre);
    Point attach = centre;
    if (std::abs(d[0]) > std::abs(d[1])) {
      attach = {centre[0] + (d[0] > 0.0 ? half : -half), centre[1]};
    } else {
      attach = {centre[0], centre[1] + (d[1] > 0.0 ? half : -half)};
    }
    pen.line(attach, apex);
  }
}

// ISO 21920-1 / ISO 1302 for capitals h: the short leg 1.4h high, the long one twice as high, both at 60 degrees.
void surfaceFinish(Pen& pen, const Json& laid) {
  const Point tip = laid.at("origin").get<Point>();
  const double h1 = 1.4 * capital;
  const double h2 = 2.0 * h1;
  const auto at = [&](double x, double y) { return Point{tip[0] + x, tip[1] + y}; };
  const Point shortEnd = at(-h1 * tan30, h1);
  const Point longEnd = at(h2 * tan30, h2);
  pen.line(shortEnd, tip);
  pen.line(tip, longEnd);
  const std::string symbol = laid.value("symbol", "basic");
  if (symbol == "removal") {
    pen.line(shortEnd, at(h1 * tan30, h1));
  } else if (symbol == "noRemoval") {
    pen.circle(at(0.0, 2.0 * h1 / 3.0), h1 / 3.0);
  }
  const std::string ra = laid.value("ra", "");
  const std::string requirement = ra.empty() ? "" : "Ra " + ra;
  const std::string process = laid.value("process", "");
  const bool allAround = laid.value("allAround", false);
  const double reach = std::max({advanceOf(requirement, capital), advanceOf(process, capital), 4.0}) + 2.0;
  if (!requirement.empty() || !process.empty() || allAround) {
    pen.line(longEnd, {longEnd[0] + reach, longEnd[1]});
  }
  if (allAround) {
    pen.circle(longEnd, 1.2);
  }
  // Position a under the line, c above it, d beside the foot of the symbol.
  const double underLine = h2 - capital - 1.2;
  pen.write(requirement, at(underLine * tan30 + 1.2 + capital * tan30, underLine), capital);
  pen.write(process, {longEnd[0] + 1.0, longEnd[1] + 1.0}, capital);
  const std::string lay = laid.value("lay", "");
  const Point layFoot = at(capital * tan30 + 1.6, 0.3);
  if (lay == "perpendicular") {
    pen.line({layFoot[0] + capital * 0.4, layFoot[1]}, {layFoot[0] + capital * 0.4, layFoot[1] + capital});
    pen.line(layFoot, {layFoot[0] + capital * 0.8, layFoot[1]});
  } else {
    static const std::array<std::pair<const char*, const char*>, 6> letters{
        {{"parallel", "="}, {"crossed", "X"}, {"multidirectional", "M"}, {"circular", "C"}, {"radial", "R"}, {"particulate", "P"}}};
    for (const auto& [name, letter] : letters) {
      if (lay == name) {
        pen.write(letter, layFoot, capital);
      }
    }
  }
  if (!laid.value("leaders", Json::array()).empty()) {
    // The symbol stands on a line at the end of the leader.
    const Point end = laid["leaders"][0].at("end").get<Point>();
    const bool left = end[0] < tip[0];
    const Point from{tip[0] + (left ? -(h1 * tan30 + 2.0) : h2 * tan30 + 2.0), tip[1]};
    pen.line(at(left ? h1 * tan30 : -h1 * tan30, 0.0), from);
    pen.line(from, end);
    terminal(pen, laid.value("arrow", "arrow"), end, from);
  }
}

// An ISO 2553 elementary symbol `s` wide, its left at x, standing on `base` and drawn up (`m` 1) or down (-1).
void weldSymbol(Pen& pen, const std::string& name, double x, double base, double m, double s) {
  const auto at = [&](double u, double v) { return Point{x + u * s, base + m * v * s}; };
  if (name == "fillet") {
    pen.polyline({at(0.1, 0), at(0.1, 0.9), at(1.0, 0)}, true);
  } else if (name == "squareButt") {
    pen.line(at(0.3, 0), at(0.3, 0.8));
    pen.line(at(0.7, 0), at(0.7, 0.8));
  } else if (name == "singleV") {
    pen.polyline({at(0.05, 0.9), at(0.5, 0), at(0.95, 0.9)}, false);
  } else if (name == "singleBevel") {
    pen.polyline({at(0.2, 0.9), at(0.2, 0), at(0.85, 0.9)}, false);
  } else if (name == "singleU") {
    pen.line(at(0.5, 0), at(0.5, 0.35));
    const Point c = at(0.5, 0.35 + 0.4);
    pen.arc(c, 0.4 * s, m > 0.0 ? 180.0 : 0.0, m > 0.0 ? 360.0 : 180.0);
  } else if (name == "spot") {
    pen.circle(at(0.5, 0.45), 0.45 * s);
  } else if (name == "plug") {
    pen.polyline({at(0.1, 0), at(0.1, 0.55), at(0.9, 0.55), at(0.9, 0)}, false);
  } else if (name == "seam") {
    pen.circle(at(0.5, 0.45), 0.45 * s);
    pen.line(at(-0.15, 0.3), at(1.15, 0.3));
    pen.line(at(-0.15, 0.6), at(1.15, 0.6));
  }
}

void weld(Pen& pen, const Json& laid) {
  const Point joint = laid.at("origin").get<Point>();
  const Json leaders = laid.value("leaders", Json::array());
  const Point end = leaders.empty() ? Point{joint[0] - 10.0, joint[1] - 10.0} : leaders[0].at("end").get<Point>();
  // The reference line runs away from the arrow.
  const double dir = end[0] < joint[0] ? 1.0 : -1.0;
  const double s = capital;
  const double gap = 1.2;
  const std::string process = laid.value("process", "");
  const std::string side = laid.value("side", "arrow");
  const bool both = side == "both";
  struct Group {
    std::string symbol, size, length;
    double symbolWidth, sizeWidth, width;
  };
  const auto groupOf = [&](const char* symbolKey, const char* sizeKey, const char* lengthKey, const std::string& symbolDefault) {
    Group g{laid.value(symbolKey, symbolDefault), laid.value(sizeKey, ""), laid.value(lengthKey, ""), 0.0, 0.0, 0.0};
    g.symbolWidth = g.symbol == "seam" ? 1.3 * s : s;
    g.sizeWidth = g.size.empty() ? 0.0 : advanceOf(g.size, capital) + 0.8;
    const double lengthWidth = g.length.empty() ? 0.0 : advanceOf(g.length, capital) + 0.8;
    g.width = g.sizeWidth + g.symbolWidth + lengthWidth;
    return g;
  };
  const Group arrowGroup = groupOf("symbol", "size", "length", "fillet");
  // Both sides: the other side's symbol is the arrow side's unless given, a double fillet or an X weld.
  const Group otherGroup = groupOf("otherSymbol", "otherSize", "otherLength", arrowGroup.symbol);
  const double group = both ? std::max(arrowGroup.width, otherGroup.width) : arrowGroup.width;
  const double reach = std::max(16.0, 4.0 + group + 4.0);
  const Point far{joint[0] + dir * reach, joint[1]};
  pen.line(joint, far);
  // System A: the identification line dashed, beside the continuous one; a weld on both sides is symmetric and has none.
  if (!both) {
    pen.line({joint[0] + dir * 1.5, joint[1] - gap}, {far[0], far[1] - gap}, LineStyle::Dashed);
  }
  const auto drawGroup = [&](const Group& g, bool above, double base) {
    const double groupLeft = dir > 0.0 ? joint[0] + 4.0 : joint[0] - 4.0 - g.width;
    const double foot = above ? base + 0.3 : base - capital - 0.3;
    pen.write(g.size, {groupLeft, foot}, capital);
    weldSymbol(pen, g.symbol, groupLeft + g.sizeWidth + (g.symbol == "seam" ? 0.15 * s : 0.0), base, above ? 1.0 : -1.0, s);
    pen.write(g.length, {groupLeft + g.sizeWidth + g.symbolWidth + 0.8, foot}, capital);
  };
  if (both) {
    drawGroup(arrowGroup, true, joint[1]);
    drawGroup(otherGroup, false, joint[1]);
  } else {
    drawGroup(arrowGroup, side == "arrow", side == "arrow" ? joint[1] : joint[1] - gap);
  }
  if (laid.value("allAround", false)) {
    pen.circle(joint, 1.5);
  }
  if (laid.value("field", false)) {
    const Point top{joint[0], joint[1] + 6.0};
    pen.line(joint, top);
    pen.fill({top, {top[0] + dir * 3.5, top[1] - 1.0}, {top[0], top[1] - 2.0}});
  }
  if (!process.empty()) {
    pen.line(far, {far[0] + dir * 3.0, far[1] + 3.0});
    pen.line(far, {far[0] + dir * 3.0, far[1] - 3.0});
    pen.write(process, {far[0] + dir * 3.8, far[1] - capital / 2.0}, capital, dir > 0.0 ? Item::Anchor::Left : Item::Anchor::Right);
  }
  if (!leaders.empty()) {
    pen.line(joint, end);
    pen.arrow(end, minus(end, joint));
  }
}

// Each arm drawn from the centre outwards, so that the lines cross on a long dash (ISO 128-2).
void centerMark(Pen& pen, const Json& laid) {
  const Point c = laid.at("center").get<Point>();
  const double reach = laid.at("radius").get<double>() + laid.value("extension", 3.0);
  for (const Point& d : {Point{1, 0}, Point{-1, 0}, Point{0, 1}, Point{0, -1}}) {
    pen.line(c, plus(c, times(d, reach)), LineStyle::Chain);
  }
}

void centerline(Pen& pen, const Json& laid) {
  const Point a = laid.at("start").get<Point>();
  const Point b = laid.at("end").get<Point>();
  const Point m = times(plus(a, b), 0.5);
  pen.line(m, a, LineStyle::Chain);
  pen.line(m, b, LineStyle::Chain);
}

// A bolt circle has, besides the pitch circle, a radial centre line through each hole.
void pitchCircle(Pen& pen, const Json& laid) {
  const Point c = laid.at("center").get<Point>();
  const double r = laid.at("radius").get<double>();
  if (laid.value("full", true)) {
    pen.circle(c, r, LineStyle::Chain);
  } else {
    pen.arc(c, r, laid.at("startAngle").get<double>(), laid.at("endAngle").get<double>(), LineStyle::Chain);
  }
  for (const Json& mark : laid.value("marks", Json::array())) {
    const double a = mark.at("angle").get<double>() * std::numbers::pi / 180.0;
    const double reach = mark.at("reach").get<double>();
    const Point u{std::cos(a), std::sin(a)};
    const Point hole = plus(c, times(u, r));
    pen.line(hole, plus(hole, times(u, -reach)), LineStyle::Chain);
    pen.line(hole, plus(hole, times(u, reach)), LineStyle::Chain);
  }
}

// ISO 128-2 (symmetry of a view drawn in part): at each end two short strokes square to the centre line,
// 1.5 apart about the end and 6 long, the centre line running on past them.
void symmetrical(Pen& pen, const Json& laid) {
  centerline(pen, laid);
  const Point a = laid.at("start").get<Point>();
  const Point b = laid.at("end").get<Point>();
  const Point d = times(minus(b, a), 1.0 / std::hypot(b[0] - a[0], b[1] - a[1]));
  const Point n{-d[1], d[0]};
  for (const Json& end : laid.at("ends")) {
    const Point e = end.get<Point>();
    for (const double side : {-0.75, 0.75}) {
      const Point m = plus(e, times(d, side));
      pen.line(plus(m, times(n, -3.0)), plus(m, times(n, 3.0)));
    }
  }
}

// Turns items `degrees` counterclockwise about `c`.
void turn(std::vector<Item>& items, Point c, double degrees) {
  const double a = degrees * std::numbers::pi / 180.0;
  const auto about = [&](Point p) {
    const Point d = minus(p, c);
    return Point{c[0] + d[0] * std::cos(a) - d[1] * std::sin(a), c[1] + d[0] * std::sin(a) + d[1] * std::cos(a)};
  };
  for (Item& item : items) {
    for (Point& p : item.points) {
      p = about(p);
    }
    item.center = about(item.center);
    if (item.kind == Item::Kind::Text) {
      item.angle += degrees;
    } else if (item.kind == Item::Kind::Arc && !item.whole()) {
      item.startAngle += degrees;
      item.endAngle += degrees;
    }
  }
}

}  // namespace

std::vector<Item> annotationItems(const Json& laid, double thin) {
  std::vector<Item> items;
  if (laid.value("failed", false)) {
    return items;
  }
  Pen pen(items, thin);
  const std::string kind = laid.at("kind").get<std::string>();
  if (kind == "note") {
    note(pen, laid);
  } else if (kind == "featureControlFrame") {
    controlFrame(pen, laid);
    // Attached to a dimension, the frame hangs under its text, turned as the text is.
    if (laid.contains("topCentre") && laid.value("frameAngle", 0.0) != 0.0) {
      turn(items, laid["topCentre"].get<Point>(), laid["frameAngle"].get<double>());
    }
  } else if (kind == "datumFeature") {
    datumFeature(pen, laid);
  } else if (kind == "datumTarget") {
    datumTarget(pen, laid);
  } else if (kind == "surfaceFinish") {
    surfaceFinish(pen, laid);
  } else if (kind == "weld") {
    weld(pen, laid);
  } else if (kind == "centerMark") {
    centerMark(pen, laid);
  } else if (kind == "centerline" || kind == "centerline3d") {
    centerline(pen, laid);
  } else if (kind == "boltCircle" || kind == "circularCenterline") {
    pitchCircle(pen, laid);
  } else if (kind == "symmetricalCenterline") {
    symmetrical(pen, laid);
  } else if (kind == "balloon") {
    balloonItems(items, laid, thin);
  }
  return items;
}

}  // namespace model::drawing::display
