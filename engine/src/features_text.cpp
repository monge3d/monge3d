// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "features.hpp"
#include "font_outline.hpp"

#include <algorithm>
#include <cmath>
#include <functional>
#include <limits>
#include <map>

#include "model/document.hpp"

namespace model::replay {

namespace {

using Point = std::array<double, 2>;

// Two pieces that meet with their tangents further apart than this cosine make a corner, and the outline is cut there.
constexpr double smoothCosine = 1.0 - 1e-7;

Point sum(const Point& a, const Point& b) { return {a[0] + b[0], a[1] + b[1]}; }
Point difference(const Point& a, const Point& b) { return {a[0] - b[0], a[1] - b[1]}; }
Point times(const Point& a, double factor) { return {a[0] * factor, a[1] * factor}; }
double size(const Point& a) { return std::hypot(a[0], a[1]); }

// The direction a piece leaves its start in, or reaches its end in.
Point tangentOf(const font::Piece& piece, bool atEnd) {
  Point along = !piece.curved ? difference(piece.to, piece.from) : atEnd ? difference(piece.to, piece.control) : difference(piece.control, piece.from);
  if (size(along) < 1e-12) {
    along = difference(piece.to, piece.from);
  }
  return times(along, 1.0 / size(along));
}

bool cornerBetween(const font::Piece& before, const font::Piece& after) {
  const Point a = tangentOf(before, true);
  const Point b = tangentOf(after, false);
  return a[0] * b[0] + a[1] * b[1] < smoothCosine;
}

// The lowest and highest abscissa a piece reaches.
void spread(const font::Piece& piece, double& low, double& high) {
  const auto take = [&](double x) {
    low = std::min(low, x);
    high = std::max(high, x);
  };
  take(piece.from[0]);
  take(piece.to[0]);
  const double bend = piece.from[0] - 2.0 * piece.control[0] + piece.to[0];
  if (piece.curved && std::abs(bend) > 1e-12) {
    const double t = (piece.from[0] - piece.control[0]) / bend;
    if (t > 0.0 && t < 1.0) {
      take((1.0 - t) * (1.0 - t) * piece.from[0] + 2.0 * t * (1.0 - t) * piece.control[0] + t * t * piece.to[0]);
    }
  }
}

struct Letter {
  std::size_t rank = 0;
  font::Glyph glyph;
  // Of its origin and of the middle of its advance, along the baseline, in the units of the font.
  double pen = 0.0;
  double middle = 0.0;
};

// Where the box of the text is held: a fraction of its length and of its height.
Point anchorOf(const std::string& name) {
  static const std::map<std::string, Point> known = {
      {"bottomLeft", {0.0, 0.0}}, {"bottomCenter", {0.5, 0.0}}, {"bottomRight", {1.0, 0.0}}, {"middleLeft", {0.0, 0.5}}, {"center", {0.5, 0.5}},
      {"middleRight", {1.0, 0.5}}, {"topLeft", {0.0, 1.0}},     {"topCenter", {0.5, 1.0}},   {"topRight", {1.0, 1.0}}};
  const auto found = known.find(name);
  if (found == known.end()) {
    throw std::invalid_argument("unknown anchor of a text: " + name);
  }
  return found->second;
}

class Outlines {
 public:
  std::uint32_t point(const Point& at) {
    sketch::Entity entity;
    entity.id = next_++;
    entity.type = "point";
    entity.x = at[0];
    entity.y = at[1];
    sketch.entities.push_back(std::move(entity));
    return next_ - 1;
  }

