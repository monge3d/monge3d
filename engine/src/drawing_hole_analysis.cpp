// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// Holes recognised in what a view shows, and the ISO 6410 lines of their
// threads. Every inward cylinder, cone, sphere and torus on one axis is
// gathered, whether the faces touch or not (a slot across a bore cuts it in
// pieces), and split where solid material stands between them. The faces are
// then read in order from where the hole opens: a bore, the smallest cylinder,
// with at most one counterbore or one countersink on its entry side and, through,
// one chamfer at its exit. Where it
// opens and whether it goes through is told by rays along the bore, not by the
// faces it has: a bottom cut by a cross drilling, a spherical or inclined
// bottom, or material added over its exit all close it. Names given by a hole
// feature only group its holes, for the count; the sizes are always measured.

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <map>
#include <numbers>
#include <optional>
#include <regex>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

#include "drawing_holes.hpp"
#include "kernel/solid.hpp"

namespace model::drawing {

namespace {

using V3 = std::array<double, 3>;
using Point = std::array<double, 2>;
using kernel::EntityKind;
using kernel::FaceGeometry;

constexpr double linear = 1e-5;
// How far inside the end of a bore its rays start, clear of the edges there.
constexpr double rayInset = 1e-4;

double dot(const V3& a, const V3& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
V3 cross(const V3& a, const V3& b) { return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]}; }
V3 minus(const V3& a, const V3& b) { return {a[0] - b[0], a[1] - b[1], a[2] - b[2]}; }
V3 plus(const V3& a, const V3& b) { return {a[0] + b[0], a[1] + b[1], a[2] + b[2]}; }
V3 scaled(const V3& a, double s) { return {a[0] * s, a[1] * s, a[2] * s}; }
V3 unit(const V3& a) {
  const double l = std::sqrt(dot(a, a));
  return l < 1e-15 ? V3{0.0, 0.0, 1.0} : V3{a[0] / l, a[1] / l, a[2] / l};
}
bool parallel(const V3& a, const V3& b) {
  const V3 c = cross(unit(a), unit(b));
  return dot(c, c) < sightTolerance * sightTolerance;
}
double rounded(double value) { return std::round(value * 1e6) / 1e6; }

struct Axis {
  V3 point{};
  V3 direction{0.0, 0.0, 1.0};
  double distance(const V3& p) const {
    const V3 c = cross(minus(p, point), direction);
    return std::sqrt(dot(c, c));
  }
  double along(const V3& p) const { return dot(minus(p, point), direction); }
  V3 at(double t) const { return plus(point, scaled(direction, t)); }
};

// One sense for the axes of a cluster, so that a hole is told the same way whatever its faces say.
V3 canonical(const V3& d) {
  const V3 u = unit(d);
  for (const double c : u) {
    if (std::abs(c) > 1e-9) {
      return c > 0.0 ? u : scaled(u, -1.0);
    }
  }
  return u;
}

// The base name of a face cut in pieces (`<name>;(...)`, `<name>#n`).
std::string baseOf(const std::string& name) { return name.substr(0, name.find_first_of(";#")); }

struct Member {
  std::string prefix;
  std::string feature;
  std::string part;
};

// The hole a face name says it belongs to: the prefix that names that hole, its feature and the part of it.
std::optional<Member> memberOf(const std::string& name) {
  static const std::regex pattern("(^|:)hole:([0-9]+):([^:;#|()]+):(wall|cboreFloor|cbore|csink|end|tip|start|extension)($|[;#])");
  std::smatch match;
  if (!std::regex_search(name, match, pattern)) {
    return std::nullopt;
  }
  // A face named after an edge of the hole, as a chamfer on its rim, is not a face of the hole.
  const auto start = static_cast<std::size_t>(match.position(0)) + match.length(1);
  if (name.substr(0, start).find('(') != std::string::npos) {
    return std::nullopt;
  }
  const auto partAt = static_cast<std::size_t>(match.position(4));
  return Member{name.substr(0, partAt), match.str(2), match.str(4)};
}

struct Face {
  std::uint32_t id = 0;
  std::string name;
  std::optional<Member> member;
  FaceGeometry geometry;
};

// A face of a hole along its axis: where it starts and ends, and its radius at both ends.
struct Piece {
  const Face* face = nullptr;
  double low = 0.0;
  double high = 0.0;
  double rLow = 0.0;
  double rHigh = 0.0;
  FaceGeometry::Kind kind() const { return face->geometry.kind; }
  double rMax() const { return std::max(rLow, rHigh); }
  double rMin() const { return std::min(rLow, rHigh); }
};

double coneRadius(const FaceGeometry& g, const Axis& axis, double t) {
  const double sense = dot(unit(g.direction), axis.direction);
  return g.radius + sense * (t - axis.along(g.point)) * std::tan(g.angle);
}

bool coaxial(const FaceGeometry& g, const Axis& axis) {
  if (g.kind == FaceGeometry::Kind::Sphere) {
    return axis.distance(g.point) < linear;
  }
  return parallel(g.direction, axis.direction) && axis.distance(g.point) < linear;
}

// Whether a bore told by its shape alone goes all the way round, unlike the inside of a blend.
bool goesRound(const kernel::Solid& solid, const std::vector<const Piece*>& bore, const Axis& axis, double r) {
  double area = 0.0;
  for (const Piece* piece : bore) {
    for (const std::uint32_t edge : solid.neighbours(EntityKind::Face, piece->face->id, EntityKind::Edge)) {
      // A degenerate edge has no geometry; it says nothing of the bore.
      std::optional<kernel::EdgeGeometry> g;
      try {
        g = solid.edgeGeometry(edge);
      } catch (const kernel::GeometryFault&) {
        throw;
      } catch (const std::exception&) {
        continue;
      }
      if (g->kind == kernel::EdgeGeometry::Kind::Circle && axis.distance(g->point) < linear &&
          std::abs(g->length - 2.0 * std::numbers::pi * g->radius) < 1e-6 * std::max(1.0, g->radius)) {
        return true;
      }
    }
    area += solid.faceGeometry(piece->face->id).area;
  }
  double high = bore.front()->high;
  double from = bore.front()->low;
  for (const Piece* piece : bore) {
    from = std::min(from, piece->low);
    high = std::max(high, piece->high);
  }
  return area > 0.9 * 2.0 * std::numbers::pi * r * (high - from);
}

std::string designationOf(const Json& thread) {
  std::string text = thread.value("callout", "");
  if (text.empty()) {
    const double major = thread.value("majorDiameter", 0.0);
    const double pitch = thread.value("pitch", 0.0);
    text = "M" + decimal(major, 3) + (pitch > 0.0 ? "x" + decimal(pitch, 3) : "");
  }
  std::string out;
  for (const char c : text) {
    // ISO 965-1 writes the pitch after a multiplication sign.
    out += c == 'x' || c == 'X' ? std::string("\xC3\x97") : std::string(1, c);
  }
  if (thread.value("handedness", "right") == "left") {
    out += " LH";
  }
  return out.substr(0, longestDesignation);
}

struct Body3 {
  const kernel::Solid* solid = nullptr;
  std::vector<Face> faces;
};

// The holes of one cluster of faces on an axis, appended to `holes`, and the segments of their threads.
void classify(const Body3& body, const Body& source, const Json& occurrence, const Axis& axis, std::vector<Piece> pieces, Json& holes, Json& threads,
              std::set<std::string>& threaded) {
  const kernel::Solid& solid = *body.solid;
  std::sort(pieces.begin(), pieces.end(), [](const Piece& a, const Piece& b) { return a.low < b.low; });
  // Split where solid material stands between two faces; a gap left by a slot or a cross bore is no gap.
  std::vector<std::vector<Piece>> intervals;
  double reach = -1e300;
  for (const Piece& piece : pieces) {
    const bool apart = !intervals.empty() && piece.low > reach + linear && solid.encloses(axis.at((reach + piece.low) / 2.0));
    if (intervals.empty() || apart) {
      intervals.emplace_back();
      reach = piece.high;
    }
    intervals.back().push_back(piece);
    reach = std::max(reach, piece.high);
  }
  for (const std::vector<Piece>& interval : intervals) {
    double rb = 1e300;
    for (const Piece& p : interval) {
      if (p.kind() == FaceGeometry::Kind::Cylinder) {
        rb = std::min(rb, p.face->geometry.radius);
      }
    }
    const Piece* namedWall = nullptr;
    for (const Piece& p : interval) {
      namedWall = p.face->member && p.face->member->part == "wall" ? &p : namedWall;
    }
    const bool tapered = rb > 1e299 && namedWall != nullptr && namedWall->kind() == FaceGeometry::Kind::Cone;
    if (rb > 1e299 && !tapered) {
      continue;
    }
    if (tapered) {
      rb = namedWall->rMax();
    }
    const double tol = linear * std::max(1.0, rb);
    std::vector<const Piece*> bore;
    for (const Piece& p : interval) {
      const bool isBore = tapered ? &p == namedWall : p.kind() == FaceGeometry::Kind::Cylinder && std::abs(p.face->geometry.radius - rb) <= tol;
      if (isBore) {
        bore.push_back(&p);
      }
    }
    double boreLow = 1e300;
    double boreHigh = -1e300;
    double low = 1e300;
    double high = -1e300;
    for (const Piece* p : bore) {
      boreLow = std::min(boreLow, p->low);
      boreHigh = std::max(boreHigh, p->high);
    }
    for (const Piece& p : interval) {
      low = std::min(low, p.low);
      high = std::max(high, p.high);
    }
    const Piece* named = nullptr;
    for (const Piece* p : bore) {
      named = named == nullptr && p->face->member ? p : named;
    }
    for (const Piece& p : interval) {
      named = named == nullptr && p.face->member ? &p : named;
    }
    if (named == nullptr && !goesRound(solid, bore, axis, rb)) {
      continue;
    }
    // A ray along the bore, half its radius off the axis, from each end outwards: no face met, the end is open.
    const V3 across = unit(cross(axis.direction, std::abs(axis.direction[0]) < 0.9 ? V3{1.0, 0.0, 0.0} : V3{0.0, 1.0, 0.0}));
    const V3 offset = scaled(across, 0.5 * rb);
    const bool openLow = solid.rayHits(plus(axis.at(boreLow + rayInset), offset), scaled(axis.direction, -1.0), 1e-7).empty();
    const bool openHigh = solid.rayHits(plus(axis.at(boreHigh - rayInset), offset), axis.direction, 1e-7).empty();
    std::vector<const Piece*> lowSide;
    std::vector<const Piece*> highSide;
    bool inner = false;
    for (const Piece& p : interval) {
      if (std::find(bore.begin(), bore.end(), &p) != bore.end()) {
        continue;
      }
      if (p.high <= boreLow + tol) {
        lowSide.push_back(&p);
      } else if (p.low >= boreHigh - tol) {
        highSide.push_back(&p);
      } else if (p.kind() != FaceGeometry::Kind::Torus) {
        inner = true;
      }
    }
    // A stage widens the hole: a counterbore or a countersink, on the side the hole is entered from.
    const auto stages = [&](const std::vector<const Piece*>& side) {
      return std::count_if(side.begin(), side.end(), [&](const Piece* p) {
        return (p->kind() == FaceGeometry::Kind::Cylinder || p->kind() == FaceGeometry::Kind::Cone) && p->rMax() > rb + tol;
      });
    };
    // A cone widening outwards from the bore: its narrow end on the bore, its wide end away from it.
    const auto widensOut = [&](const Piece* p) {
      const bool low = p->high <= boreLow + tol;
      const double inner = low ? p->rHigh : p->rLow;
      const double outer = low ? p->rLow : p->rHigh;
      return p->kind() == FaceGeometry::Kind::Cone && outer > rb + tol && std::abs(inner - rb) <= 1e-3 * std::max(1.0, rb);
    };
    // A chamfer: one such cone, nothing else wider on its side but blends.
    const auto chamferOf = [&](const std::vector<const Piece*>& side) -> const Piece* {
      const Piece* cone = nullptr;
      for (const Piece* p : side) {
        if (p->kind() == FaceGeometry::Kind::Torus) {
          continue;
        }
        if (!widensOut(p) || cone != nullptr) {
          return nullptr;
        }
        cone = p;
      }
      return cone;
    };
    std::vector<std::string> walls;
    walls.reserve(bore.size());
    for (const Piece* p : bore) {
      walls.push_back(baseOf(p->face->name));
    }
    const auto onWall = [&](const Json& entry) {
      const Json& carried = entry.value("faces", Json::array());
      return std::any_of(carried.begin(), carried.end(), [&](const Json& name) {
        return name.is_string() && std::find(walls.begin(), walls.end(), baseOf(name.get<std::string>())) != walls.end();
      });
    };
    // The way the hole was made, part of the part whatever its placement: the axis a Hole feature drilled
    // it along, else the start and end a Thread feature gave its internal thread.
    std::optional<double> drilled;
    for (const Json* list : {&source.drills, &source.threads}) {
      for (const Json& entry : *list) {
        if (drilled || !onWall(entry) || !entry.contains("start") || !entry.contains("end") || (list == &source.threads && !entry.value("internal", false))) {
          continue;
        }
        const double along = dot(minus(entry["end"].get<V3>(), entry["start"].get<V3>()), axis.direction);
        if (std::abs(along) > linear) {
          drilled = along;
        }
      }
    }
    // The side a hole feature's counterbore or countersink is on.
    const auto staged = [](const std::vector<const Piece*>& side) {
      return std::any_of(side.begin(), side.end(), [](const Piece* p) {
        return p->face->member && (p->face->member->part == "cbore" || p->face->member->part == "cboreFloor" || p->face->member->part == "csink");
      });
    };
    bool unsupported = inner || tapered;
    const bool through = openLow && openHigh;
    bool fromLow = false;
    if (through && drilled) {
      fromLow = *drilled > 0.0;
    } else if (through && staged(lowSide) != staged(highSide)) {
      fromLow = staged(lowSide);
    } else if (through && stages(lowSide) > 0 && stages(highSide) > 0) {
      // Widened at both ends, one of them by a chamfer only: that end is the exit. Chamfered at both, the
      // wider is the entry, else the wider angle, else the face named first: never where the part is placed.
      const Piece* lowChamfer = chamferOf(lowSide);
      const Piece* highChamfer = chamferOf(highSide);
      if (lowChamfer != nullptr && highChamfer != nullptr) {
        const double wider = lowChamfer->rMax() - highChamfer->rMax();
        const double angle = std::abs(lowChamfer->face->geometry.angle) - std::abs(highChamfer->face->geometry.angle);
        fromLow = std::abs(wider) > tol ? wider > 0.0 : std::abs(angle) > 1e-6 ? angle > 0.0 : lowChamfer->face->name < highChamfer->face->name;
      } else {
        fromLow = highChamfer != nullptr;
      }
    } else if (through) {
      fromLow = stages(lowSide) > 0;
    } else if (openLow != openHigh) {
      fromLow = openLow;
    } else {
      fromLow = stages(lowSide) > stages(highSide);
    }
    const std::vector<const Piece*>& entry = fromLow ? lowSide : highSide;
    const std::vector<const Piece*>& exit = fromLow ? highSide : lowSide;
    const Piece* exitChamfer = through && stages(exit) > 0 ? chamferOf(exit) : nullptr;
    unsupported = unsupported || (stages(exit) > 0 && exitChamfer == nullptr);
    const V3 into = fromLow ? axis.direction : scaled(axis.direction, -1.0);
    double surface = fromLow ? low : high;
    // ISO 129-1 measures from the surface the hole opens on: above an edge break the faces above do not
    // tell (a chamfer or blend whose surface is no cone or torus), a ray just outside the rim finds it.
    double reach = rb;
    for (const Piece* p : entry) {
      reach = std::max(reach, p->rMax());
    }
    const double lift = 2.0 * rb + 1.0;
    const V3 probe = plus(plus(axis.at(surface), scaled(into, -lift)), scaled(across, reach + std::max(0.5, 0.5 * reach)));
    if (const std::vector<double> hits = solid.rayHits(probe, into, 0.0); !hits.empty()) {
      const double shift = lift - hits.front();
      if (shift > 1e-9 && shift <= 0.5 * rb + 1e-9) {
        surface += fromLow ? -shift : shift;
      }
    }
    const auto depthTo = [&](double t) { return rounded(fromLow ? t - surface : surface - t); };
    Json hole = {{"occurrence", occurrence},
                 {"body", source.name},
                 {"faces", Json::array()},
                 {"opening", axis.at(surface)},
                 {"direction", into},
                 {"diameter", rounded(2.0 * rb)},
                 {"through", through},
                 {"internal", !openLow && !openHigh}};
    for (const Piece& p : interval) {
      hole["faces"].push_back(baseOf(p.face->name));
    }
    if (!through) {
      hole["depth"] = depthTo(fromLow ? boreHigh : boreLow);
    }
    double outer = rb;
    std::vector<const Piece*> cylinders;
    std::vector<const Piece*> cones;
    for (const Piece* p : entry) {
      if (p->kind() == FaceGeometry::Kind::Cylinder && p->rMax() > rb + tol) {
        cylinders.push_back(p);
      } else if (p->kind() == FaceGeometry::Kind::Cone && p->rMax() > rb + tol) {
        cones.push_back(p);
      } else if (p->kind() != FaceGeometry::Kind::Torus) {
        unsupported = true;
      }
    }
    if (cylinders.size() == 1 && cones.empty()) {
      const Piece* c = cylinders.front();
      hole["cbore"] = {{"diameter", rounded(2.0 * c->face->geometry.radius)}, {"depth", depthTo(fromLow ? c->high : c->low)}};
      outer = c->face->geometry.radius;
    } else if (cylinders.empty() && cones.size() == 1) {
      const Piece* c = cones.front();
      // The countersink runs down to the bore and widens outwards; anything else is another stage.
      unsupported = unsupported || !widensOut(c);
      hole["csink"] = {{"diameter", rounded(2.0 * c->rMax())}, {"angle", std::round(2.0 * std::abs(c->face->geometry.angle) * 180.0 / std::numbers::pi * 1e4) / 1e4}};
      outer = c->rMax();
    } else if (!cylinders.empty() || !cones.empty()) {
      unsupported = true;
    }
    if (exitChamfer != nullptr) {
      hole["exitChamfer"] = {{"diameter", rounded(2.0 * exitChamfer->rMax())},
                             {"angle", std::round(2.0 * std::abs(exitChamfer->face->geometry.angle) * 180.0 / std::numbers::pi * 1e4) / 1e4}};
    }
    if (unsupported) {
      hole.erase("cbore");
      hole.erase("csink");
      hole.erase("exitChamfer");
      hole["unsupported"] = tapered ? "tapered" : "combination";
    }
    for (const Json& thread : source.threads) {
      const Json& carried = thread.value("faces", Json::array());
      if (!onWall(thread) || !thread.value("internal", false) || unsupported) {
        continue;
      }
      const bool full = thread.value("full", false);
      const double boreLength = boreHigh - boreLow;
      Json described = {{"designation", designationOf(thread)}, {"through", full && through}};
      if (!(full && through)) {
        described["depth"] = rounded(full ? (through ? boreLength : hole["depth"].get<double>()) : thread.value("length", 0.0));
      }
      hole["thread"] = described;
      const double length = full ? boreLength : std::min(thread.value("length", boreLength), boreLength);
      threads.push_back({{"start", axis.at(fromLow ? boreLow : boreHigh)},
                         {"direction", into},
                         {"length", length},
                         {"major", thread.value("majorDiameter", 2.0 * rb)},
                         {"minor", thread.value("minorDiameter", 2.0 * rb)},
                         {"internal", true},
                         {"wall", walls.front()}});
      for (const Json& name : carried) {
        threaded.insert(baseOf(name.get<std::string>()));
      }
      break;
    }
    const std::string where = occurrence.dump() + "|" + source.name + "|";
    if (named != nullptr && named->face->member) {
      hole["member"] = where + named->face->member->prefix;
      hole["group"] = where + "hole:" + named->face->member->feature;
    } else {
      hole["member"] = where + "shape:" + walls.front();
      hole["group"] = hole["member"];
    }
    hole["outer"] = rounded(outer);
    holes.push_back(std::move(hole));
  }
}

// The sizes of a hole that make two holes the same.
std::string sameness(const Json& hole) {
  Json copy = hole;
  for (const char* key : {"center", "member", "group", "count", "axis", "outer", "opening", "direction", "faces", "occurrence", "body", "internal"}) {
    copy.erase(key);
  }
  return copy.dump();
}

Point flat(const V3& p, const kernel::ViewAxes& axes) { return {dot(p, axes.right), dot(p, axes.up)}; }

std::optional<std::size_t> bodyIndex(std::span<const Body> bodies, std::span<const Json> occurrences, const Json& path, const Json& name) {
  for (std::size_t index = 0; index < bodies.size(); ++index) {
    if (occurrences[index] == path && Json(bodies[index].name) == name) {
      return index;
    }
  }
  return std::nullopt;
}

// The hole laid in a view: its centre where its axis falls, and whether it runs along the view or across it.
Json inView(const Json& hole, const kernel::ViewAxes& axes) {
  Json out = hole;
  const V3 eye = cross(axes.up, axes.right);
  const double along = std::abs(dot(hole.at("direction").get<V3>(), eye));
  out["center"] = flat(hole.at("opening").get<V3>(), axes);
  out["axis"] = alongSight(along) ? "along" : acrossSight(along) ? "across" : "aslant";
  // Seen along its axis from the side it is not entered from, its entry is the far side (R).
  if (out["axis"] == "along" && dot(hole.at("direction").get<V3>(), eye) < 0.0) {
    out["farEntry"] = true;
  }
  return out;
}

// A hole of `holes` as a callout describes it in a view, as `holeAt` gives it; null, with `why`, for one it cannot.
Json laidHole(const Json& hole, const Json& holes, const kernel::ViewAxes& axes, std::string& why) {
  if (hole.contains("unsupported")) {
    why = hole["unsupported"] == "tapered" ? "a tapered hole is not supported by a hole callout"
                                           : "the hole combines counterbores, countersinks or steps that a hole callout does not support";
    return nullptr;
  }
  Json out = inView(hole, axes);
  if (out["axis"] == "aslant") {
    why = "a hole callout is made in a view along the axis of the hole or across it";
    return nullptr;
  }
  const std::string same = sameness(hole);
  int count = 0;
  for (const Json& other : holes) {
    count += other.at("group") == hole.at("group") && sameness(other) == same ? 1 : 0;
  }
  out["count"] = std::max(count, 1);
  return out;
}

}  // namespace

