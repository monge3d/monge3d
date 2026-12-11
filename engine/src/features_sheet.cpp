// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "features.hpp"

#include <algorithm>
#include <cmath>
#include <functional>
#include <iomanip>
#include <map>
#include <optional>
#include <sstream>

// The features that make sheet bodies, and those that turn sheets into solids.
namespace model::replay {

namespace {

Body& sheetNamed(Context& ctx, const Json& name, const char* what) {
  Body* body = findBody(ctx.state.bodies, bodyNameOf(name));
  if (body == nullptr) {
    throw std::runtime_error(std::string(what) + " no longer exists");
  }
  if (!body->solid.sheet()) {
    throw std::runtime_error(std::string(what) + " is a solid, not a sheet");
  }
  return *body;
}

Body& onlySheetOr(Context& ctx, const Json& params, const char* what) {
  if (params.contains("body")) {
    return sheetNamed(ctx, params["body"], what);
  }
  Body* found = nullptr;
  for (Body& body : ctx.state.bodies) {
    if (body.solid.sheet()) {
      if (found != nullptr) {
        throw std::invalid_argument(std::string(what) + " must be named: the part has several sheets");
      }
      found = &body;
    }
  }
  if (found == nullptr) {
    throw std::runtime_error("the part has no sheet body");
  }
  return *found;
}

std::pair<Body*, std::vector<std::uint32_t>> picked(Context& ctx, const char* key, kernel::EntityKind kind, const char* lost) {
  const Json& params = ctx.feature.params;
  const auto names = namesIn(ctx, params.at(key), kind, key);
  if (names.empty()) {
    throw std::invalid_argument(std::string("select the ") + key + " first");
  }
  Body& body = bodyFor(ctx, params, kind, names);
  return {&body, entityIds(body.solid, kind, names, lost)};
}

// Bodies a feature makes besides the one it edits: named after the feature when
// there is one, "<feature>:<n>" from 1 otherwise.
void addBodies(Context& ctx, std::vector<kernel::Solid> made) {
  Json created = Json::array();
  for (std::size_t k = 0; k < made.size(); ++k) {
    const std::string name = made.size() == 1 ? ctx.tag() : ctx.tag() + ":" + std::to_string(k + 1);
    ctx.state.bodies.push_back({name, ctx.feature.id, std::move(made[k])});
    created.push_back(name);
  }
  ctx.feature.info["bodies"] = std::move(created);
}

// The body keeps the first piece; the others become bodies of their own.
void keepFirst(Context& ctx, const std::string& name, std::vector<kernel::Solid> pieces) {
  Body* body = findBody(ctx.state.bodies, name);
  body->solid = std::move(pieces.front());
  pieces.erase(pieces.begin());
  ctx.feature.info["body"] = name;
  addBodies(ctx, std::move(pieces));
}


// Faces of the sheet in one piece, among those `kept`, from `seed`, in the order they are reached.
std::vector<std::uint32_t> reachedFrom(const kernel::Solid& sheet, std::uint32_t seed, const std::vector<int>& kept, std::vector<bool>& seen) {
  std::vector<std::uint32_t> piece{seed};
  seen[seed - 1] = true;
  for (std::size_t k = 0; k < piece.size(); ++k) {
    for (const std::uint32_t next : sheet.neighbours(kernel::EntityKind::Face, piece[k], kernel::EntityKind::Face)) {
      if (!seen[next - 1] && kept[next - 1] == kept[seed - 1]) {
        seen[next - 1] = true;
        piece.push_back(next);
      }
    }
  }
  return piece;
}

// A thicken of regions of different thickness and regions pierced. `group` holds, by face id from 1, -1 for a
// face pierced, 0 for one at the feature's offsets and k for one of region k. Faces of one piece of the sheet
// whose offsets differ only across corners are thickened at once, each by its own offsets, so the walls meet
// at the corners; across a smooth edge a face's offset would carry over to its neighbour, so each region is
// thickened apart there and the regions united, a step left where their offsets differ.
std::vector<kernel::Solid> thickenedByRegions(Context& ctx, const kernel::Solid& sheet, const std::array<double, 2>& whole, const std::string& prefix) {
  const Json& params = ctx.feature.params;
  const auto faceCount = sheet.faceNames().size();
  std::vector<int> group(faceCount, 0);
  std::vector<std::array<double, 2>> pairs{whole};
  const auto claim = [&](const Json& list, int k, const std::string& what) {
    for (const std::uint32_t id : entityIds(sheet, kernel::EntityKind::Face, namesIn(ctx, list, kernel::EntityKind::Face, "faces"), "a face of a region")) {
      if (group[id - 1] != 0) {
        throw std::invalid_argument("a face is in " + what + " and in " + (group[id - 1] < 0 ? std::string("the region to pierce") : "region " + std::to_string(group[id - 1])));
      }
      group[id - 1] = k;
    }
  };
  if (params.contains("pierce")) {
    claim(params["pierce"], -1, "the region to pierce");
  }
  if (params.contains("regions")) {
    const Json& regions = params["regions"];
    for (std::size_t k = 0; k < regions.size(); ++k) {
      const std::string at = "regions." + std::to_string(k) + ".";
      const std::array<double, 2> pair{ctx.numOr(regions[k], "offset1", 0.0, at), ctx.numOr(regions[k], "offset2", 0.0, at)};
      if (!(std::abs(pair[1] - pair[0]) > 1e-9)) {
        throw std::invalid_argument("the two offsets of region " + std::to_string(k + 1) + " are the same: it would have no thickness");
      }
      pairs.push_back(pair);
      claim(regions[k].value("faces", Json::array()), static_cast<int>(k) + 1, "region " + std::to_string(k + 1));
    }
  }
  if (std::none_of(group.begin(), group.end(), [](int k) { return k >= 0; })) {
    throw std::invalid_argument("every face of the sheet is pierced: nothing is left to thicken");
  }
  const auto pairOf = [&](std::uint32_t id) { return pairs[static_cast<std::size_t>(group[id - 1])]; };
  const auto samePair = [](const std::array<double, 2>& a, const std::array<double, 2>& b) { return std::abs(a[0] - b[0]) <= 1e-12 && std::abs(a[1] - b[1]) <= 1e-12; };
  std::vector<int> kept(faceCount);
  std::transform(group.begin(), group.end(), kept.begin(), [](int k) { return k < 0 ? 0 : 1; });
  std::vector<bool> seen(faceCount, false);
  std::vector<kernel::Solid> made;
  for (std::uint32_t seed = 1; seed <= faceCount; ++seed) {
    if (seen[seed - 1] || group[seed - 1] < 0) {
      continue;
    }
    const std::vector<std::uint32_t> piece = reachedFrom(sheet, seed, kept, seen);
    bool smoothStep = false;
    bool oneSide = true;
    for (const std::uint32_t id : piece) {
      oneSide = oneSide && ((pairOf(id)[1] - pairOf(id)[0] > 0.0) == (pairOf(piece.front())[1] - pairOf(piece.front())[0] > 0.0));
      for (const std::uint32_t other : sheet.tangentFaces(id)) {
        smoothStep = smoothStep || (group[other - 1] >= 0 && !samePair(pairOf(id), pairOf(other)));
      }
    }
    if (!smoothStep && oneSide) {
      std::vector<std::array<double, 2>> offsets;
      offsets.reserve(piece.size());
      for (const std::uint32_t id : piece) {
        offsets.push_back(pairOf(id));
      }
      const bool uniform = std::all_of(piece.begin(), piece.end(), [&](std::uint32_t id) { return samePair(pairOf(id), pairOf(piece.front())); });
      try {
        made.push_back(sheet.facesAsSheet(piece).thickened(offsets, prefix));
        continue;
      } catch (const std::exception&) {
        // The offsets meeting at a corner may not intersect; the regions apart may still overlap there.
        if (uniform) {
          throw;
        }
      }
    }
    // Each region of the piece apart, united in the order the piece reaches them so that each touches what
    // is already united.
    std::vector<bool> inRegion(faceCount, false);
    std::optional<kernel::Solid> joined;
    for (const std::uint32_t start : piece) {
      if (inRegion[start - 1]) {
        continue;
      }
      std::vector<int> same(faceCount, 0);
      for (std::uint32_t id = 1; id <= faceCount; ++id) {
        same[id - 1] = group[id - 1] == group[start - 1] ? 1 : 0;
      }
      const std::vector<std::uint32_t> region = reachedFrom(sheet, start, same, inRegion);
      kernel::Solid thick = sheet.facesAsSheet(region).thickened(pairOf(start)[0], pairOf(start)[1], prefix);
      if (!joined) {
        joined = std::move(thick);
        continue;
      }
      try {
        joined = joined->united(thick);
      } catch (const std::exception& error) {
        throw std::runtime_error(std::string("the regions could not be joined where their offsets differ: their thicknesses must overlap where they meet (") + error.what() + ")");
      }
    }
    made.push_back(std::move(*joined));
  }
  return made;
}
}  // namespace

void applyBoundedPlane(Context& ctx) {
  const SweptSection section = sectionOf(ctx, ctx.feature.params);
  std::vector<kernel::Solid> tools;
  tools.push_back(kernel::Solid::boundedPlane(section.profile, "boundedPlane:" + ctx.tag()));
  combineTools(ctx, std::move(tools), {}, "none");
}

void applyThicken(Context& ctx) {
  const Json& params = ctx.feature.params;
  if (!params.contains("body")) {
    if (std::count_if(ctx.state.bodies.begin(), ctx.state.bodies.end(), [](const Body& body) { return body.solid.sheet(); }) != 1) {
      throw std::invalid_argument("the sheet body to thicken must be named");
    }
  }
  const Body& sheet = params.contains("body")
                          ? sheetNamed(ctx, params["body"], "the sheet it thickens")
                          : *std::find_if(ctx.state.bodies.begin(), ctx.state.bodies.end(), [](const Body& body) { return body.solid.sheet(); });
  const std::string name = sheet.name;
  const std::string prefix = "thicken:" + ctx.tag();
  const std::array<double, 2> whole{ctx.numOr(params, "offset1", 0.0), ctx.numOr(params, "offset2", 0.0)};
  std::vector<kernel::Solid> tools;
  if (!params.contains("pierce") && !params.contains("regions")) {
    tools.push_back(sheet.solid.thickened(whole[0], whole[1], prefix));
  } else {
    tools = thickenedByRegions(ctx, sheet.solid, whole, prefix);
  }
  combineTools(ctx, std::move(tools), params, "none");
  ctx.feature.info["body"] = name;
}

void applySew(Context& ctx) {
  const Json& params = ctx.feature.params;
  State& state = ctx.state;
  const std::string targetName = bodyNameOf(params.at("target"));
  sheetNamed(ctx, params["target"], "the target sheet");
  std::vector<std::string> toolNames;
  for (const Json& tool : params.at("tools")) {
    toolNames.push_back(bodyNameOf(tool));
    if (toolNames.back() == targetName) {
      throw std::invalid_argument("a sheet cannot be sewn to itself");
    }
    sheetNamed(ctx, tool, "a sheet to sew");
  }
  std::vector<const kernel::Solid*> tools;
  tools.reserve(toolNames.size());
  for (const std::string& name : toolNames) {
    tools.push_back(&findBody(state.bodies, name)->solid);
  }
  kernel::Solid::SewOptions options;
  options.tolerance = params.contains("tolerance") ? ctx.num(params, "tolerance") : 1e-6;
  options.optimizeFaces = params.value("optimizeFaces", false);
  std::vector<std::uint32_t> corners;
  if (params.value("checkTangency", false)) {
    options.notTangent = &corners;
  }
  const bool keepTarget = params.value("keepTarget", false);
  const bool keepTool = params.value("keepTool", false);
  const std::string copied = "sew:" + ctx.tag() + ":";
  options.targetPrefix = keepTarget ? copied : "";
  options.toolPrefix = keepTool ? copied : "";
  kernel::Solid result = findBody(state.bodies, targetName)->solid.sewn(tools, options);
  ctx.feature.info["kind"] = result.sheet() ? "sheet" : "solid";
  ctx.feature.info["target"] = targetName;
  if (options.notTangent != nullptr) {
    const auto edgeNames = result.edgeNames();
    Json notTangent = Json::array();
    for (const std::uint32_t id : corners) {
      notTangent.push_back(edgeNames[id - 1]);
    }
    ctx.feature.info["notTangent"] = std::move(notTangent);
  }
  if (!keepTool) {
    std::erase_if(state.bodies, [&](const Body& body) { return std::find(toolNames.begin(), toolNames.end(), body.name) != toolNames.end(); });
  }
  if (keepTarget) {
    std::vector<kernel::Solid> made;
    made.push_back(std::move(result));
    ctx.feature.info["body"] = targetName;
    addBodies(ctx, std::move(made));
    return;
  }
  findBody(state.bodies, targetName)->solid = std::move(result);
}

namespace {

struct Sections {
  std::vector<Wire> wires;
  std::vector<const kernel::Curve*> curves;
  std::vector<std::string> labels;
  bool closed = true;
};

Sections sectionsOf(Context& ctx, const Json& given) {
  Sections sections;
  for (std::size_t k = 0; k < given.size(); ++k) {
    sections.wires.push_back(ctx.wires(given[k], "section " + std::to_string(k + 1)));
  }
  for (const Wire& wire : sections.wires) {
    sections.curves.push_back(&wire.curve);
    sections.labels.push_back(wire.prefix);
    sections.closed = sections.closed && wire.curve.closed();
  }
  return sections;
}

bool solidBodyType(const Json& params, bool closed) {
  const auto bodyType = params.value("bodyType", closed ? "solid" : "sheet");
  if (bodyType != "solid" && bodyType != "sheet") {
    throw std::invalid_argument("unknown body type: " + bodyType);
  }
  return bodyType == "solid";
}

void addSectionBody(Context& ctx, kernel::Solid made, bool solid) {
  std::vector<kernel::Solid> tools;
  tools.push_back(std::move(made));
  combineTools(ctx, std::move(tools), solid ? ctx.feature.params : Json::object(), "none");
}

// The vector, axis or spine of the Distance, Angle and Spine alignments; `spine` holds the spine the options point to.
void alignmentMeasure(Context& ctx, const Json& params, kernel::Solid::SectionOptions& options, std::optional<Wire>& spine) {
  using Options = kernel::Solid::SectionOptions;
  if (options.alignment == Options::Alignment::Distance || options.alignment == Options::Alignment::Angle) {
    if (!params.contains("alignVector")) {
      throw std::invalid_argument(options.alignment == Options::Alignment::Distance ? "specify the vector of the Distance alignment"
                                                                                     : "specify the axis of the Angle alignment");
    }
    const Json& vector = params["alignVector"];
    if (vector.is_array()) {
      options.alignVector = ctx.vec(vector, "the alignment vector");
    } else {
      const kernel::Axis axis = ctx.axis(vector, "the alignment vector");
      options.alignVector = axis.direction;
      options.alignOrigin = axis.point;
    }
    if (params.contains("alignPoint")) {
      options.alignOrigin = ctx.point(params["alignPoint"], "the point of the alignment axis");
    }
  }
  if (options.alignment == Options::Alignment::Spine) {
    if (!params.contains("spine")) {
      throw std::invalid_argument("select the spine curve of the alignment");
    }
    spine = ctx.wires(params["spine"], "the spine");
    options.spine = &spine->curve;
  }
}

}  // namespace

void applyThroughCurves(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Json& given = params.at("sections");
  using Options = kernel::Solid::SectionOptions;
  Options options;
  if (params.contains("startPoint")) {
    options.startPoint = ctx.point(params["startPoint"], "the start point");
  }
  if (params.contains("endPoint")) {
    options.endPoint = ctx.point(params["endPoint"], "the end point");
  }
  const std::size_t points = (options.startPoint ? 1 : 0) + (options.endPoint ? 1 : 0);
  if (!given.is_array() || given.empty() || given.size() + points < 2) {
    throw std::invalid_argument("a surface through curves needs two sections at least, one of them a curve");
  }
  const Sections sections = sectionsOf(ctx, given);
  options.solid = solidBodyType(params, sections.closed);
  options.ruled = params.value("ruled", false);
  options.normalToEnds = params.value("normalToEnds", false);
  static const std::map<std::string, Options::Alignment> alignments{
      {"automatic", Options::Alignment::Automatic}, {"parameter", Options::Alignment::Parameter}, {"byPoints", Options::Alignment::ByPoints},
      {"arcLength", Options::Alignment::ArcLength},  {"distance", Options::Alignment::Distance},   {"angle", Options::Alignment::Angle},
      {"spine", Options::Alignment::Spine}};
  const std::string alignment = params.value("alignment", "automatic");
  const auto aligned = alignments.find(alignment);
  if (aligned == alignments.end()) {
    throw std::invalid_argument("the alignment is automatic, parameter, byPoints, arcLength, distance, angle or spine, not " + alignment);
  }
  options.alignment = aligned->second;
  if (options.alignment == Options::Alignment::ByPoints && params.contains("alignPoints")) {
    const Json& lists = params["alignPoints"];
    for (std::size_t k = 0; k < lists.size(); ++k) {
      options.alignPoints.emplace_back();
      for (const Json& ref : lists[k]) {
        options.alignPoints.back().push_back(ctx.point(ref, "an alignment point of section " + std::to_string(k + 1)));
      }
    }
  }
  if (options.alignment == Options::Alignment::ByPoints && params.contains("alignLengths")) {
    for (const Json& list : params["alignLengths"]) {
      options.alignLengths.emplace_back();
      for (const Json& length : list) {
        if (!length.is_number()) {
          throw std::invalid_argument("an alignment point is given by its length along its section, a number");
        }
        options.alignLengths.back().push_back(length.get<double>());
      }
    }
  }
  std::optional<Wire> spine;
  alignmentMeasure(ctx, params, options, spine);
  static const std::map<std::string, Options::EndContinuity> continuities{
      {"G0", Options::EndContinuity::G0}, {"G1", Options::EndContinuity::G1}, {"G2", Options::EndContinuity::G2}};
  static const std::map<std::string, Options::Flow> flows{
      {"notSpecified", Options::Flow::NotSpecified},
      {"isoparametric", Options::Flow::Isoparametric},
      {"perpendicular", Options::Flow::Perpendicular},
      {"adjacentEdges", Options::Flow::AdjacentEdges}};
  for (const char* end : {"first", "last"}) {
    Options::End& set = std::string(end) == "first" ? options.first : options.last;
    const std::string continuity = params.value(std::string(end) + "Continuity", "G0");
    const auto found = continuities.find(continuity);
    if (found == continuities.end()) {
      throw std::invalid_argument("the continuity of the " + std::string(end) + " section is G0, G1 or G2, not " + continuity);
    }
    set.continuity = found->second;
    const std::string flow = params.value(std::string(end) + "Flow", "notSpecified");
    const auto flowing = flows.find(flow);
    if (flowing == flows.end()) {
      throw std::invalid_argument("the flow direction is notSpecified, isoparametric, perpendicular or adjacentEdges, not " + flow);
    }
    set.flow = flowing->second;
    const std::string key = std::string(end) + "Faces";
    if (set.continuity != Options::EndContinuity::G0) {
      if (!params.contains(key)) {
        throw std::invalid_argument("select the faces the " + std::string(end) + " section takes its continuity from");
      }
      const auto [body, ids] = picked(ctx, key.c_str(), kernel::EntityKind::Face, "a face of the continuity of an end section");
      set.faceOwner = &body->solid;
      set.faces = ids;
    }
  }
  const std::string patch = params.value("patchType", "multiple");
  if (patch != "single" && patch != "multiple" && patch != "matchString") {
    throw std::invalid_argument("the patch type is single, multiple or matchString, not " + patch);
  }
  options.singlePatch = patch == "single";
  options.matchString = patch == "matchString";
  options.preserveShape = params.value("preserveShape", true);
  static const std::map<std::string, Options::Construction> constructions{
      {"normal", Options::Construction::Normal}, {"splinePoints", Options::Construction::SplinePoints}, {"simple", Options::Construction::Simple}};
  const std::string construction = params.value("construction", "normal");
  const auto built = constructions.find(construction);
  if (built == constructions.end()) {
    throw std::invalid_argument("the construction is normal, splinePoints or simple, not " + construction);
  }
  options.construction = built->second;
  if (params.contains("sectionTemplate")) {
    const Json& rank = params["sectionTemplate"];
    if (!rank.is_number_integer() || rank.get<int>() < 0) {
      throw std::invalid_argument("the Section Template is the rank of a curve section, counted from 0");
    }
    options.sectionTemplate = rank.get<int>();
  }
  options.closedV = params.value("closedV", false);
  options.rebuildDegree = params.contains("rebuildDegree") ? static_cast<int>(std::lround(ctx.num(params, "rebuildDegree"))) : 0;
  options.rebuildAutoFit = params.value("rebuildAutoFit", false);
  if (options.rebuildAutoFit && options.rebuildDegree == 0) {
    throw std::invalid_argument("Auto Fit needs the maximum degree of the rebuild");
  }
  options.rebuildSegments = params.contains("rebuildSegments") ? static_cast<int>(std::lround(ctx.num(params, "rebuildSegments"))) : 10;
  options.splitOutput = params.value("splitOutput", false);
  std::vector<std::optional<Wire>> origins;
  if (params.contains("originCurves")) {
    const Json& given = params["originCurves"];
    if (!given.is_array() || given.size() != sections.curves.size()) {
      throw std::invalid_argument("the origin curves are one per section, null where there is none");
    }
    origins.reserve(given.size());
    for (std::size_t k = 0; k < given.size(); ++k) {
      if (given[k].is_null()) {
        origins.emplace_back();
      } else {
        origins.emplace_back(ctx.wires(given[k], "the origin curve of section " + std::to_string(k + 1)));
      }
    }
    for (const std::optional<Wire>& origin : origins) {
      options.origins.push_back(origin ? &origin->curve : nullptr);
    }
  }
  if (params.contains("sectionStarts")) {
    const Json& starts = params["sectionStarts"];
    if (!starts.is_array() || starts.size() != sections.curves.size()) {
      throw std::invalid_argument("the section starts are one per section, null where there is none");
    }
    for (std::size_t k = 0; k < starts.size(); ++k) {
      if (starts[k].is_null()) {
        options.starts.emplace_back();
        continue;
      }
      if (!starts[k].is_object() || !starts[k].contains("point") || !starts[k].contains("direction")) {
        throw std::invalid_argument("the start of section " + std::to_string(k + 1) + " is a point and a direction");
      }
      const std::string which = " of section " + std::to_string(k + 1);
      options.starts.emplace_back(Options::Start{ctx.point(starts[k]["point"], "the start" + which), ctx.vec(starts[k]["direction"], "the direction" + which)});
    }
  }
  options.toleranceG0 = ctx.numOr(params, "toleranceG0", 0.01);
  options.toleranceG1 = ctx.numOr(params, "toleranceG1", 0.5);
  addSectionBody(ctx, kernel::Solid::throughCurves(sections.curves, sections.labels, options, "throughCurves:" + ctx.tag()), options.solid);
}

void applyRuled(Context& ctx) {
  using Options = kernel::Solid::SectionOptions;
  const Json& params = ctx.feature.params;
  const Json& given = params.at("sections");
  Options options;
  if (params.contains("startPoint")) {
    options.startPoint = ctx.point(params["startPoint"], "the point of section 1");
  }
  if (params.contains("endPoint")) {
    options.endPoint = ctx.point(params["endPoint"], "the point of section 2");
  }
  const std::size_t points = (options.startPoint ? 1 : 0) + (options.endPoint ? 1 : 0);
  if (!given.is_array() || given.empty() || given.size() + points != 2) {
    throw std::invalid_argument("a ruled surface takes exactly two sections, a curve and a curve or a point");
  }
  const Sections sections = sectionsOf(ctx, given);
  options.solid = solidBodyType(params, sections.closed);
  options.ruled = true;
  static const std::map<std::string, Options::Alignment> alignments{
      {"parameter", Options::Alignment::Parameter}, {"byPoints", Options::Alignment::ByPoints}, {"arcLength", Options::Alignment::ArcLength},
      {"distance", Options::Alignment::Distance},   {"angle", Options::Alignment::Angle},       {"spine", Options::Alignment::Spine},
      {"developable", Options::Alignment::Developable}};
  const std::string alignment = params.value("alignment", "parameter");
  const auto aligned = alignments.find(alignment);
  if (aligned == alignments.end()) {
    throw std::invalid_argument("the alignment is parameter, byPoints, arcLength, distance, angle, spine or developable, not " + alignment);
  }
  options.alignment = aligned->second;
  std::optional<Wire> spine;
  alignmentMeasure(ctx, params, options, spine);
  if (params.contains("toleranceG0")) {
    options.toleranceG0 = ctx.num(params, "toleranceG0");
  }
  addSectionBody(ctx, kernel::Solid::throughCurves(sections.curves, sections.labels, options, "ruled:" + ctx.tag()), options.solid);
}

void applySwept(Context& ctx) {
  using Options = kernel::Solid::SweptOptions;
  const Json& params = ctx.feature.params;
  const Json& given = params.at("sections");
  if (!given.is_array() || given.empty()) {
    throw std::invalid_argument("a swept surface needs one section at least");
  }
  const Sections sections = sectionsOf(ctx, given);
  const Wire guide = ctx.wires(params.at("guide"), "the guide");
  std::list<Wire> more;
  const auto curveOr = [&](const char* key, const std::string& what) -> const kernel::Curve* {
    if (!params.contains(key)) {
      return nullptr;
    }
    more.push_back(ctx.wires(params.at(key), what));
    return &more.back().curve;
  };
  const auto vectorOf = [&](const char* key, const std::string& what) {
    const Json& vector = params.at(key);
    return unit(vector.is_array() ? ctx.vec(vector, what) : ctx.axis(vector, what).direction, what.c_str());
  };
  Options options;
  options.solid = solidBodyType(params, sections.closed);
  options.guide2 = curveOr("guide2", "the second guide");
  options.guide3 = curveOr("guide3", "the third guide");
  options.spine = curveOr("spine", "the spine");
  const std::string location = params.value("location", "anywhere");
  if (location != "anywhere" && location != "ends") {
    throw std::invalid_argument("the section location is anywhere or ends, not " + location);
  }
  options.endsOfGuides = location == "ends";
  static const std::map<std::string, Options::Orientation> orientations{
      {"fixed", Options::Orientation::Fixed},        {"vector", Options::Orientation::Vector}, {"forced", Options::Orientation::Forced},
      {"faceNormals", Options::Orientation::FaceNormals}, {"curve", Options::Orientation::Curve},   {"point", Options::Orientation::Point},
      {"angularLaw", Options::Orientation::AngularLaw}};
  const std::string orientation = params.value("orientation", "fixed");
  const auto oriented = orientations.find(orientation);
  if (oriented == orientations.end()) {
    throw std::invalid_argument("the orientation is fixed, faceNormals, vector, curve, point, angularLaw or forced, not " + orientation);
  }
  options.orientation = oriented->second;
  switch (options.orientation) {
    case Options::Orientation::Vector:
    case Options::Orientation::Forced:
      options.vector = vectorOf("vector", "the orientation vector");
      break;
    case Options::Orientation::FaceNormals: {
      const auto [body, ids] = picked(ctx, "orientationFaces", kernel::EntityKind::Face, "a face whose normals orient it");
      options.faceOwner = &body->solid;
      options.faces = ids;
      break;
    }
    case Options::Orientation::Curve:
      options.curve = curveOr("orientationCurve", "the orientation curve");
      if (options.curve == nullptr) {
        throw std::invalid_argument("select the curve that orients the section");
      }
      break;
    case Options::Orientation::Point:
      options.point = ctx.point(params.at("orientationPoint"), "the orientation point");
      break;
    case Options::Orientation::AngularLaw:
      options.angleStart = ctx.numOr(params, "angleStart", 0.0);
      options.angleEnd = params.value("angleLaw", "linear") == "constant" ? options.angleStart : ctx.numOr(params, "angleEnd", 0.0);
      break;
    case Options::Orientation::Fixed:
      break;
  }
  static const std::map<std::string, Options::Scaling> scalings{
      {"constant", Options::Scaling::Constant}, {"blend", Options::Scaling::Blend},         {"curve", Options::Scaling::ScaleCurve},
      {"point", Options::Scaling::ScalePoint},  {"area", Options::Scaling::Area},           {"perimeter", Options::Scaling::Perimeter},
      {"uniform", Options::Scaling::Uniform},   {"lateral", Options::Scaling::Lateral}};
  const std::string scaling = params.value("scaling", options.guide2 != nullptr && options.guide3 == nullptr ? "uniform" : "constant");
  const auto scaled = scalings.find(scaling);
  if (scaled == scalings.end()) {
    throw std::invalid_argument("the scaling is constant, blend, curve, point, area, perimeter, uniform or lateral, not " + scaling);
  }
  options.scaling = options.guide3 != nullptr ? Options::Scaling::Constant : scaled->second;
  switch (options.scaling) {
    case Options::Scaling::Constant:
      options.scale = ctx.numOr(params, "factor", 1.0);
      break;
    case Options::Scaling::Blend: {
      const std::string blend = params.value("blend", "linear");
      if (blend != "linear" && blend != "cubic") {
        throw std::invalid_argument("the blending function is linear or cubic, not " + blend);
      }
      options.cubic = blend == "cubic";
      options.scaleStart = ctx.numOr(params, "scaleStart", 1.0);
      options.scaleEnd = ctx.numOr(params, "scaleEnd", 1.0);
      break;
    }
    case Options::Scaling::ScaleCurve:
      options.scaleCurve = curveOr("scalingCurve", "the scaling curve");
      if (options.scaleCurve == nullptr) {
        throw std::invalid_argument("select the curve that scales the section");
      }
      break;
    case Options::Scaling::ScalePoint:
      options.scalePoint = ctx.point(params.at("scalingPoint"), "the scaling point");
      break;
    case Options::Scaling::Area:
    case Options::Scaling::Perimeter:
      options.lawStart = ctx.num(params, "lawStart");
      options.lawEnd = params.value("law", "linear") == "constant" ? options.lawStart : ctx.num(params, "lawEnd");
      break;
    case Options::Scaling::Uniform:
    case Options::Scaling::Lateral:
      break;
  }
  addSectionBody(ctx, kernel::Solid::swept(sections.curves, sections.labels, guide.curve, options, "swept:" + ctx.tag()), options.solid);
}

void applyTrimSheet(Context& ctx) {
  const Json& params = ctx.feature.params;
  Body& target = onlySheetOr(ctx, params, "the sheet to trim");
  const std::string name = target.name;
  const Json& given = params.at("boundary");
  const Json list = given.is_array() ? given : Json::array({given});
  if (list.empty()) {
    throw std::invalid_argument("select the boundary objects that trim the sheet");
  }
  const std::string projection = params.value("projection", "normal");
  if (projection != "normal" && projection != "curvePlane" && projection != "vector") {
    throw std::invalid_argument("unknown projection direction: " + projection);
  }
  const std::string region = params.value("region", "keep");
  if (region != "keep" && region != "discard") {
    throw std::invalid_argument("the region is kept or discarded, not " + region);
  }
  std::list<Wire> curves;
  std::vector<kernel::Solid::SheetBoundary> boundaries;
  for (std::size_t k = 0; k < list.size(); ++k) {
    const Json& ref = list[k];
    const std::string what = "boundary object " + std::to_string(k + 1);
    kernel::Solid::SheetBoundary boundary;
    if (ref.is_object() && ref.value("type", "") == "face") {
      const EntityOn face = ctx.entity(ref, kernel::EntityKind::Face, what);
      if (face.body->name == name) {
        throw std::invalid_argument("a face of the sheet cannot trim the sheet itself");
      }
      boundary.kind = kernel::Solid::SheetBoundary::Kind::Face;
      boundary.owner = &face.body->solid;
      boundary.face = face.id;
    } else if (!ctx.designatesCurve(ref) && designatesPlane(ctx, ref, what)) {
      boundary.kind = kernel::Solid::SheetBoundary::Kind::Plane;
      boundary.plane = ctx.plane(ref, what);
    } else {
      curves.push_back(ctx.wire(ref, what));
      boundary.kind = kernel::Solid::SheetBoundary::Kind::Curve;
      boundary.curve = &curves.back().curve;
      if (projection == "normal") {
        boundary.projection = kernel::Solid::SheetBoundary::Projection::NormalToFace;
      } else {
        boundary.projection = kernel::Solid::SheetBoundary::Projection::AlongVector;
        if (projection == "vector") {
          const Json& direction = params.at("direction");
          boundary.direction = unit(direction.is_array() ? ctx.vec(direction, "direction") : ctx.axis(direction, "the projection vector").direction, "the projection vector");
        } else {
          const auto plane = boundary.curve->plane();
          if (!plane) {
            throw std::invalid_argument(what + " lies in no one plane: it cannot be projected normal to its plane");
          }
          boundary.direction = plane->normal;
        }
        boundary.bothSides = params.value("bothSides", true);
      }
    }
    boundaries.push_back(boundary);
  }
  const Vec point = ctx.point(params.at("point"), "the point that designates the region");
  keepFirst(ctx, name, findBody(ctx.state.bodies, name)->solid.trimmedSheet(boundaries, point, region == "keep"));
}

namespace {
kernel::Solid::TrimSide trimSide(Context& ctx, const Json& side, const char* what, bool planeAllowed, std::string& bodyName);
}  // namespace

void applyExtendSheet(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto [body, ids] = picked(ctx, "edges", kernel::EntityKind::Edge, "an edge it extends");
  if (!body->solid.sheet()) {
    throw std::invalid_argument("only the edges of a sheet are extended: the body is a solid");
  }
  const std::string shape = params.value("shape", "naturalCurvature");
  if (shape != "naturalCurvature" && shape != "tangent") {
    throw std::invalid_argument("unknown surface extension shape: " + shape);
  }
  const auto extension = shape == "tangent" ? kernel::Solid::SheetExtension::Tangent : kernel::Solid::SheetExtension::NaturalCurvature;
  const std::string edgeShape = params.value("edgeShape", "automatic");
  if (edgeShape != "automatic" && edgeShape != "tangent" && edgeShape != "orthogonal") {
    throw std::invalid_argument("unknown edge extension shape: " + edgeShape);
  }
  const auto sides = edgeShape == "tangent"      ? kernel::Solid::EdgeExtension::Tangent
                     : edgeShape == "orthogonal" ? kernel::Solid::EdgeExtension::Orthogonal
                                                 : kernel::Solid::EdgeExtension::Automatic;
  const std::string limit = params.value("limit", "offset");
  if (limit != "offset" && limit != "untilSelected") {
    throw std::invalid_argument("a sheet is extended by an offset or until a selected face or plane, not " + limit);
  }
  ctx.feature.info["body"] = body->name;
  if (limit == "untilSelected") {
    std::string toolName;
    const auto tool = trimSide(ctx, params.at("tool"), "the limit", true, toolName);
    if (!tool.edges.empty()) {
      throw std::invalid_argument("the limit of an extension is a face or a plane, not an edge");
    }
    if (toolName == body->name) {
      throw std::invalid_argument("a sheet is not extended until its own faces");
    }
    kernel::Solid::TrimSide target;
    target.body = &body->solid;
    target.edges = ids;
    const std::string name = body->name;
    keepFirst(ctx, name, kernel::Solid::trimmedToTool(target, tool, extension, sides));
    return;
  }
  body->solid = body->solid.sheetExtended(ids, ctx.num(params, "distance"), extension, sides);
}

void applyOffsetSurface(Context& ctx) {
  const Json& params = ctx.feature.params;
  Body* body = nullptr;
  std::vector<kernel::Solid::OffsetSet> sets;
  if (!params.contains("sets")) {
    auto [owner, ids] = picked(ctx, "faces", kernel::EntityKind::Face, "a face it offsets");
    body = owner;
    sets.push_back({std::move(ids), ctx.num(params, "distance")});
  } else {
    const Json& given = params["sets"];
    if (!given.is_array() || given.empty()) {
      throw std::invalid_argument("select the faces to offset");
    }
    for (std::size_t k = 0; k < given.size(); ++k) {
      const auto names = namesIn(ctx, given[k].value("faces", Json::array()), kernel::EntityKind::Face, "faces");
      if (names.empty()) {
        throw std::invalid_argument("select the faces of offset set " + std::to_string(k + 1));
      }
      Body& owner = bodyFor(ctx, params, kernel::EntityKind::Face, names);
      if (body != nullptr && body != &owner) {
        throw std::invalid_argument("the offset sets are faces of one body");
      }
      body = &owner;
      sets.push_back({entityIds(owner.solid, kernel::EntityKind::Face, names, "a face it offsets"), ctx.num(given[k], "distance", "sets." + std::to_string(k) + ".")});
    }
  }
  if (body == nullptr) {
    throw std::invalid_argument("select the faces to offset");
  }
  ctx.feature.info["body"] = body->name;
  if (!params.value("partial", false)) {
    addBodies(ctx, body->solid.offsetSurface(sets, "offsetSurface:" + ctx.tag()));
    return;
  }
  std::vector<kernel::Solid::OffsetSkip> skipped;
  const auto faceNames = body->solid.faceNames();
  auto sheets = body->solid.offsetSurface(sets, "offsetSurface:" + ctx.tag(), &skipped);
  Json skippedFaces = Json::array();
  for (const auto& skip : skipped) {
    skippedFaces.push_back({{"face", faceNames[skip.face - 1]}, {"reason", skip.reason}});
  }
  ctx.feature.info["skippedFaces"] = std::move(skippedFaces);
  addBodies(ctx, std::move(sheets));
}

void applyVariableOffset(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto [body, ids] = picked(ctx, "faces", kernel::EntityKind::Face, "a face it offsets");
  if (ids.size() != 1) {
    throw std::invalid_argument("a variable offset moves one face: select one");
  }
  kernel::Solid::VariableOffset offset;
  offset.face = ids.front();
  const std::array<const char*, 4> keys{"offsetA", "offsetB", "offsetC", "offsetD"};
  for (std::size_t k = 0; k < 4; ++k) {
    offset.distances[k] = ctx.num(params, keys[k]);
  }
  if (params.contains("locations")) {
    const Json& points = params["locations"];
    if (!points.is_array() || points.size() != 4) {
      throw std::invalid_argument("a variable offset has four points");
    }
    for (std::size_t k = 0; k < 4; ++k) {
      offset.points[k] = {points[k].at(0).get<double>(), points[k].at(1).get<double>()};
    }
  }
  const std::string method = params.value("method", "cubic");
  if (method != "cubic" && method != "linear") {
    throw std::invalid_argument("a variable offset is interpolated Cubic or Linear, not " + method);
  }
  offset.cubic = method == "cubic";
  ctx.feature.info["body"] = body->name;
  std::vector<kernel::Solid> sheets;
  sheets.push_back(body->solid.variableOffset(offset, "variableOffset:" + ctx.tag()));
  addBodies(ctx, std::move(sheets));
}

void applyVariableOffsetFace(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto [body, ids] = picked(ctx, "faces", kernel::EntityKind::Face, "a face it offsets");
  if (ids.size() != 1) {
    throw std::invalid_argument("a variable offset face moves one face: select one");
  }
  const double sense = params.value("reverse", false) ? -1.0 : 1.0;
  kernel::Solid::VariableOffsetFace offset;
  offset.face = ids.front();
  offset.offset = sense * ctx.numOr(params, "offset", 0.0);
  const Json& given = params.at("boundary");
  const Json list = given.is_array() ? given : Json::array({given});
  std::list<Wire> curves;
  for (std::size_t k = 0; k < list.size(); ++k) {
    curves.push_back(ctx.wire(list[k], "region boundary " + std::to_string(k + 1)));
    offset.boundaries.push_back(&curves.back().curve);
  }
  if (params.contains("regions")) {
    const Json& regions = params["regions"];
    for (std::size_t k = 0; k < regions.size(); ++k) {
      const Json& region = regions[k];
      kernel::Solid::OffsetFaceRegion made;
      const Vec point = ctx.point(region.at("point"), "the point of region " + std::to_string(k + 1));
      made.point = {point[0], point[1], point[2]};
      made.bridge = region.value("bridge", false);
      if (!made.bridge) {
        made.offset = sense * ctx.num(region, "offset");
      }
      offset.regions.push_back(made);
    }
  }
  const std::string continuity = params.value("continuity", "g0");
  if (continuity != "g0" && continuity != "g1") {
    throw std::invalid_argument("a bridge is Connected (G0) or Tangent (G1), not " + continuity);
  }
  offset.tangent = continuity == "g1";
  const std::string output = params.value("output", "newBody");
  if (output != "newBody" && output != "original") {
    throw std::invalid_argument("the body output is a new body or the original, not " + output);
  }
  offset.original = output == "original";
  ctx.feature.info["body"] = body->name;
  kernel::Solid made = body->solid.variableOffsetFace(offset, "variableOffsetFace:" + ctx.tag());
  if (offset.original) {
    body->solid = std::move(made);
    return;
  }
  std::vector<kernel::Solid> sheets;
  sheets.push_back(std::move(made));
  addBodies(ctx, std::move(sheets));
}

void applyUnsew(Context& ctx) {
  const Json& params = ctx.feature.params;
  const std::string type = params.value("type", "edge");
  if (type != "edge" && type != "face") {
    throw std::invalid_argument("a body is unsewn along edges or around faces, not by " + type);
  }
  const bool byFaces = type == "face";
  const auto [body, ids] = picked(ctx, byFaces ? "faces" : "edges", byFaces ? kernel::EntityKind::Face : kernel::EntityKind::Edge,
                                  byFaces ? "a face it unsews" : "an edge it unsews along");
  keepFirst(ctx, body->name, byFaces ? body->solid.facesUnsewn(ids) : body->solid.unsewn(ids));
}

void applyUntrim(Context& ctx) {
  const auto [body, ids] = picked(ctx, "faces", kernel::EntityKind::Face, "a face it untrims");
  std::vector<kernel::Solid> made;
  const auto names = body->solid.faceNames();
  for (const std::uint32_t id : ids) {
    made.push_back(body->solid.untrimmedFace(id, "untrim:" + ctx.tag() + ":" + names[id - 1]));
  }
  ctx.feature.info["body"] = body->name;
  addBodies(ctx, std::move(made));
}

namespace {

// A side of a trim and extend: `edges` or `faces` of one body, or a `plane` when it may be one.
kernel::Solid::TrimSide trimSide(Context& ctx, const Json& side, const char* what, bool planeAllowed, std::string& bodyName) {
  kernel::Solid::TrimSide made;
  made.reverse = side.value("reverse", false);
  if (side.contains("plane")) {
    if (!planeAllowed) {
      throw std::invalid_argument(std::string(what) + " is a sheet here, not a plane");
    }
    made.plane = ctx.plane(side["plane"], what);
    return made;
  }
  const bool byEdges = side.contains("edges");
  if (byEdges == side.contains("faces")) {
    throw std::invalid_argument(std::string("select the edges or the faces of the ") + what);
  }
  const kernel::EntityKind kind = byEdges ? kernel::EntityKind::Edge : kernel::EntityKind::Face;
  const std::string key = byEdges ? "edges" : "faces";
  const auto names = namesIn(ctx, side[key], kind, key);
  if (names.empty()) {
    throw std::invalid_argument(std::string("select the ") + what);
  }
  Body& body = bodyFor(ctx, side, kind, names);
  (byEdges ? made.edges : made.faces) = entityIds(body.solid, kind, names, byEdges ? "an edge it extends" : "a face it trims");
  made.body = &body.solid;
  bodyName = body.name;
  return made;
}

}  // namespace

void applyTrimAndExtend(Context& ctx) {
  const Json& params = ctx.feature.params;
  const std::string type = params.value("type", "untilSelected");
  if (type != "untilSelected" && type != "makeCorner") {
    throw std::invalid_argument("a trim and extend goes until the tool or makes a corner, not " + type);
  }
  const std::string shape = params.value("shape", "naturalCurvature");
  if (shape != "naturalCurvature" && shape != "tangent") {
    throw std::invalid_argument("unknown surface extension shape: " + shape);
  }
  const auto extension = shape == "tangent" ? kernel::Solid::SheetExtension::Tangent : kernel::Solid::SheetExtension::NaturalCurvature;
  std::string targetName;
  std::string toolName;
  const auto target = trimSide(ctx, params.at("target"), "target", false, targetName);
  const auto tool = trimSide(ctx, params.at("tool"), "tool", type == "untilSelected", toolName);
  if (!target.body->sheet()) {
    throw std::invalid_argument("the target is a solid: only a sheet is trimmed and extended");
  }
  if (type == "untilSelected") {
    keepFirst(ctx, targetName, kernel::Solid::trimmedToTool(target, tool, extension));
    return;
  }
  if (!tool.body->sheet()) {
    throw std::invalid_argument("the tool is a solid: a corner is made between two sheets");
  }
  auto made = kernel::Solid::cornered(target, tool, extension);
  std::erase_if(ctx.state.bodies, [&](const Body& body) { return body.name == toolName; });
  ctx.feature.info["tool"] = toolName;
  keepFirst(ctx, targetName, std::move(made));
}

void applyPatch(Context& ctx) {
  const Json& params = ctx.feature.params;
  const std::string targetName = bodyNameOf(params.at("target"));
  const std::string toolName = bodyNameOf(params.at("tool"));
  if (targetName == toolName) {
    throw std::invalid_argument("a body cannot patch itself");
  }
  Body* target = findBody(ctx.state.bodies, targetName);
  if (target == nullptr) {
    throw std::runtime_error("the target body no longer exists");
  }
  const Body& tool = sheetNamed(ctx, params["tool"], "the tool sheet");
  kernel::Solid result = target->solid.patched(tool.solid, params.value("reverse", false), params.contains("tolerance") ? ctx.num(params, "tolerance") : 0.01);
  ctx.feature.info["kind"] = result.sheet() ? "sheet" : "solid";
  ctx.feature.info["body"] = targetName;
  target->solid = std::move(result);
  std::erase_if(ctx.state.bodies, [&](const Body& body) { return body.name == toolName; });
}

namespace {

kernel::Solid::Continuity continuityOf(const Json& holder, const char* key, const std::string& fallback) {
  const std::string given = holder.value(key, fallback);
  if (given == "G0") {
    return kernel::Solid::Continuity::G0;
  }
  if (given == "G1") {
    return kernel::Solid::Continuity::G1;
  }
  if (given == "G2") {
    return kernel::Solid::Continuity::G2;
  }
  throw std::invalid_argument("a continuity is G0, G1 or G2, not " + given);
}

// The body a curve reference takes its edges from, when it takes them from one.
const kernel::Solid* supportOf(Context& ctx, const Json& ref, const std::string& what) {
  const auto type = ref.value("type", "");
  if (type == "edge" && !ref.contains("curve")) {
    return &ctx.entity(ref, kernel::EntityKind::Edge, what).body->solid;
  }
  if (type == "rule" && ref.contains("face")) {
    const Json& face = ref["face"];
    return &ctx.entity(face.is_string() ? Json{{"type", "face"}, {"name", face}} : face, kernel::EntityKind::Face, what).body->solid;
  }
  if (type == "rule" && ref.contains("body")) {
    const Body* body = findBody(ctx.state.bodies, bodyNameOf(ref["body"]));
    return body != nullptr ? &body->solid : nullptr;
  }
  return nullptr;
}

// Each reference with the continuity it asks for, the default otherwise.
struct Sides {
  std::vector<Wire> wires;
  std::vector<kernel::Solid::FillSide> sides;
};

Sides sidesOf(Context& ctx, const Json& refs, kernel::Solid::Continuity fallback, const std::string& what) {
  Sides made;
  const Json list = refs.is_array() ? refs : Json::array({refs});
  made.wires.reserve(list.size());
  for (const Json& ref : list) {
    made.wires.push_back(ctx.wire(ref, what));
    kernel::Solid::FillSide side;
    side.curve = &made.wires.back().curve;
    side.support = supportOf(ctx, ref, what);
    side.continuity = ref.contains("continuity") ? continuityOf(ref, "continuity", "G0") : fallback;
    made.sides.push_back(side);
  }
  return made;
}

kernel::Solid::ConstraintFaces constraintFacesOf(Context& ctx) {
  kernel::Solid::ConstraintFaces constraints;
  const Json& params = ctx.feature.params;
  if (params.contains("constraintFaces") && !(params["constraintFaces"].is_array() && params["constraintFaces"].empty())) {
    const auto [body, ids] = picked(ctx, "constraintFaces", kernel::EntityKind::Face, "a constraint face");
    constraints.owner = &body->solid;
    constraints.faces = ids;
  }
  return constraints;
}

void addSheet(Context& ctx, kernel::Solid made) {
  std::vector<kernel::Solid> tools;
  tools.push_back(std::move(made));
  combineTools(ctx, std::move(tools), {}, "none");
}

}  // namespace

void applyFillSurface(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Json& boundary = params.at("boundary");
  if (!boundary.is_array() || boundary.empty()) {
    throw std::invalid_argument("select the curves or edges of the boundary");
  }
  const Sides sides = sidesOf(ctx, boundary, continuityOf(params, "continuity", "G0"), "the boundary");
  std::vector<std::array<double, 3>> points;
  for (const Json& ref : params.value("points", Json::array())) {
    points.push_back(ctx.point(ref, "a point to pass through"));
  }
  addSheet(ctx, kernel::Solid::fillSurface(sides.sides, points, "fillSurface:" + ctx.tag(), constraintFacesOf(ctx)));
}

void applyNSidedSurface(Context& ctx) {
  const Json& params = ctx.feature.params;
  const std::string type = params.value("type", "trimmed");
  if (type != "trimmed" && type != "triangular") {
    throw std::invalid_argument("an n-sided surface is trimmed or triangular, not " + type);
  }
  const Json& boundary = params.at("boundary");
  if (!boundary.is_array() || boundary.empty()) {
    throw std::invalid_argument("select the curves or edges of the outer loop");
  }
  const Sides sides = sidesOf(ctx, boundary, continuityOf(params, "continuity", "G0"), "the outer loop");
  std::optional<std::array<double, 3>> center;
  if (params.contains("center")) {
    center = ctx.point(params["center"], "the centre");
  }
  const std::string prefix = "nSidedSurface:" + ctx.tag();
  const auto slider = [&](const char* key) {
    const double value = params.value(key, 50.0);
    if (!(value >= 0.0 && value <= 100.0)) {
      throw std::invalid_argument(std::string(key) + " is a slider of 0 to 100");
    }
    return value;
  };
  if (type == "trimmed") {
    addSheet(ctx, kernel::Solid::nSidedTrimmed(sides.sides, center, prefix, constraintFacesOf(ctx), slider("centerFlat")));
    return;
  }
  kernel::Solid::CenterControl control;
  const std::string mode = params.value("centerControl", "position");
  if (mode != "position" && mode != "tilting") {
    throw std::invalid_argument("the centre control is position or tilting, not " + mode);
  }
  control.mode = mode == "tilting" ? kernel::Solid::CenterControl::Mode::Tilting : kernel::Solid::CenterControl::Mode::Position;
  control.x = slider("centerX");
  control.y = slider("centerY");
  control.z = slider("centerZ");
  control.flat = slider("centerFlat");
  addSheet(ctx, kernel::Solid::nSidedTriangular(sides.sides, center, prefix, constraintFacesOf(ctx), control));
}

void applyBridgeSurface(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Sides first = sidesOf(ctx, params.at("edge1"), continuityOf(params, "continuity1", "G1"), "the first edge");
  const Sides second = sidesOf(ctx, params.at("edge2"), continuityOf(params, "continuity2", "G1"), "the second edge");
  if (first.sides.size() != 1 || second.sides.size() != 1) {
    throw std::invalid_argument("a bridge joins one edge to one edge");
  }
  kernel::Solid::BridgeOptions options;
  options.reverse = params.value("reverse", false);
  options.magnitude1 = ctx.numOr(params, "magnitude1", 1.0);
  options.magnitude2 = ctx.numOr(params, "magnitude2", 1.0);
  const std::string control = params.value("tangentControl", "constant");
  if (control != "constant" && control != "linear") {
    throw std::invalid_argument("the tangent control of a bridge is constant or linear");
  }
  options.linear = control == "linear";
  options.magnitude1End = ctx.numOr(params, "magnitude1End", options.magnitude1);
  options.magnitude2End = ctx.numOr(params, "magnitude2End", options.magnitude2);
  const std::string flow = params.value("flow", "perpendicular");
  if (flow == "notSpecified") {
    options.flow = kernel::Solid::BridgeOptions::Flow::NotSpecified;
  } else if (flow == "isoparametric") {
    options.flow = kernel::Solid::BridgeOptions::Flow::Isoparametric;
  } else if (flow != "perpendicular") {
    throw std::invalid_argument("the flow direction of a bridge is notSpecified, isoparametric or perpendicular");
  }
  options.start1 = ctx.numOr(params, "limit1Start", 0.0) / 100.0;
  options.end1 = ctx.numOr(params, "limit1End", 100.0) / 100.0;
  options.offset1 = ctx.numOr(params, "limit1Offset", 0.0) / 100.0;
  options.start2 = ctx.numOr(params, "limit2Start", 0.0) / 100.0;
  options.end2 = ctx.numOr(params, "limit2End", 100.0) / 100.0;
  options.offset2 = ctx.numOr(params, "limit2Offset", 0.0) / 100.0;
  addSheet(ctx, kernel::Solid::bridge(first.sides.front(), second.sides.front(), options, "bridgeSurface:" + ctx.tag()));
}

namespace {

struct LawKeys {
  const char* law;
  const char* start;
  const char* end;
  std::string named;
  double fallback;
};

std::function<double(double)> multiTransition(Context& ctx, const Json& points, const std::string& named) {
  if (!points.is_array() || points.size() < 2) {
    throw std::invalid_argument("a multi-transition " + named + " law has a point at the start of the curve and one at its end");
  }
  std::vector<double> at;
  std::vector<double> values;
  std::vector<std::string> transitions;
  for (const Json& point : points) {
    at.push_back(ctx.numOr(point, "percent", 0.0) / 100.0);
    values.push_back(ctx.num(point, "value"));
    transitions.push_back(point.value("transition", "linear"));
  }
  if (at.front() != 0.0 || at.back() != 1.0) {
    throw std::invalid_argument("a multi-transition " + named + " law starts at 0% of the curve and ends at 100%");
  }
  const std::size_t last = at.size() - 1;
  for (std::size_t k = 0; k < last; ++k) {
    if (!(at[k + 1] > at[k])) {
      throw std::invalid_argument("the points of a multi-transition " + named + " law go along the curve, each past the one before");
    }
    const std::string& transition = transitions[k];
    if (transition != "constant" && transition != "linear" && transition != "blend" && transition != "minMax") {
      throw std::invalid_argument("a transition is constant, linear, blend or minMax, not " + transition);
    }
    if (transition == "constant" && values[k + 1] != values[k]) {
      throw std::invalid_argument("a constant transition of the " + named + " law keeps its value up to the next point: give it the same value");
    }
  }
  // Blend takes at each point the slope through its two neighbours, one-sided at the ends.
  std::vector<double> slopes(at.size());
  for (std::size_t k = 0; k <= last; ++k) {
    const std::size_t before = k == 0 ? 0 : k - 1;
    const std::size_t after = k == last ? last : k + 1;
    slopes[k] = (values[after] - values[before]) / (at[after] - at[before]);
  }
  return [at, values, transitions, slopes, last](double s) {
    std::size_t k = 0;
    while (k + 1 < last && s > at[k + 1]) {
      ++k;
    }
    const double width = at[k + 1] - at[k];
    const double u = std::clamp((s - at[k]) / width, 0.0, 1.0);
    const std::string& transition = transitions[k];
    if (transition == "constant") {
      return values[k];
    }
    if (transition == "linear") {
      return values[k] + (values[k + 1] - values[k]) * u;
    }
    const double m0 = transition == "blend" ? slopes[k] * width : 0.0;
    const double m1 = transition == "blend" ? slopes[k + 1] * width : 0.0;
    const double u2 = u * u;
    const double u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * values[k] + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * values[k + 1] + (u3 - u2) * m1;
  };
}

std::function<double(double)> lawOf(Context& ctx, const LawKeys& keys) {
  const Json& params = ctx.feature.params;
  const std::string law = params.value(keys.law, "constant");
  const std::string base = keys.start;
  if (law == "constant" || law == "linear" || law == "cubic") {
    const double start = ctx.numOr(params, keys.start, keys.fallback);
    const double end = law == "constant" ? start : ctx.numOr(params, keys.end, start);
    if (law == "cubic") {
      return [start, end](double s) { return start + (end - start) * s * s * (3.0 - 2.0 * s); };
    }
    return [start, end](double s) { return start + (end - start) * s; };
  }
  if (law == "equation") {
    const std::string parameter = params.value(base + "Parameter", std::string("t"));
    if (!model::Expressions::validName(parameter)) {
      throw std::invalid_argument("the parameter of the " + keys.named + " law is a name, not " + parameter);
    }
    const std::string function = params.value(base + "Function", std::string());
    if (function.empty()) {
      throw std::invalid_argument("give the function of the " + keys.named + " law, of " + parameter + " from 0 to 1 along the curve");
    }
    const Expressions& expressions = ctx.expressions;
    auto at = [&expressions, parameter, function](double s) {
      std::ostringstream number;
      number << std::fixed << std::setprecision(15) << s;
      return expressions.evaluate(model::Expressions::renamed(function, parameter, "(" + number.str() + ")"));
    };
    at(0.0);
    return at;
  }
  if (law == "lawCurve") {
    if (!params.contains(base + "Curve") || !params.contains(base + "BaseLine")) {
      throw std::invalid_argument("select the law curve and the base line of the " + keys.named + " law");
    }
    const Sides curve = sidesOf(ctx, params.at(base + "Curve"), kernel::Solid::Continuity::G0, "the law curve");
    const Sides line = sidesOf(ctx, params.at(base + "BaseLine"), kernel::Solid::Continuity::G0, "the base line");
    if (line.sides.size() != 1) {
      throw std::invalid_argument("the base line of a law curve is one straight line");
    }
    return kernel::Solid::lawOfCurve(curve.sides, line.sides.front(), params.value(base + "Reverse", false));
  }
  if (law == "multiTransition") {
    return multiTransition(ctx, params.value(base + "Points", Json::array()), keys.named);
  }
  throw std::invalid_argument("a law is constant, linear, cubic, equation, lawCurve or multiTransition, not " + law);
}

}  // namespace

void applyLawExtension(Context& ctx) {
  const Json& params = ctx.feature.params;
  const std::string type = params.value("type", "face");
  if (type != "face" && type != "vector") {
    throw std::invalid_argument("the reference of an extension is face or vector, not " + type);
  }
  kernel::Solid::LawExtensionOptions options;
  options.alongVector = type == "vector";
  const Sides base = sidesOf(ctx, params.at("curve"), options.alongVector ? kernel::Solid::Continuity::G0 : kernel::Solid::Continuity::G1, "the base curve");
  if (options.alongVector) {
    const Json& vector = params.at("vector");
    options.vector = unit(vector.is_array() ? ctx.vec(vector, "the reference vector") : ctx.axis(vector, "the reference vector").direction, "the reference vector");
  }
  options.length = lawOf(ctx, {"lengthLaw", "length", "endLength", "length", 10.0});
  options.angle = lawOf(ctx, {"angleLaw", "angle", "endAngle", "angle", 0.0});
  const std::string side = params.value("side", "one");
  if (side != "one" && side != "symmetric" && side != "asymmetric") {
    throw std::invalid_argument("the side of an extension is one, symmetric or asymmetric, not " + side);
  }
  options.symmetric = side == "symmetric";
  if (side == "asymmetric") {
    options.otherLength = lawOf(ctx, {"otherLengthLaw", "otherLength", "otherEndLength", "other length", 10.0});
  }
  if (!options.alongVector && params.contains("faces") && !(params["faces"].is_array() && params["faces"].empty())) {
    const auto [body, ids] = picked(ctx, "faces", kernel::EntityKind::Face, "a face of the extension");
    options.faces.owner = &body->solid;
    options.faces.faces = ids;
  }
  addSheet(ctx, kernel::Solid::lawExtension(base.sides, options, "lawExtension:" + ctx.tag()));
}

void applyGlobalShaping(Context& ctx) {
  const Json& params = ctx.feature.params;
  const std::string type = params.value("type", "byCurve");
  if (type != "byCurve") {
    throw std::invalid_argument("a global shaping is By Curve, not " + type);
  }
  Body& body = bodyFor(ctx, params, kernel::EntityKind::Face, {});
  const Wire base = ctx.wires(params.at("baseCurve"), "the base curve");
  const Wire control = ctx.wires(params.at("controlCurve"), "the control curve");
  kernel::Solid::CurveShaping shaping;
  shaping.base = &base.curve;
  shaping.control = &control.curve;
  shaping.keepBaseLength = params.value("keepBaseLength", true);
  shaping.start = ctx.numOr(params, "startPercent", 0.0) / 100.0;
  shaping.twist = lawOf(ctx, {"twistLaw", "twist", "endTwist", "twist", 0.0});
  shaping.tolerance = ctx.numOr(params, "tolerance", 0.01);
  if (params.contains("bodyType")) {
    const std::string bodyType = params["bodyType"].get<std::string>();
    if (bodyType != "solid" && bodyType != "sheet") {
      throw std::invalid_argument("unknown body type: " + bodyType);
    }
    shaping.solid = bodyType == "solid";
  }
  double deviation = 0.0;
  kernel::Solid shaped = body.solid.shapedByCurve(shaping, &deviation);
  ctx.feature.info["deviation"] = deviation;
  if (params.value("keepInput", false)) {
    ctx.feature.info["source"] = body.name;
    std::vector<kernel::Solid> made;
    made.push_back(std::move(shaped));
    addBodies(ctx, std::move(made));
    return;
  }
  ctx.feature.info["body"] = body.name;
  body.solid = std::move(shaped);
}

void applyFaceBlend(Context& ctx) {
  const Json& params = ctx.feature.params;
  std::array<kernel::Solid::BlendFaces, 2> sides;
  std::array<std::string, 2> bodyNames;
  for (std::size_t k = 0; k < 2; ++k) {
    const std::string key = k == 0 ? "face1" : "face2";
    const Json& side = params.at(key);
    const auto names = namesIn(ctx, side.at("faces"), kernel::EntityKind::Face, key + ".faces");
    if (names.empty()) {
      throw std::invalid_argument(k == 0 ? "select the first set of faces" : "select the second set of faces");
    }
    Body& body = bodyFor(ctx, side, kernel::EntityKind::Face, names);
    sides[k] = {&body.solid, entityIds(body.solid, kernel::EntityKind::Face, names, "a face it blends"), side.value("reverse", false)};
    bodyNames[k] = body.name;
  }
  const bool trim = params.value("trim", true);
  kernel::Solid::BlendShape shape;
  const std::string kind = params.value("shape", "circular");
  const bool asymmetric = kind == "tangentAsymmetric" || kind == "curvatureAsymmetric";
  const auto rhoLaw = [&] {
    if (params.value("rhoLaw", "constant") != "constant") {
      shape.rhoLaw = lawOf(ctx, {"rhoLaw", "rho", "endRho", "rho", 0.5});
    }
  };
  if (kind == "conic" || kind == "tangentAsymmetric") {
    shape.kind = kernel::Solid::BlendShape::Kind::Conic;
    const std::string method = params.value("conicMethod", "boundaryAndRho");
    if (method == "boundaryAndCenter") {
      shape.conic.method = kernel::ConicSection::Method::BoundaryAndCenter;
    } else if (method == "centerAndRho") {
      shape.conic.method = kernel::ConicSection::Method::CenterAndRho;
    } else if (method != "boundaryAndRho") {
      throw std::invalid_argument("unknown conic method of face blend: " + method);
    }
    if (asymmetric && shape.conic.method != kernel::ConicSection::Method::BoundaryAndRho) {
      throw std::invalid_argument("a tangent asymmetric face blend is by its offsets and rho");
    }
    rhoLaw();
    if (shape.conic.method != kernel::ConicSection::Method::BoundaryAndCenter) shape.conic.rho = shape.rhoLaw ? ctx.numOr(params, "rho", 0.5) : ctx.num(params, "rho");
    if (shape.conic.method != kernel::ConicSection::Method::BoundaryAndRho) shape.conic.centerRadius = ctx.num(params, "centerRadius");
  } else if (kind == "curvature" || kind == "curvatureAsymmetric") {
    shape.kind = kernel::Solid::BlendShape::Kind::Curvature;
    shape.depth = ctx.num(params, "depth");
  } else if (kind != "circular") {
    throw std::invalid_argument("unknown shape of face blend: " + kind);
  }
  const bool fromCenter = shape.kind == kernel::Solid::BlendShape::Kind::Conic && shape.conic.method == kernel::ConicSection::Method::CenterAndRho;
  if (asymmetric) shape.secondOffset = ctx.num(params, "offset2");
  const double radius = fromCenter ? 0.0 : ctx.num(params, asymmetric ? "offset1" : "radius");
  if (asymmetric && !(shape.secondOffset > 0.0)) {
    throw std::invalid_argument("the offsets of an asymmetric face blend must be strictly positive");
  }
  kernel::Solid made = kernel::Solid::faceBlended(sides[0], sides[1], radius, trim, "faceBlend:" + ctx.tag(), shape);
  if (!trim) {
    addSheet(ctx, std::move(made));
    return;
  }
  ctx.feature.info["kind"] = made.sheet() ? "sheet" : "solid";
  findBody(ctx.state.bodies, bodyNames[0])->solid = std::move(made);
  if (bodyNames[1] != bodyNames[0]) {
    std::erase_if(ctx.state.bodies, [&](const Body& body) { return body.name == bodyNames[1]; });
    ctx.feature.info["tool"] = bodyNames[1];
  }
  ctx.feature.info["body"] = bodyNames[0];
}

void applyThroughCurveMesh(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Json continuity = params.value("continuity", Json::object());
  constexpr std::array<const char*, 4> bounding{"firstPrimary", "lastPrimary", "firstCross", "lastCross"};
  if (!continuity.is_object()) {
    throw std::invalid_argument("the continuity of a curve mesh is an object of firstPrimary, lastPrimary, firstCross and lastCross");
  }
  for (const auto& entry : continuity.items()) {
    if (std::find_if(bounding.begin(), bounding.end(), [&](const char* key) { return entry.key() == key; }) == bounding.end()) {
      throw std::invalid_argument("the continuity of a curve mesh is given for firstPrimary, lastPrimary, firstCross and lastCross, not " + entry.key());
    }
  }
  struct Set {
    std::vector<Wire> wires;
    std::vector<kernel::Solid::FillSide> sides;
  };
  const auto setOf = [&](const char* key, const char* noun, const char* first, const char* last) {
    const std::size_t points = std::string(key) == "primaries" ? params.count("startPoint") + params.count("endPoint") : 0;
    if (!params.contains(key) || !params[key].is_array() || params[key].empty() || params[key].size() + points < 2) {
      throw std::invalid_argument(std::string("a curve mesh needs two ") + noun + " curves at least");
    }
    const Json& given = params[key];
    Set set;
    set.wires.reserve(given.size());
    for (std::size_t k = 0; k < given.size(); ++k) {
      const std::string what = std::string(noun) + " " + std::to_string(k + 1);
      set.wires.push_back(ctx.wires(given[k], what));
      kernel::Solid::FillSide side;
      side.curve = &set.wires.back().curve;
      const char* bound = k == 0 ? first : (k + 1 == given.size() ? last : nullptr);
      side.continuity = bound != nullptr ? continuityOf(continuity, bound, "G0") : kernel::Solid::Continuity::G0;
      if (side.continuity != kernel::Solid::Continuity::G0) {
        // Past G0 every reference of the curve is an edge of the one sheet whose faces it leaves.
        const Json refs = given[k].is_array() ? given[k] : Json::array({given[k]});
        for (const Json& ref : refs) {
          const kernel::Solid* support = supportOf(ctx, ref, what);
          if (support == nullptr) {
            throw std::invalid_argument(what + " takes " + bound + " continuity from the face of an edge of a sheet, and is not such an edge");
          }
          if (side.support != nullptr && side.support != support) {
            throw std::invalid_argument(what + " takes its edges from several bodies: past G0 they are edges of one sheet");
          }
          side.support = support;
        }
      }
      set.sides.push_back(side);
    }
    return set;
  };
  const Set primaries = setOf("primaries", "primary", "firstPrimary", "lastPrimary");
  const Set crosses = setOf("crosses", "cross", "firstCross", "lastCross");
  const double tolerance = ctx.numOr(params, "tolerance", 0.01);
  kernel::Solid::MeshOptions options;
  const std::string emphasis = params.value("emphasis", "both");
  if (emphasis == "primary") {
    options.emphasis = kernel::Solid::MeshOptions::Emphasis::Primary;
  } else if (emphasis == "cross") {
    options.emphasis = kernel::Solid::MeshOptions::Emphasis::Cross;
  } else if (emphasis != "both") {
    throw std::invalid_argument("the emphasis of a curve mesh is both, primary or cross, not " + emphasis);
  }
  if (params.contains("startPoint")) {
    options.startPoint = ctx.point(params["startPoint"], "the point before the first primary");
  }
  if (params.contains("endPoint")) {
    options.endPoint = ctx.point(params["endPoint"], "the point after the last primary");
  }
  std::optional<Wire> spine;
  if (params.contains("spine")) {
    spine = ctx.wires(params["spine"], "the spine");
    options.spine = &spine->curve;
  }
  // A mesh that closes round is a solid unless asked for a sheet; older documents hold only open meshes.
  options.sheet = !solidBodyType(params, true);
  addSheet(ctx, kernel::Solid::throughCurveMesh(primaries.sides, crosses.sides, tolerance, "throughCurveMesh:" + ctx.tag(), options));
}

void applyPatchOpenings(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto continuity = continuityOf(params, "continuity", "G0");
  const Json edges = params.value("edges", Json::array());
  Body* body = nullptr;
  std::vector<std::uint32_t> ids;
  if (!edges.empty()) {
    const auto names = namesIn(ctx, edges, kernel::EntityKind::Edge, "edges");
    body = &bodyFor(ctx, params, kernel::EntityKind::Edge, names);
    ids = entityIds(body->solid, kernel::EntityKind::Edge, names, "an edge of an opening");
    if (!body->solid.sheet()) {
      throw std::invalid_argument("only the openings of a sheet are patched: the body is a solid");
    }
  } else {
    body = &onlySheetOr(ctx, params, "the sheet to patch");
  }
  kernel::Solid result = body->solid.openingsPatched(ids, continuity, "patchOpenings:" + ctx.tag());
  ctx.feature.info["kind"] = result.sheet() ? "sheet" : "solid";
  ctx.feature.info["body"] = body->name;
  body->solid = std::move(result);
}

}  // namespace model::replay