  // One closed contour, as lines and splines of degree 2 that end at its corners.
  std::vector<std::uint32_t> contour(std::vector<font::Piece> pieces) {
    std::vector<std::uint32_t> made;
    const std::size_t count = pieces.size();
    if (count < 2) {
      return made;
    }
    std::vector<std::size_t> cuts;
    for (std::size_t k = 0; k < count; ++k) {
      if (cornerBetween(pieces[(k + count - 1) % count], pieces[k])) {
        cuts.push_back(k);
      }
    }
    // An outline without a corner is cut in two: a curve of a sketch does not close on itself here.
    if (cuts.empty()) {
      cuts = {0, count / 2};
    } else if (cuts.size() == 1) {
      cuts.push_back((cuts[0] + count / 2) % count);
      std::sort(cuts.begin(), cuts.end());
    }
    const std::uint32_t first = point(pieces[cuts[0]].from);
    std::uint32_t from = first;
    for (std::size_t c = 0; c < cuts.size(); ++c) {
      const std::size_t begin = cuts[c];
      const std::size_t length = (cuts[(c + 1) % cuts.size()] + count - begin - 1) % count + 1;
      bool straight = true;
      for (std::size_t k = 0; k < length; ++k) {
        straight = straight && !pieces[(begin + k) % count].curved;
      }
      sketch::Entity curve;
      std::vector<std::uint32_t> inner;
      if (!straight) {
        // Two arcs whose poles line up through their joint are one curve with a single knot there, the spans
        // in the ratio of the two pole legs: the joint is then a point of the curve, not a pole.
        double knot = 0.0;
        double span = 1.0;
        curve.knots = {0.0, 0.0, 0.0};
        for (std::size_t k = 0; k < length; ++k) {
          const font::Piece& piece = pieces[(begin + k) % count];
          inner.push_back(point(piece.control));
          knot += span;
          if (k + 1 == length) {
            curve.knots.insert(curve.knots.end(), 3, knot);
            break;
          }
          const font::Piece& next = pieces[(begin + k + 1) % count];
          const Point before = difference(piece.to, piece.control);
          const Point after = difference(next.control, piece.to);
          const double across = before[0] * after[1] - before[1] * after[0];
          const bool aligned = size(before) > 1e-12 && size(after) > 1e-12 && std::abs(across) <= 1e-13 * size(before) * size(after);
          if (aligned) {
            span *= size(after) / size(before);
          } else {
            inner.push_back(point(piece.to));
            span = size(difference(next.to, next.from)) / size(difference(piece.to, piece.from)) * span;
          }
          curve.knots.insert(curve.knots.end(), aligned ? 1 : 2, knot);
        }
      }
      const std::uint32_t to = c + 1 == cuts.size() ? first : point(pieces[(begin + length - 1) % count].to);
      curve.id = next_++;
      if (straight) {
        curve.type = "line";
        curve.p1 = from;
        curve.p2 = to;
      } else {
        curve.type = "spline";
        curve.byPoles = true;
        curve.degree = 2;
        curve.points.push_back(from);
        curve.points.insert(curve.points.end(), inner.begin(), inner.end());
        curve.points.push_back(to);
      }
      made.push_back(curve.id);
      sketch.entities.push_back(std::move(curve));
      from = to;
    }
    return made;
  }

  sketch::Sketch sketch;

