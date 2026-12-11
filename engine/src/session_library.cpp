// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "protocol/session.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdio>
#include <functional>
#include <limits>
#include <numbers>
#include <optional>
#include <span>
#include <string>
#include <utility>
#include <vector>

#include "kernel/drawing.hpp"
#include "kernel/solid.hpp"
#include "protocol/wire.hpp"
#include "assembly.hpp"
#include "assembly_internal.hpp"
#include "fastener_tables.hpp"
#include "session_parts.hpp"
#include "standards.hpp"

namespace protocol {

using model::Json;
using library::FastenerSize;
using library::FastenerTable;

namespace {

using Vec3 = std::array<double, 3>;
using model::assembly::cross;
using model::assembly::dot;
using model::assembly::unit;
using model::assembly::operator+;
using model::assembly::operator-;
using model::assembly::operator*;

constexpr const char* libraryFolder = "Standard Parts";

std::string number(double value) {
  std::array<char, 32> text{};
  std::snprintf(text.data(), text.size(), "%.10g", value);
  return text.data();
}

std::vector<std::string> columnsOf(const FastenerTable& table) {
  if (table.kind == "socket") return {"d", "P", "dk", "k", "s", "t", "b", "lt", "L"};
  if (table.kind == "countersunk") return {"d", "P", "dk", "dkmin", "k", "s", "t", "b", "lt", "L"};
  if (table.kind == "hexScrew") return {"d", "P", "s", "k", "L"};
  if (table.kind == "hexBolt") return {"d", "P", "s", "k", "b", "L"};
  if (table.kind == "nut") return {"d", "P", "s", "m"};
  if (table.kind == "washer") return {"d", "d1", "d2", "h"};
  return {"d", "L"};
}

bool hasLength(const FastenerTable& table) { return table.kind != "nut" && table.kind != "washer"; }

// How far the thread runs from the tip of a screw of that length.
double threadOf(const FastenerTable& table, const FastenerSize& size, double length) {
  if (table.kind == "socket") return length <= size.values.at("lf") + 1e-9 ? length - 3.0 * size.values.at("P") : size.values.at("b");
  if (table.kind == "hexBolt") return std::min(length, size.values.at(length <= 125.0 ? "b125" : "b200"));
  if (table.kind == "countersunk") return std::min(length - size.values.at("k"), size.values.at("b"));
  return length;
}

double valueOf(const FastenerTable& table, const FastenerSize& size, double length, const std::string& column) {
  if (column == "L") return length;
  if (column == "lt") return threadOf(table, size, length);
  if (column == "b" && table.kind == "hexBolt") return size.values.at(length <= 125.0 ? "b125" : "b200");
  return size.values.at(column);
}

// "M6" for a screw, a nut or a washer (whose designation drops the M), "6" for a pin.
std::string memberName(const FastenerTable& table, const FastenerSize& size, double length) {
  if (table.kind == "washer") return table.standard + " " + (size.size.starts_with("M") ? size.size.substr(1) : size.size);
  if (!hasLength(table)) return table.standard + " " + size.size;
  return table.standard + " " + size.size + "x" + number(length);
}

std::string describe(const FastenerTable& table, const FastenerSize& size, double length) {
  return table.title + " " + size.size + (hasLength(table) ? " x " + number(length) : std::string());
}

const FastenerTable& tableOf(const std::string& standard) {
  for (const FastenerTable& table : library::fastenerTables()) {
    if (table.standard == standard) return table;
  }
  throw ProtocolError("the library has no standard " + standard);
}

const FastenerSize& sizeOf(const FastenerTable& table, const std::string& size) {
  for (const FastenerSize& each : table.sizes) {
    if (each.size == size) return each;
  }
  throw ProtocolError(table.standard + " has no size " + size);
}

// The row the template is drawn with: M6 when the table has it, a middle length.
std::pair<const FastenerSize*, double> baseOf(const FastenerTable& table) {
  const FastenerSize* base = &table.sizes.front();
  for (const FastenerSize& size : table.sizes) {
    base = size.size == "M6" || size.size == "6" ? &size : base;
  }
  const double length = hasLength(table) && !base->lengths.empty() ? base->lengths[base->lengths.size() / 2] : 0.0;
  return {base, length};
}

std::string templateIdentity(const std::string& standard) {
  return kernel::hashOf("monge3d library template " + standard) + kernel::hashOf(standard + " monge3d library");
}

Json pointEntity(std::uint32_t id, double x, double y) { return {{"id", id}, {"type", "point"}, {"x", x}, {"y", y}}; }

// A regular hexagon across flats `across`, centred on the origin of XY, two sides parallel to y. Its first
// corner lies on the x axis at the circumradius and each other one is the previous turned by 60 degrees, so
// that every size scales the same figure: twelve freedoms, twelve equations.
Json hexagon(const std::string& across, double value) {
  Json sketch = {{"plane", {{"type", "datum"}, {"name", "XY"}}}, {"entities", Json::array()}, {"constraints", Json::array()}};
  const double radius = value * std::numbers::inv_sqrt3;
  for (std::uint32_t k = 0; k < 6; ++k) {
    const double angle = std::numbers::pi / 3.0 * k;
    sketch["entities"].push_back(pointEntity(k + 1, radius * std::cos(angle), radius * std::sin(angle)));
  }
  for (std::uint32_t k = 0; k < 6; ++k) {
    sketch["entities"].push_back({{"id", 11 + k}, {"type", "line"}, {"p1", k + 1}, {"p2", (k + 1) % 6 + 1}});
  }
  Json& constraints = sketch["constraints"];
  constraints.push_back({{"id", 1}, {"type", "pointOnLine"}, {"refs", {1, 4294967294U}}});
  constraints.push_back({{"id", 2}, {"type", "distance"}, {"refs", {0, 1}}, {"value", "(" + across + ")/sqrt(3)"}});
  for (std::uint32_t k = 1; k < 6; ++k) {
    constraints.push_back({{"id", 2 + k}, {"type", "rotated"}, {"refs", {k, k + 1, 0}}, {"value", 60}});
  }
  return sketch;
}

Json zAxis() { return {{"type", "datum"}, {"name", "Z"}}; }

Json cylinder(const std::string& diameter, const std::string& height, const std::string& base, const char* boolean) {
  return {{"axis", zAxis()}, {"point", {0, 0, base}}, {"diameter", diameter}, {"height", height}, {"boolean", boolean}};
}

Json wall(std::uint32_t feature) { return {{"type", "face"}, {"name", "cylinder:" + std::to_string(feature) + ":wall"}}; }

// The face of each library part that sits on the axis of its hole, by kind.
std::string boreOf(const FastenerTable& table) {
  if (table.kind == "socket" || table.kind == "countersunk") return "cylinder:2:wall";
  if (table.kind == "hexScrew" || table.kind == "hexBolt") return "cylinder:3:wall";
  if (table.kind == "nut") return "cylinder:3:wall";
  if (table.kind == "washer") return "cylinder:2:wall";
  return "cylinder:1:wall";
}

// Every part has its axis on Z and its bearing face on XY: a head above it, a shank, a washer and a nut below.
// A countersunk head bears by its cone and has its top face on XY instead, the cone and shank below.
model::Document templateOf(const FastenerTable& table) {
  const auto [base, length] = baseOf(table);
  model::Document part;
  part.setName(table.standard, false);
  const std::vector<std::string> columns = columnsOf(table);
  for (const std::string& column : columns) {
    part.addExpression({column, number(valueOf(table, *base, length, column)), "length"});
  }
  if (table.kind == "socket") {
    part.add("cylinder", cylinder("dk", "k", "0", "none"));
    part.add("cylinder", cylinder("d", "L", "-L", "unite"));
    part.add("sketch", hexagon("s", base->values.at("s")));
    part.add("extrude", {{"sketch", 3}, {"start", "k-t"}, {"end", "k+1"}, {"boolean", "subtract"}});
    part.add("thread", {{"face", wall(2)}, {"length", "lt"}});
  } else if (table.kind == "countersunk") {
    part.add("cone", {{"axis", zAxis()}, {"point", {0, 0, "-k"}}, {"baseDiameter", "d"}, {"topDiameter", "dk"}, {"height", "k"}, {"boolean", "none"}});
    part.add("cylinder", cylinder("d", "L-k", "-L", "unite"));
    part.add("sketch", hexagon("s", base->values.at("s")));
    part.add("extrude", {{"sketch", 3}, {"start", "-t"}, {"end", 1}, {"boolean", "subtract"}});
    part.add("thread", {{"face", wall(2)}, {"length", "lt"}});
  } else if (table.kind == "hexScrew" || table.kind == "hexBolt") {
    part.add("sketch", hexagon("s", base->values.at("s")));
    part.add("extrude", {{"sketch", 1}, {"start", 0}, {"end", "k"}});
    part.add("cylinder", cylinder("d", "L", "-L", "unite"));
    part.add("thread", table.kind == "hexBolt" ? Json{{"face", wall(3)}, {"length", "min(L, b)"}} : Json{{"face", wall(3)}});
  } else if (table.kind == "nut") {
    part.add("sketch", hexagon("s", base->values.at("s")));
    part.add("extrude", {{"sketch", 1}, {"start", "-m"}, {"end", 0}});
    part.add("cylinder", cylinder("d", "m+2", "-m-1", "subtract"));
    part.add("thread", {{"face", wall(3)}, {"majorDiameter", "d"}, {"pitch", "P"}});
  } else if (table.kind == "washer") {
    part.add("cylinder", cylinder("d2", "h", "-h", "none"));
    part.add("cylinder", cylinder("d1", "h+2", "-h-1", "subtract"));
  } else {
    part.add("cylinder", cylinder("d", "L", "-L", "none"));
  }
  Json rows = Json::array();
  for (const FastenerSize& size : table.sizes) {
    for (const double each : hasLength(table) ? size.lengths : std::vector<double>{0.0}) {
      Json values = Json::array();
      for (const std::string& column : columns) {
        values.push_back(number(valueOf(table, size, each, column)));
      }
      rows.push_back({{"name", memberName(table, size, each)}, {"description", describe(table, size, each)}, {"values", std::move(values)}});
    }
  }
  part.setFamily({{"columns", columns}, {"rows", std::move(rows)}, {"folder", libraryFolder}});
  model::Document fresh = model::Document::load(part.save());
  fresh.setIdentity(templateIdentity(table.standard));
  fresh.setName(table.standard, false);
  return fresh;
}

Json catalogOf(const FastenerTable& table) {
  Json members = Json::array();
  const std::vector<std::string> columns = columnsOf(table);
  for (const FastenerSize& size : table.sizes) {
    for (const double each : hasLength(table) ? size.lengths : std::vector<double>{0.0}) {
      Json values = Json::object();
      for (const std::string& column : columns) {
        values[column] = valueOf(table, size, each, column);
      }
      members.push_back({{"name", memberName(table, size, each)},
                         {"description", describe(table, size, each)},
                         {"size", size.size},
                         {"d", size.values.at("d")},
                         {"length", hasLength(table) ? Json(each) : Json()},
                         {"values", std::move(values)}});
    }
  }
  return {{"standard", table.standard}, {"template", templateIdentity(table.standard)}, {"category", table.category}, {"title", table.title}, {"source", table.source}, {"columns", columns}, {"members", std::move(members)}};
}

const FastenerTable* tableOfKind(const char* kind) {
  for (const FastenerTable& table : library::fastenerTables()) {
    if (table.kind == kind) return &table;
  }
  return nullptr;
}

const FastenerSize* sameSize(const FastenerTable* table, const std::string& size) {
  if (table == nullptr) return nullptr;
  for (const FastenerSize& each : table->sizes) {
    if (each.size == size) return &each;
  }
  return nullptr;
}

// A part the library made: a fastener already inserted is not material of the stack it goes through.
bool isLibraryPart(const model::Document& part) {
  const std::string identity = part.member().is_object() ? part.member().value("template", std::string()) : part.identity();
  for (const FastenerTable& table : library::fastenerTables()) {
    if (templateIdentity(table.standard) == identity) return true;
  }
  return false;
}

bool isScrew(const FastenerTable& table) {
  return table.kind == "socket" || table.kind == "countersunk" || table.kind == "hexScrew" || table.kind == "hexBolt";
}

// The material the hole runs through, along its axis: stretches of every occurrence that touch one another.
struct Stack {
  Vec3 point{};
  Vec3 direction{};
  double diameter = 0.0;
  double low = 0.0;
  double high = 0.0;
  // Where the head and the tail sit, as points of the occurrences that hold them.
  Json headPath = Json::array();
  Vec3 headLocal{};
  Json tailPath = Json::array();
  Vec3 tailLocal{};
  // "through" takes a washer and a nut on the far side; "blind" and "threaded" the screw alone, which enters
  // the part of the hole past `entry` and stops at `reach`, both from the face under the head.
  std::string hole = "through";
  std::optional<double> major;
  double entry = 0.0;
  double reach = 0.0;
  // A 90 degree countersink at the head's end: its diameter on the face, and the axis towards the head in the
  // head's occurrence.
  std::optional<double> countersink;
  Vec3 headAxisLocal{};
};

// How far the top of a countersunk head stands out of the face, cone on cone: proud when positive.
double seatOf(const FastenerTable& screw, const FastenerSize& size, const Stack& stack) {
  return screw.kind == "countersunk" && stack.countersink ? (size.values.at("dk") - *stack.countersink) / 2.0 : 0.0;
}

// ISO 273, fine series.
double clearanceOf(double diameter) {
  for (const model::standards::MetricSize& size : model::standards::metricSizes()) {
    if (std::abs(size.diameter - diameter) < 1e-9) return size.clearance[0];
  }
  return std::numeric_limits<double>::infinity();
}

struct Proposal {
  std::vector<std::string> sizes;
  std::string size;
  std::vector<double> lengths;
  double length = 0.0;
};

Proposal propose(const FastenerTable& screw, const Stack& stack, const std::string& asked, bool washer, bool nut) {
  Proposal made;
  for (const FastenerSize& size : screw.sizes) {
    const double d = size.values.at("d");
    if (stack.major ? std::abs(d - *stack.major) < 1e-6 : clearanceOf(d) <= stack.diameter + 1e-6) {
      made.sizes.push_back(size.size);
    }
  }
  if (made.sizes.empty()) {
    throw ProtocolError(stack.major ? screw.standard + " has no size M" + number(*stack.major) : "the hole is too tight for " + screw.standard);
  }
  made.size = std::find(made.sizes.begin(), made.sizes.end(), asked) != made.sizes.end() ? asked : made.sizes.back();
  const FastenerSize& size = sizeOf(screw, made.size);
  made.lengths = size.lengths;
  // The length of a countersunk screw runs from the top of its head.
  const double seat = seatOf(screw, size, stack);
  if (stack.hole != "through") {
    for (const double each : made.lengths) {
      if (each - seat > stack.entry + 1e-6 && each - seat <= stack.reach + 1e-6) made.length = each;
    }
    if (made.length == 0.0) {
      throw ProtocolError("no length of " + screw.standard + " " + made.size + " fits the hole");
    }
    return made;
  }
  // Two pitches out of the nut.
  double needed = stack.high - stack.low + seat;
  if (const FastenerSize* plain = sameSize(tableOfKind("washer"), made.size); washer && plain != nullptr) {
    needed += plain->values.at("h");
  }
  if (const FastenerSize* held = sameSize(tableOfKind("nut"), made.size); nut && held != nullptr) {
    needed += held->values.at("m") + 2.0 * held->values.at("P");
  }
  made.length = made.lengths.back();
  for (const double each : made.lengths) {
    if (each >= needed - 1e-9) {
      made.length = each;
      break;
    }
  }
  return made;
}

}  // namespace

std::uint32_t Session::libraryTemplate(const std::string& identity) {
  for (const FastenerTable& table : library::fastenerTables()) {
    if (templateIdentity(table.standard) != identity || table.sizes.empty()) {
      continue;
    }
    for (const auto& [open, document] : documents_) {
      if (document.identity() == identity) return open;
    }
    const std::uint32_t id = adopt(templateOf(table));
    savedAt_[id] = revisions_[id];
    return id;
  }
  return 0;
}

std::optional<Json> Session::callLibrary(const std::string& method, const Json& params) {
  if (!method.starts_with("library.")) {
    return std::nullopt;
  }
  if (method == "library.catalog") {
    Json standards = Json::array();
    for (const FastenerTable& table : library::fastenerTables()) {
      if (!table.sizes.empty()) standards.push_back(catalogOf(table));
    }
    return Json{{"standards", std::move(standards)}};
  }
  // The member open and current, made from its template's row otherwise, with the files to write.
  const auto memberOf = [&](const std::string& standard, const std::string& name, Json& files) -> std::pair<std::uint32_t, bool> {
    const FastenerTable& table = tableOf(standard);
    const std::uint32_t source = libraryTemplate(templateIdentity(table.standard));
    if (source == 0) {
      throw ProtocolError("the library has no size of " + standard);
    }
    const Json known = call("family.members", {{"doc", source}, {"rows", Json::array({name})}});
    const Json& row = known["rows"][0];
    if (row["doc"].is_number_unsigned() && row.value("current", false)) {
      return {row["doc"].get<std::uint32_t>(), false};
    }
    const Json made = call("family.create", {{"doc", source}, {"rows", Json::array({name})}});
    const Json& member = made["members"][0];
    if (!member.value("valid", false)) {
      throw ProtocolError(name + " cannot be made: " + member.value("message", std::string()));
    }
    for (const Json& file : made["files"]) {
      files.push_back(file);
    }
    return {member["doc"].get<std::uint32_t>(), true};
  };
  if (method == "library.member") {
    Json files = Json::array();
    const std::string name = params.at("name").get<std::string>();
    const auto [doc, made] = memberOf(params.at("standard").get<std::string>(), name, files);
    return Json{{"doc", doc}, {"part", documents_.at(doc).identity()}, {"name", name}, {"made", made}, {"files", std::move(files)}};
  }
  if (method != "library.fit" && method != "library.insert") {
    throw ProtocolError("unknown method " + method);
  }
  const auto id = params.at("doc").get<std::uint32_t>();
  const model::Document& root = document(id);
  const bool reverse = params.value("reverse", false);
  const Stack stack = [&] {
    const SessionParts parts(*this);
    const auto occurrences = model::assembly::walk(root.assembly(), root, parts);
    std::function<Stack(const Json&, bool)> analyse = [&](const Json& face, bool follow) -> Stack {
      const auto side = model::assembly::sideOf(root.assembly(), occurrences, parts, face);
      const auto geo = model::assembly::geoOf(side);
      if (side.occurrence == nullptr || geo.kind != model::assembly::Geo::Kind::Cylinder || !geo.hole) {
        throw ProtocolError("select the wall of a hole");
      }
      Stack found;
      found.point = geo.point;
      found.direction = unit(geo.direction);
      found.diameter = 2.0 * geo.radius;
      const Vec3 axisPoint = found.point;
      const Vec3 axis = found.direction;
      // Where a countersink opens, along the axis, and whether on the high side.
      std::optional<std::pair<double, bool>> sunk;
      const auto recognised = [&]() -> std::optional<kernel::HoleForm> {
        try {
          const kernel::Pick pick = side.view->pickSurface(side.ref);
          if (pick.solid == nullptr || pick.kind != kernel::EntityKind::Face) return std::nullopt;
          return pick.solid->holeOf(std::span<const std::uint32_t>(&pick.id, 1));
        } catch (const std::exception&) {
          return std::nullopt;
        }
      }();
      // A countersink under one and a half times the hole is a chamfer of its edge (ISO 15065 has 1.8 and more).
      if (recognised && recognised->kind == kernel::HoleForm::Kind::Countersunk && std::abs(recognised->countersinkAngle - 90.0) < 1e-6 &&
          recognised->countersinkDiameter >= 1.5 * found.diameter) {
        const Vec3 entry = model::assembly::placePoint(side.occurrence->placement, recognised->entry);
        const Vec3 into = model::assembly::placeDirection(side.occurrence->placement, recognised->direction);
        sunk = std::pair{dot(entry - axisPoint, axis), dot(into, axis) < 0.0};
        found.countersink = recognised->countersinkDiameter;
      }
      // A line beside the wall, inside the material round the hole; for the other parts, four lines wider by half
      // round the axis, so that the clearance hole of a plate over a tapped hole, up to the coarse series of ISO
      // 273, still counts and a part standing beside the hole does not.
      const Vec3 across = unit(cross(found.direction, std::abs(found.direction[0]) < 0.9 ? Vec3{1.0, 0.0, 0.0} : Vec3{0.0, 1.0, 0.0}));
      const Vec3 normal = cross(found.direction, across);
      const Vec3 beside = found.point + across * (geo.radius + std::min(0.5, 0.2 * geo.radius));
      const std::array<Vec3, 4> wide{found.point + across * (1.5 * geo.radius), found.point + normal * (1.5 * geo.radius),
                                     found.point - across * (1.5 * geo.radius), found.point - normal * (1.5 * geo.radius)};
      struct Stretch {
        double low, high;
        const model::assembly::Occurrence* occurrence;
      };
      std::vector<Stretch> stretches;
      // The holed part seen by the wide lines: the faces round a chamfered or countersunk mouth.
      std::vector<std::array<double, 2>> mouths;
      for (const model::assembly::Occurrence& occurrence : occurrences) {
        if (occurrence.document == nullptr || occurrence.referenceSet == "empty" || isLibraryPart(*occurrence.document)) {
          continue;
        }
        const auto view = parts.view(occurrence.part);
        if (!view) {
          continue;
        }
        const auto back = model::assembly::inverse(occurrence.placement);
        const Vec3 along = model::assembly::placeDirection(back, found.direction);
        const bool holed = occurrence.path == side.occurrence->path;
        for (const model::Body& body : view->bodies()) {
          std::vector<std::array<double, 2>> kept = kernel::stretchesInside(body.solid, model::assembly::placePoint(back, wide[0]), along);
          for (std::size_t k = 1; k < wide.size(); ++k) {
            const auto other = kernel::stretchesInside(body.solid, model::assembly::placePoint(back, wide[k]), along);
            std::vector<std::array<double, 2>> common;
            for (const auto& [low, high] : kept) {
              for (const auto& [from, to] : other) {
                if (std::min(high, to) > std::max(low, from)) common.push_back({std::max(low, from), std::min(high, to)});
              }
            }
            kept = std::move(common);
          }
          if (holed) {
            mouths.insert(mouths.end(), kept.begin(), kept.end());
            kept = kernel::stretchesInside(body.solid, model::assembly::placePoint(back, beside), along);
          }
          for (const auto& [low, high] : kept) {
            stretches.push_back({low, high, &occurrence});
          }
        }
      }
      const Stretch* own = nullptr;
      for (const Stretch& stretch : stretches) {
        const auto distance = [](const Stretch& each) { return each.low > 0.0 ? each.low : (each.high < 0.0 ? -each.high : 0.0); };
        if (stretch.occurrence->path == side.occurrence->path && (own == nullptr || distance(stretch) < distance(*own))) {
          own = &stretch;
        }
      }
      if (own == nullptr) {
        throw ProtocolError("no material was found round the hole");
      }
      constexpr double gap = 1e-4;
      // The faces the mouth is cut in, past a recess no deeper than the radius: where a cover bears and a thread
      // depth is measured from.
      double ownLow = own->low;
      double ownHigh = own->high;
      for (const auto& [low, high] : mouths) {
        if (high <= own->low + gap || low >= own->high - gap) continue;
        if (high - own->high <= geo.radius) ownHigh = std::max(ownHigh, high);
        if (own->low - low <= geo.radius) ownLow = std::min(ownLow, low);
      }
      // Material inside the wall, in the hole's own part: the hole is blind, open at the end it leaves free. Just
      // inside the wall rather than on the axis, so that the bottom is where the wall ends, not the drill point.
      std::optional<double> bottom;
      bool openHigh = true;
      if (const auto view = parts.view(own->occurrence->part)) {
        const auto back = model::assembly::inverse(own->occurrence->placement);
        const Vec3 local = model::assembly::placePoint(back, found.point + across * (0.99 * geo.radius));
        const Vec3 along = model::assembly::placeDirection(back, found.direction);
        for (const model::Body& body : view->bodies()) {
          for (const auto& [low, high] : kernel::stretchesInside(body.solid, local, along)) {
            if (high <= own->low + gap || low >= own->high - gap) continue;
            openHigh = low <= own->low + gap;
            bottom = openHigh ? high : low;
          }
        }
      }
      std::optional<double> threadDepth;
      const Json named = model::assembly::persistentReference(root.assembly(), root, parts, face).value("ref", Json());
      const std::string picked = named.is_object() ? named.value("name", std::string()) : std::string();
      const auto baseOf = [](const std::string& name) { return name.substr(0, name.find_first_of(";#")); };
      static const std::vector<model::Body> none;
      // The head goes on the side the hole was drilled from, when a Hole feature made it.
      bool drilledDown = true;
      for (const model::Body& body : side.view ? side.view->bodies() : none) {
        for (const Json& drill : body.drills) {
          const Json faces = drill.value("faces", Json::array());
          const bool carried = std::any_of(faces.begin(), faces.end(), [&](const Json& name) { return name.is_string() && baseOf(name.get<std::string>()) == baseOf(picked); });
          if (!carried || !drill.contains("start") || !drill.contains("end")) continue;
          const Vec3 along = model::assembly::placeDirection(side.occurrence->placement, drill["end"].get<Vec3>() - drill["start"].get<Vec3>());
          drilledDown = dot(along, found.direction) < 0.0;
        }
        for (const Json& thread : body.threads) {
          const Json faces = thread.value("faces", Json::array());
          const bool carried = std::any_of(faces.begin(), faces.end(), [&](const Json& name) { return name.is_string() && baseOf(name.get<std::string>()) == baseOf(picked); });
          if (!carried || !thread.value("internal", false) || !thread.contains("majorDiameter")) continue;
          found.major = thread["majorDiameter"].get<double>();
          if (!thread.value("full", false) && thread.contains("length")) threadDepth = thread["length"].get<double>();
        }
      }
      // The countersink of a tapped hole is a chamfer at its mouth, no seat.
      if (found.major) {
        sunk.reset();
        found.countersink.reset();
      }
      if (sunk) (sunk->second ? ownHigh : ownLow) = sunk->first;
      found.hole = bottom ? "blind" : (found.major ? "threaded" : "through");
      const bool alone = found.hole != "through";
      // A countersunk head goes into its countersink, nothing stacked over it.
      const bool up = bottom ? openHigh : (sunk ? sunk->second : drilledDown != reverse);
      const bool growHigh = (!alone || up) && !(sunk && up);
      const bool growLow = (!alone || !up) && !(sunk && !up);
      found.low = ownLow;
      found.high = ownHigh;
      const model::assembly::Occurrence* low = own->occurrence;
      const model::assembly::Occurrence* high = own->occurrence;
      std::vector<const Stretch*> joined;
      for (bool grown = true; grown;) {
        grown = false;
        for (const Stretch& stretch : stretches) {
          if (growHigh && stretch.low <= found.high + gap && stretch.high > found.high + gap) {
            found.high = stretch.high;
            high = stretch.occurrence;
            joined.push_back(&stretch);
            grown = true;
          }
          if (growLow && stretch.high >= found.low - gap && stretch.low < found.low - gap) {
            found.low = stretch.low;
            low = stretch.occurrence;
            joined.push_back(&stretch);
            grown = true;
          }
        }
      }
      // A clearance hole going on into a tapped hole of a part of the stack, on its axis: the tapped hole decides.
      if (follow && found.hole == "through" && !sunk) {
        std::optional<Json> tapped;
        double nearest = std::numeric_limits<double>::infinity();
        for (const Stretch* stretch : joined) {
          const double away = std::max({0.0, stretch->low - own->high, own->low - stretch->high});
          const auto view = stretch->occurrence->path == side.occurrence->path || away >= nearest ? nullptr : parts.view(stretch->occurrence->part);
          for (const model::Body& body : view ? view->bodies() : none) {
            for (const Json& thread : body.threads) {
              if (!thread.value("internal", false) || !thread.contains("majorDiameter")) continue;
              for (const Json& name : thread.value("faces", Json::array())) {
                Json candidate = {{"occurrence", stretch->occurrence->path}, {"ref", {{"type", "face"}, {"name", name}}}};
                try {
                  const auto other = model::assembly::geoOf(model::assembly::sideOf(root.assembly(), occurrences, parts, candidate));
                  const Vec3 offset = other.point - axisPoint;
                  const Vec3 off = offset - axis * dot(offset, axis);
                  const Vec3 skew = cross(unit(other.direction), axis);
                  if (other.kind != model::assembly::Geo::Kind::Cylinder || !other.hole || dot(skew, skew) > 1e-12 || dot(off, off) > 1e-8) continue;
                } catch (const std::exception&) {
                  continue;
                }
                tapped = std::move(candidate);
                nearest = away;
              }
            }
          }
        }
        if (tapped) return analyse(*tapped, false);
      }
      if (alone) {
        const double opening = up ? ownHigh : ownLow;
        const double sense = up ? -1.0 : 1.0;
        double end = bottom.value_or(up ? ownLow : ownHigh);
        if (threadDepth && sense * (end - (opening + sense * *threadDepth)) > 0.0) end = opening + sense * *threadDepth;
        const double head = up ? found.high : found.low;
        found.entry = std::abs(head - opening);
        found.reach = std::abs(head - end);
      }
      const Vec3 headPoint = found.point + found.direction * (up ? found.high : found.low);
      const Vec3 tailPoint = found.point + found.direction * (up ? found.low : found.high);
      const auto* headOccurrence = up ? high : low;
      const auto* tailOccurrence = up ? low : high;
      found.headPath = headOccurrence->path;
      found.tailPath = tailOccurrence->path;
      found.headLocal = model::assembly::placePoint(model::assembly::inverse(headOccurrence->placement), headPoint);
      found.tailLocal = model::assembly::placePoint(model::assembly::inverse(tailOccurrence->placement), tailPoint);
      found.headAxisLocal = model::assembly::placeDirection(model::assembly::inverse(headOccurrence->placement), up ? axis : axis * -1.0);
      found.direction = up ? found.direction : found.direction * -1.0;
      found.point = headPoint;
      return found;
    };
    return analyse(params.at("face"), true);
  }();
  const double thickness = stack.hole == "through" ? stack.high - stack.low : stack.entry;
  std::vector<std::string> screws;
  for (const FastenerTable& table : library::fastenerTables()) {
    // Countersunk heads for a countersunk hole, and only for it.
    if (isScrew(table) && !table.sizes.empty() && (table.kind == "countersunk") == stack.countersink.has_value()) screws.push_back(table.standard);
  }
  if (screws.empty()) {
    throw ProtocolError(stack.countersink ? "the library has no countersunk screw" : "the library has no screw");
  }
  const std::string asked = params.value("screw", screws.front());
  const bool offered = std::find(screws.begin(), screws.end(), asked) != screws.end();
  if (!offered && (method == "library.insert" || !isScrew(tableOf(asked)))) {
    throw ProtocolError(asked + (isScrew(tableOf(asked)) ? (stack.countersink ? " does not fit a countersunk hole" : " needs a countersunk hole") : " is not a screw"));
  }
  const std::string standard = offered ? asked : screws.front();
  const FastenerTable& screw = tableOf(standard);
  const bool washer = stack.hole == "through" && !stack.countersink && params.value("washer", true);
  const bool nut = stack.hole == "through" && params.value("nut", true);
  const Proposal proposal = propose(screw, stack, params.value("size", std::string()), washer, nut);
  if (method == "library.fit") {
    Json fit{{"diameter", stack.diameter}, {"thickness", thickness}, {"hole", stack.hole}, {"sizes", proposal.sizes}, {"size", proposal.size},
             {"lengths", proposal.lengths}, {"length", proposal.length}, {"screws", screws}};
    if (stack.hole != "through") fit["reach"] = stack.reach;
    if (stack.countersink) {
      fit["countersink"] = *stack.countersink;
      fit["seat"] = seatOf(screw, sizeOf(screw, proposal.size), stack);
    }
    return fit;
  }
  const std::string size = params.value("size", proposal.size);
  const FastenerSize& chosen = sizeOf(screw, size);
  const double length = params.contains("length") ? params["length"].get<double>() : proposal.length;
  if (std::find(chosen.lengths.begin(), chosen.lengths.end(), length) == chosen.lengths.end()) {
    throw ProtocolError(standard + " " + size + " has no length " + number(length));
  }
  const FastenerTable* plainTable = washer ? tableOfKind("washer") : nullptr;
  const FastenerTable* nutTable = nut ? tableOfKind("nut") : nullptr;
  const FastenerSize* plain = sameSize(plainTable, size);
  const FastenerSize* held = sameSize(nutTable, size);
  if ((washer && plain == nullptr) || (nut && held == nullptr)) {
    throw ProtocolError("the library has no " + std::string(washer && plain == nullptr ? "washer" : "nut") + " of size " + size);
  }
  Json files = Json::array();
  Json members = Json::array();
  Json components = Json::array();
  const Vec3 x = unit(cross(stack.direction, std::abs(stack.direction[0]) < 0.9 ? Vec3{1.0, 0.0, 0.0} : Vec3{0.0, 1.0, 0.0}));
  const Vec3 y = cross(stack.direction, x);
  const Vec3 tail = stack.point - stack.direction * thickness;
  const auto place = [&](const FastenerTable& table, const FastenerSize& each, double along, const Vec3& origin) {
    const std::string name = memberName(table, each, along);
    const auto [doc, made] = memberOf(table.standard, name, files);
    members.push_back(name);
    components.push_back({{"part", doc}, {"transform", {{"origin", origin}, {"x", x}, {"y", y}, {"z", stack.direction}}}});
  };
  const double seat = seatOf(screw, chosen, stack);
  place(screw, chosen, length, stack.point + stack.direction * seat);
  if (plain != nullptr) place(*plainTable, *plain, 0.0, tail);
  if (held != nullptr) place(*nutTable, *held, 0.0, tail - stack.direction * (plain != nullptr ? plain->values.at("h") : 0.0));
  const std::size_t steps = root.steps();
  const Json added = call("component.addMany", {{"doc", id}, {"components", components}});
  std::vector<std::uint32_t> made;
  for (const Json& each : added["components"]) {
    made.push_back(each["id"].get<std::uint32_t>());
  }
  const auto at = [](std::uint32_t component, const Vec3& point) { return Json{{"occurrence", Json::array({component})}, {"ref", {{"type", "point"}, {"at", point}}}}; };
  const auto in = [](const Json& path, const Vec3& point) { return Json{{"occurrence", path}, {"ref", {{"type", "point"}, {"at", point}}}}; };
  const auto bore = [&](std::uint32_t component, const FastenerTable& table) {
    return Json{{"occurrence", Json::array({component})}, {"ref", {{"type", "face"}, {"name", boreOf(table)}}}};
  };
  Json constraints = Json::array();
  const auto onAxis = [&](std::uint32_t component, const FastenerTable& table) {
    constraints.push_back({{"type", "touchAlign"}, {"orientation", "inferCenterAxis"}, {"a", bore(component, table)}, {"b", params.at("face")}});
  };
  const auto coincide = [&](Json a, Json b) { constraints.push_back({{"type", "touchAlign"}, {"orientation", "align"}, {"a", std::move(a)}, {"b", std::move(b)}}); };
  onAxis(made[0], screw);
  coincide(at(made[0], {0.0, 0.0, 0.0}), in(stack.headPath, stack.headLocal + stack.headAxisLocal * seat));
  std::size_t next = 1;
  if (plain != nullptr) {
    onAxis(made[next], *plainTable);
    coincide(at(made[next], {0.0, 0.0, 0.0}), in(stack.tailPath, stack.tailLocal));
    ++next;
  }
  if (held != nullptr) {
    onAxis(made[next], *nutTable);
    coincide(at(made[next], {0.0, 0.0, 0.0}), plain != nullptr ? at(made[next - 1], {0.0, 0.0, -plain->values.at("h")}) : in(stack.tailPath, stack.tailLocal));
  }
  const Json constrained = call("constraint.addMany", {{"doc", id}, {"constraints", constraints}});
  document(id).joinSteps(steps);
  return Json{{"components", made}, {"constraints", constrained.value("constraints", Json::array())}, {"members", std::move(members)}, {"files", std::move(files)}};
}

}  // namespace protocol