Json analyseHoles(std::span<const Body> bodies, std::span<const Json> occurrences) {
  Json holes = Json::array();
  Json threads = Json::array();
  for (std::size_t index = 0; index < bodies.size(); ++index) {
    const kernel::Solid& solid = bodies[index].solid;
    Body3 body{&solid, {}};
    const std::vector<std::string> names = solid.faceNames();
    body.faces.reserve(names.size());
    for (std::size_t k = 0; k < names.size(); ++k) {
      Face face{static_cast<std::uint32_t>(k) + 1, names[k], memberOf(names[k]), {}};
      try {
        face.geometry = solid.faceGeometry(face.id, false);
      } catch (const kernel::GeometryFault&) {
        throw;
      } catch (const std::exception&) {
        continue;
      }
      body.faces.push_back(std::move(face));
    }
    // Clusters of faces on one axis: inward cylinders found them, the bore of a tapered hole too.
    std::vector<std::pair<Axis, std::vector<const Face*>>> clusters;
    const auto clusterOf = [&](const FaceGeometry& g) -> std::vector<const Face*>* {
      for (auto& [axis, faces] : clusters) {
        if (coaxial(g, axis)) {
          return &faces;
        }
      }
      return nullptr;
    };
    for (const Face& face : body.faces) {
      const FaceGeometry& g = face.geometry;
      const bool seeds = g.inward && (g.kind == FaceGeometry::Kind::Cylinder ||
                                      (g.kind == FaceGeometry::Kind::Cone && face.member && face.member->part == "wall"));
      if (!seeds) {
        continue;
      }
      if (auto* faces = clusterOf(g)) {
        faces->push_back(&face);
      } else {
        clusters.push_back({Axis{g.point, canonical(g.direction)}, {&face}});
      }
    }
    for (const Face& face : body.faces) {
      const FaceGeometry& g = face.geometry;
      const bool joins = (g.kind == FaceGeometry::Kind::Cone && g.inward && !(face.member && face.member->part == "wall")) ||
                         (g.kind == FaceGeometry::Kind::Sphere && g.inward) || g.kind == FaceGeometry::Kind::Torus;
      if (!joins) {
        continue;
      }
      if (auto* faces = clusterOf(g)) {
        // A torus joins only as a blend on the rim of a face of the hole, never one round a boss on the same axis.
        if (g.kind == FaceGeometry::Kind::Torus) {
          const std::vector<std::uint32_t> next = solid.neighbours(EntityKind::Face, face.id, EntityKind::Face);
          const bool touches = std::any_of(faces->begin(), faces->end(), [&](const Face* f) {
            return f->geometry.kind != FaceGeometry::Kind::Torus && std::find(next.begin(), next.end(), f->id) != next.end();
          });
          if (!touches) {
            continue;
          }
        }
        faces->push_back(&face);
      }
    }
    std::set<std::string> threaded;
    for (auto& [axis, faces] : clusters) {
      std::vector<Piece> pieces;
      for (const Face* f : faces) {
        Piece piece;
        piece.face = f;
        try {
          const auto extent = solid.faceExtentAlong(f->id, axis.point, axis.direction);
          piece.low = extent[0];
          piece.high = extent[1];
        } catch (const kernel::GeometryFault&) {
          throw;
        } catch (const std::exception&) {
          continue;
        }
        if (f->geometry.kind == FaceGeometry::Kind::Cylinder) {
          piece.rLow = piece.rHigh = f->geometry.radius;
        } else if (f->geometry.kind == FaceGeometry::Kind::Cone) {
          piece.rLow = coneRadius(f->geometry, axis, piece.low);
          piece.rHigh = coneRadius(f->geometry, axis, piece.high);
        }
        pieces.push_back(piece);
      }
      classify(body, bodies[index], occurrences[index], axis, std::move(pieces), holes, threads, threaded);
    }
    // The threads on no hole, on shafts.
    for (const Json& thread : bodies[index].threads) {
      if (thread.value("internal", false) || thread.value("faces", Json::array()).empty()) {
        continue;
      }
      const std::string wall = baseOf(thread["faces"][0].get<std::string>());
      if (threaded.contains(wall)) {
        continue;
      }
      // The face may be cut in pieces, by a relief groove: the thread runs along all of them.
      const Face* first = nullptr;
      std::array<double, 2> extent{1e300, -1e300};
      std::optional<Axis> axis;
      for (const Face& face : body.faces) {
        if (baseOf(face.name) != wall || face.geometry.kind != FaceGeometry::Kind::Cylinder) {
          continue;
        }
        if (first == nullptr) {
          first = &face;
          axis = Axis{face.geometry.point, canonical(face.geometry.direction)};
        }
        const auto one = solid.faceExtentAlong(face.id, axis->point, axis->direction);
        extent = {std::min(extent[0], one[0]), std::max(extent[1], one[1])};
      }
      if (first == nullptr) {
        continue;
      }
      const double whole = extent[1] - extent[0];
      double from = extent[0];
      double to = extent[0] + (thread.value("full", false) ? whole : std::min(thread.value("length", whole), whole));
      // From the start and end its feature placed, clamped to the face as it is now (trimmed by a later
      // feature); a body moved since leaves them off the axis, and the thread runs from the lower end.
      const double tol = linear * std::max(1.0, first->geometry.radius);
      if (thread.contains("start") && thread.contains("end") && axis->distance(thread["start"].get<V3>()) < tol && axis->distance(thread["end"].get<V3>()) < tol) {
        from = std::clamp(axis->along(thread["start"].get<V3>()), extent[0], extent[1]);
        to = std::clamp(axis->along(thread["end"].get<V3>()), extent[0], extent[1]);
      }
      if (std::abs(to - from) <= tol) {
        continue;
      }
      threads.push_back({{"start", axis->at(from)},
                         {"direction", to > from ? axis->direction : scaled(axis->direction, -1.0)},
                         {"length", std::abs(to - from)},
                         {"major", thread.value("majorDiameter", 2.0 * first->geometry.radius)},
                         {"minor", thread.value("minorDiameter", 2.0 * first->geometry.radius)},
                         {"internal", false},
                         {"wall", wall}});
    }
  }
  return {{"holes", holes}, {"threads", threads}};
}