 private:
  std::uint32_t next_ = 1;
};

}  // namespace

void applyText(Context& ctx) {
  const Json& params = ctx.feature.params;
  if (!params.contains("text") || !params["text"].is_string()) {
    throw std::invalid_argument("the parameter text is missing");
  }
  const std::string fontName = params.value("font", "Liberation Sans");
  const font::Face& face = font::face(fontName);
  const double height = ctx.num(params, "height");
  if (!(height > 1e-9)) {
    throw std::invalid_argument("the height of a text must be strictly positive");
  }

  std::vector<Letter> letters;
  double pen = 0.0;
  double low = std::numeric_limits<double>::max();
  double high = std::numeric_limits<double>::lowest();
  const std::vector<std::uint32_t> characters = font::characters(params["text"].get<std::string>());
  for (std::size_t k = 0; k < characters.size(); ++k) {
    if (!face.has(characters[k])) {
      throw std::invalid_argument("the font " + fontName + " has no glyph for character " + std::to_string(k + 1) + " of the text");
    }
    Letter letter{k, face.glyph(characters[k]), pen, 0.0};
    letter.middle = pen + letter.glyph.advance / 2.0;
    for (auto& contour : letter.glyph.contours) {
      for (font::Piece& piece : contour) {
        for (Point* at : {&piece.from, &piece.control, &piece.to}) {
          (*at)[0] += pen;
        }
        spread(piece, low, high);
      }
    }
    pen += letter.glyph.advance;
    letters.push_back(std::move(letter));
  }
  if (!(high > low)) {
    throw std::invalid_argument("the text draws nothing");
  }
  const double upright = height / face.capHeight();
  double across = upright;
  if (params.contains("length")) {
    const double length = ctx.num(params, "length");
    if (!(length > 1e-9)) {
      throw std::invalid_argument("the length of a text must be strictly positive");
    }
    across = length / (high - low);
  }
  const Point anchor = anchorOf(params.value("anchor", params.contains("along") ? "bottomCenter" : "bottomLeft"));
  const double held = (low + anchor[0] * (high - low)) * across;
  const double lifted = anchor[1] * height;

  SolvedSketch solved;
  solved.frame = ctx.plane(params.at("plane"), "the plane of the text");
  if (params["plane"].is_object() && params["plane"].value("type", "") == "face") {
    solved.body = ctx.surface(params["plane"], "the face of the text").body->name;
  }
  const kernel::Frame& frame = solved.frame;
  const auto onPlane = [&](const Vec& at) -> Point {
    const Vec from = minus(at, frame.origin);
    return {dot(from, frame.x), dot(from, frame.y)};
  };
  const auto flat = [&](const Vec& direction, const char* what) -> Point {
    const Point along{dot(direction, frame.x), dot(direction, frame.y)};
    if (size(along) < 1e-9) {
      throw std::runtime_error(std::string(what) + " is perpendicular to the plane of the text");
    }
    return times(along, 1.0 / size(along));
  };

  // Each letter is laid whole: its own origin and the direction of its baseline.
  std::function<std::pair<Point, Point>(const Letter&)> lay;
  if (params.contains("along")) {
    const Wire wire = ctx.wire(params["along"], "the curve of the text");
    const kernel::Curve& curve = wire.curve;
    if (!curve.chained()) {
      throw std::invalid_argument("the curve of a text is one chain of edges");
    }
    const double whole = curve.length();
    if (!curve.liesIn(frame)) {
      throw std::runtime_error("the curve of the text does not lie in its plane");
    }
    const double start = whole * ctx.numOr(params, "percent", 50.0) / 100.0;
    const double offset = ctx.numOr(params, "offset", 0.0);
    const double sense = params.value("reversed", false) ? -1.0 : 1.0;
    const bool closed = curve.closed();
    lay = [=, &frame](const Letter& letter) -> std::pair<Point, Point> {
      double at = start + sense * (letter.middle * across - held);
      double beyond = 0.0;
      if (closed) {
        at = at - whole * std::floor(at / whole);
      } else if (at < 0.0 || at > whole) {
        beyond = at < 0.0 ? at : at - whole;
        at = at < 0.0 ? 0.0 : whole;
      }
      const kernel::Curve::Place place = curve.placeAlong(at);
      const Point travel{dot(place.tangent, frame.x), dot(place.tangent, frame.y)};
      const Point direction = times(travel, sense / size(travel));
      const Vec from = minus(place.point, frame.origin);
      Point origin = sum(Point{dot(from, frame.x), dot(from, frame.y)}, times(travel, beyond / size(travel)));
      origin = sum(origin, times(direction, -(letter.middle - letter.pen) * across));
      origin = sum(origin, times(Point{-direction[1], direction[0]}, offset - lifted));
      return {origin, direction};
    };
  } else {
    const Point origin = params.contains("point") ? onPlane(ctx.point(params["point"], "point")) : Point{0.0, 0.0};
    Point direction = params.contains("direction") ? flat(ctx.axis(params["direction"], "the direction of the text").direction, "the direction of the text")
                                                   : Point{1.0, 0.0};
    const double angle = ctx.numOr(params, "angle", 0.0) * degree;
    direction = {direction[0] * std::cos(angle) - direction[1] * std::sin(angle), direction[0] * std::sin(angle) + direction[1] * std::cos(angle)};
    lay = [=](const Letter& letter) -> std::pair<Point, Point> {
      const Point start = sum(origin, times(direction, letter.pen * across - held));
      return {sum(start, times(Point{-direction[1], direction[0]}, -lifted)), direction};
    };
  }

  Outlines outlines;
  Json contours = Json::array();
  for (const Letter& letter : letters) {
    const std::pair<Point, Point> laid = lay(letter);
    const Point& origin = laid.first;
    const Point& direction = laid.second;
    const Point up{-direction[1], direction[0]};
    const auto placedAt = [&](const Point& at) { return sum(origin, sum(times(direction, (at[0] - letter.pen) * across), times(up, at[1] * upright))); };
    for (const auto& contour : letter.glyph.contours) {
      std::vector<font::Piece> pieces;
      pieces.reserve(contour.size());
      for (const font::Piece& piece : contour) {
        pieces.push_back({placedAt(piece.from), placedAt(piece.control), placedAt(piece.to), piece.curved});
      }
      std::vector<std::uint32_t> curves = outlines.contour(std::move(pieces));
      if (!curves.empty()) {
        contours.push_back({{"character", letter.rank + 1}, {"curves", std::move(curves)}});
      }
    }
  }
  solved.sketch = std::move(outlines.sketch);

  Json drawn = Json::object();
  sketchToJson(solved.sketch, drawn);
  const Json values = ctx.feature.info.value("values", Json::object());
  ctx.feature.info = {{"frame", frameToJson(frame)}, {"entities", std::move(drawn["entities"])}, {"contours", std::move(contours)},
                      {"font", fontName},            {"length", (high - low) * across},          {"widthScale", across / upright}};
  if (!values.empty()) {
    ctx.feature.info["values"] = values;
  }
  ctx.state.sketches.insert_or_assign(ctx.feature.id, std::move(solved));
}

}  // namespace model::replay