Json holeAt(const Json& analysis, std::span<const Body> bodies, std::span<const Json> occurrences, std::span<const Body> seen,
            std::span<const Json> seenOccurrences, const Json& source, const kernel::ViewAxes& axes) {
  const bool silhouette = source.is_object() && source.contains("silhouette");
  const Json& named = silhouette ? source["silhouette"].at("face") : source;
  const Json path = named.contains("occurrence") ? named["occurrence"] : Json::array();
  const Json& ref = named.contains("occurrence") ? named.at("ref") : named;
  if (!ref.is_object() || !ref.contains("name") || !ref["name"].is_string() || !ref.contains("body")) {
    throw std::invalid_argument("a hole is picked by a curve of a view, as drawingView.curves names it");
  }
  if (!bodyIndex(bodies, occurrences, path, ref["body"])) {
    throw std::invalid_argument("the curve picked is not in the view");
  }
  std::vector<std::string> around;
  if (silhouette) {
    around.push_back(baseOf(ref["name"].get<std::string>()));
  } else {
    const bool cut = !seen.empty();
    const std::span<const Body> on = cut ? seen : bodies;
    const auto picked = bodyIndex(on, cut ? seenOccurrences : occurrences, path, ref["body"]);
    const auto edge = picked ? on[*picked].solid.edgeByName(ref["name"].get<std::string>()) : std::nullopt;
    if (!picked || !edge) {
      throw std::invalid_argument("the edge picked is not in the view");
    }
    const std::vector<std::string> pickedNames = on[*picked].solid.faceNames();
    for (const std::uint32_t face : on[*picked].solid.neighbours(EntityKind::Edge, *edge, EntityKind::Face)) {
      around.push_back(baseOf(pickedNames[face - 1]));
    }
  }
  const Json& holes = analysis.at("holes");
  for (const std::string& name : around) {
    for (const Json& hole : holes) {
      if (hole.at("occurrence") != path || hole.at("body") != ref["body"]) {
        continue;
      }
      const Json& faces = hole.at("faces");
      if (std::find(faces.begin(), faces.end(), Json(name)) == faces.end()) {
        continue;
      }
      std::string why;
      Json out = laidHole(hole, holes, axes, why);
      if (out.is_null()) {
        throw std::invalid_argument(why);
      }
      return out;
    }
  }
  throw std::invalid_argument("the curve picked is not the edge or outline of a cylindrical hole");
}

Json holeOfFace(const Json& analysis, const std::string& body, const std::string& face) {
  const std::string name = baseOf(face);
  const Json& holes = analysis.at("holes");
  for (const Json& hole : holes) {
    const Json& faces = hole.at("faces");
    if (hole.at("occurrence") != Json::array() || hole.at("body") != body || std::find(faces.begin(), faces.end(), Json(name)) == faces.end()) {
      continue;
    }
    if (hole.contains("unsupported")) {
      throw std::invalid_argument(hole["unsupported"] == "tapered" ? "a tapered hole is not supported by a hole callout"
                                                                    : "the hole combines counterbores, countersinks or steps that a hole callout does not support");
    }
    Json out = hole;
    const std::string same = sameness(hole);
    int count = 0;
    for (const Json& other : holes) {
      count += other.at("group") == hole.at("group") && sameness(other) == same ? 1 : 0;
    }
    out["count"] = std::max(count, 1);
    return out;
  }
  throw std::invalid_argument("the face selected is not the face of a cylindrical hole");
}

HoleCurves::HoleCurves(const Json& analysis, std::span<const Body> bodies, std::span<const Json> occurrences, std::span<const Body> seen,
                       std::span<const Json> seenOccurrences, const kernel::ViewAxes& axes)
    : analysis_(analysis), bodies_(bodies), occurrences_(occurrences), seen_(seen), seenOccurrences_(seenOccurrences), axes_(axes) {
  for (const Json& hole : analysis.at("holes")) {
    if (!hole.contains("unsupported")) {
      holed_.emplace(hole.at("occurrence").dump(), hole.at("body").dump());
    }
  }
}

Json HoleCurves::at(const Json& source) {
  if (holed_.empty() || !source.is_object()) {
    return nullptr;
  }
  const bool silhouette = source.contains("silhouette");
  if (silhouette && (!source["silhouette"].is_object() || !source["silhouette"].contains("face"))) {
    return nullptr;
  }
  const Json& named = silhouette ? source["silhouette"]["face"] : source;
  const Json path = named.contains("occurrence") ? named["occurrence"] : Json::array();
  const Json* ref = named.contains("occurrence") ? (named.contains("ref") ? &named["ref"] : nullptr) : &named;
  if (ref == nullptr || !ref->is_object() || !ref->contains("name") || !(*ref)["name"].is_string() || !ref->contains("body")) {
    return nullptr;
  }
  const std::pair<std::string, std::string> key{path.dump(), (*ref)["body"].dump()};
  if (!holed_.contains(key) || !bodyIndex(bodies_, occurrences_, path, (*ref)["body"])) {
    return nullptr;
  }
  const std::string name = (*ref)["name"].get<std::string>();
  std::vector<std::string> around;
  if (silhouette) {
    around.push_back(baseOf(name));
  } else {
    auto known = edgeFaces_.find(key);
    if (known == edgeFaces_.end()) {
      EdgeFaces faces;
      const bool cut = !seen_.empty();
      const std::span<const Body> on = cut ? seen_ : bodies_;
      if (const auto picked = bodyIndex(on, cut ? seenOccurrences_ : occurrences_, path, (*ref)["body"])) {
        const kernel::Solid& solid = on[*picked].solid;
        faces.solid = &solid;
        const std::vector<std::string> faceNames = solid.faceNames();
        const std::vector<std::string> edgeNames = solid.edgeNames();
        for (std::size_t edge = 0; edge < edgeNames.size(); ++edge) {
          std::vector<std::string>& bounded = faces.edges[edgeNames[edge]];
          for (const std::uint32_t face : solid.neighbours(EntityKind::Edge, static_cast<std::uint32_t>(edge + 1), EntityKind::Face)) {
            bounded.push_back(baseOf(faceNames[face - 1]));
          }
        }
      }
      known = edgeFaces_.emplace(key, std::move(faces)).first;
    }
    const auto edge = known->second.edges.find(name);
    const auto qualified = edge == known->second.edges.end() && known->second.solid != nullptr ? known->second.solid->edgeByName(name) : std::nullopt;
    if (edge != known->second.edges.end()) {
      around = edge->second;
    } else if (qualified) {
      // A name qualified past its canonical form, which the map does not hold: rare, asked of the solid.
      const std::vector<std::string> faceNames = known->second.solid->faceNames();
      for (const std::uint32_t face : known->second.solid->neighbours(EntityKind::Edge, *qualified, EntityKind::Face)) {
        around.push_back(baseOf(faceNames[face - 1]));
      }
    } else {
      return nullptr;
    }
  }
  const Json& holes = analysis_.at("holes");
  for (const std::string& face : around) {
    for (const Json& hole : holes) {
      if (hole.at("occurrence") != path || hole.at("body") != (*ref)["body"]) {
        continue;
      }
      const Json& faces = hole.at("faces");
      if (std::find(faces.begin(), faces.end(), Json(face)) == faces.end()) {
        continue;
      }
      std::string why;
      return laidHole(hole, holes, axes_, why);
    }
  }
  return nullptr;
}

Json holesAlong(const Json& analysis, const kernel::ViewAxes& axes, const Json& circle) {
  const V3 eye = cross(axes.up, axes.right);
  Json out = Json::array();
  for (const Json& hole : analysis.at("holes")) {
    if (hole.value("internal", false)) {
      continue;
    }
    const bool facing = dot(hole.at("direction").get<V3>(), eye) > 0.0;
    Json laid = inView(hole, axes);
    if (laid["axis"] != "along" || (!hole.at("through").get<bool>() && !facing)) {
      continue;
    }
    if (circle.is_object() && !withinBoundary(circle, laid["center"].get<Point>())) {
      continue;
    }
    out.push_back(std::move(laid));
  }
  return out;
}

Json threadItems(const Json& analysis, const kernel::ViewAxes& axes, const Frame& frame, const Json* detail,
                 const std::function<bool(const std::string&, const std::array<double, 3>&)>& cut, bool hidden, double thick, double thin) {
  using display::Item;
  using display::Layer;
  const V3 eye = cross(axes.up, axes.right);
  // Laid out in the view as its projected curves are, so that a detail clips them and the breaks cut and move them.
  Json curves = Json::array();
  for (const Json& thread : analysis.at("threads")) {
    const V3 start = thread.at("start").get<V3>();
    const V3 d = thread.at("direction").get<V3>();
    const double length = thread.at("length").get<double>();
    const bool internal = thread.at("internal").get<bool>();
    // ISO 6410: the root is thin, the crest the edge or outline the view already draws.
    const double root = 0.5 * (internal ? thread.at("major").get<double>() : thread.at("minor").get<double>());
    const double crest = 0.5 * (internal ? thread.at("minor").get<double>() : thread.at("major").get<double>());
    const double along = dot(d, eye);
    if (alongSight(along)) {
      // An internal thread is seen from the side it opens on; an external one from either end.
      if (internal && along < 0.0) {
        continue;
      }
      const Point c = flat(start, axes);
      curves.push_back({{"type", "circle"},
                        {"center", c},
                        {"radius", root},
                        {"startAngle", 90.0},
                        {"endAngle", 360.0},
                        {"start", Point{c[0], c[1] + root}},
                        {"end", Point{c[0] + root, c[1]}},
                        {"length", 1.5 * std::numbers::pi * root}});
      continue;
    }
    if (!acrossSight(along)) {
      continue;
    }
    const V3 side = unit(cross(d, eye));
    const V3 end = plus(start, scaled(d, length));
    const auto stroke = [&](const V3& a, const V3& b, bool heavy, bool dashed) {
      const Point p = flat(a, axes);
      const Point q = flat(b, axes);
      curves.push_back({{"type", "line"}, {"start", p}, {"end", q}, {"length", std::hypot(q[0] - p[0], q[1] - p[1])}, {"thick", heavy && !dashed}, {"dashed", dashed}});
    };
    // Each root line asked apart; the end of the full thread, across from root to root over the crest,
    // is one stroke when both sides agree, else a half on each side.
    std::array<std::optional<bool>, 2> sides;
    for (const std::size_t k : {0U, 1U}) {
      const double s = k == 0 ? -1.0 : 1.0;
      const V3 from = plus(start, scaled(side, s * root));
      const V3 to = plus(end, scaled(side, s * root));
      const bool dashed = internal && !cut(thread.at("wall").get<std::string>(), scaled(plus(from, to), 0.5));
      if (dashed && !hidden) {
        continue;
      }
      sides.at(k) = dashed;
      stroke(from, to, false, dashed);
    }
    const double reach = std::max(root, crest);
    if (sides[0] && sides[1] && *sides[0] == *sides[1]) {
      stroke(plus(end, scaled(side, -reach)), plus(end, scaled(side, reach)), true, *sides[0]);
    } else {
      for (const std::size_t k : {0U, 1U}) {
        if (sides.at(k)) {
          stroke(end, plus(end, scaled(side, (k == 0 ? -1.0 : 1.0) * reach)), true, *sides.at(k));
        }
      }
    }
  }
  Json projection = {{"curves", {{"threads", std::move(curves)}}}, {"bounds", {{"min", Point{0.0, 0.0}}, {"max", Point{0.0, 0.0}}}}};
  if (detail != nullptr) {
    projection = clipDetail(projection, *detail);
  }
  const Json laid = onSheet(breakProjection(projection, frame), frame);
  display::List list;
  for (const Json& curve : laid.at("curves").at("threads")) {
    if (curve.at("type") == "circle") {
      Item arc = display::circle(Layer::Visible, thin, curve.at("center").get<Point>(), curve.at("radius").get<double>());
      arc.startAngle = curve.at("startAngle").get<double>();
      arc.endAngle = curve.at("endAngle").get<double>();
      list.items.push_back(arc);
      continue;
    }
    const bool dashed = curve.at("dashed").get<bool>();
    Item item = display::line(dashed ? Layer::Hidden : Layer::Visible, curve.at("thick").get<bool>() ? thick : thin, curve.at("start").get<Point>(),
                              curve.at("end").get<Point>());
    item.style = dashed ? Item::LineStyle::Dashed : Item::LineStyle::Continuous;
    list.items.push_back(item);
  }
  return display::toJson(list).at("items");
}

}  // namespace model::drawing
