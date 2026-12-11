// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "step_parts.hpp"

#include <cmath>
#include <numbers>
#include <optional>
#include <stdexcept>
#include <utility>

#include "kernel/curve.hpp"

namespace stepparts {
namespace {

using kernel::Curve;
using kernel::Solid;
using V3 = std::array<double, 3>;
using Bodies = std::vector<Solid>;
using std::numbers::pi;

Bodies one(Solid solid) {
  Bodies bodies;
  bodies.push_back(std::move(solid));
  return bodies;
}

Solid block(const V3& origin, double dx, double dy, double dz, const std::string& name) { return Solid::box(origin, dx, dy, dz, name); }

Solid rod(const V3& base, const V3& axis, double radius, double height, const std::string& name) {
  return Solid::cylinder(base, axis, radius, height, name);
}

std::vector<const Solid*> pointers(const Bodies& tools) {
  std::vector<const Solid*> all;
  all.reserve(tools.size());
  for (const Solid& tool : tools) {
    all.push_back(&tool);
  }
  return all;
}

// One boolean for all the tools when the engine accepts it, one by one otherwise, as a feature would.
Solid combined(const Solid& body, const Bodies& tools, bool unite) {
  const std::vector<const Solid*> all = pointers(tools);
  if (std::optional<Solid> at = body.combinedAtOnce(all, unite)) {
    return std::move(*at);
  }
  Solid result = body.copy();
  for (const Solid& tool : tools) {
    result = unite ? result.united(tool) : result.subtracted(tool);
  }
  return result;
}

Solid cut(const Solid& body, const Bodies& tools) { return combined(body, tools, false); }
Solid joined(const Solid& body, const Bodies& tools) { return combined(body, tools, true); }

// Every edge between two faces: the seam of a closed face cannot be blended.
std::vector<std::uint32_t> allEdges(const Solid& solid) {
  std::vector<std::uint32_t> ids;
  for (std::uint32_t id = 1; id <= solid.edgeCount(); ++id) {
    if (solid.neighbours(kernel::EntityKind::Edge, id, kernel::EntityKind::Face).size() == 2) {
      ids.push_back(id);
    }
  }
  return ids;
}

std::uint32_t faceAt(const Solid& solid, const V3& point) { return solid.nearestFace(point).face; }

kernel::Frame frameAt(const V3& origin, const V3& x, const V3& y) {
  const V3 normal{x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]};
  return kernel::Frame{origin, x, y, normal};
}

kernel::ProfileCurve line(std::uint32_t entity, double ax, double ay, double bx, double by) {
  kernel::ProfileCurve curve;
  curve.entity = entity;
  curve.a = {ax, ay};
  curve.b = {bx, by};
  return curve;
}

kernel::ProfileCurve arc(std::uint32_t entity, const std::array<double, 2>& centre, const std::array<double, 2>& a, const std::array<double, 2>& b) {
  kernel::ProfileCurve curve;
  curve.entity = entity;
  curve.kind = kernel::ProfileCurve::Kind::Arc;
  curve.centre = centre;
  curve.a = a;
  curve.b = b;
  return curve;
}

kernel::ProfileCurve circle(std::uint32_t entity, double x, double y, double radius) {
  kernel::ProfileCurve curve;
  curve.entity = entity;
  curve.kind = kernel::ProfileCurve::Kind::Circle;
  curve.centre = {x, y};
  curve.radius = radius;
  return curve;
}

kernel::Profile polygonProfile(const kernel::Frame& frame, const std::vector<std::array<double, 2>>& corners) {
  kernel::Profile profile;
  profile.frame = frame;
  for (std::size_t k = 0; k < corners.size(); ++k) {
    const auto& a = corners[k];
    const auto& b = corners[(k + 1) % corners.size()];
    profile.curves.push_back(line(static_cast<std::uint32_t>(k + 1), a[0], a[1], b[0], b[1]));
  }
  return profile;
}

Solid extruded(const kernel::Profile& profile, double length, const std::string& name) {
  return Solid::extrude(profile, 0.0, length, name, profile.frame.normal);
}

// A slot of width 2 `radius`, its centres `length` apart, cut `depth` down from the height z.
Solid slot(double x, double y, double z, double length, double radius, double depth, const std::string& name) {
  kernel::Profile profile;
  profile.frame = frameAt({0.0, 0.0, z + 1.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0});
  const double h = length / 2.0;
  profile.curves = {line(1, x - h, y - radius, x + h, y - radius), arc(2, {x + h, y}, {x + h, y - radius}, {x + h, y + radius}),
                    line(3, x + h, y + radius, x - h, y + radius), arc(4, {x - h, y}, {x - h, y + radius}, {x - h, y - radius})};
  return Solid::extrude(profile, 0.0, -(depth + 1.0), name, profile.frame.normal);
}

Bodies holesGrid(double sizeX, double sizeY, double thickness, int columns, int rows, double radius) {
  const Solid plate = block({0.0, 0.0, 0.0}, sizeX, sizeY, thickness, "plate");
  Bodies holes;
  const double stepX = sizeX / columns;
  const double stepY = sizeY / rows;
  for (int i = 0; i < columns; ++i) {
    for (int j = 0; j < rows; ++j) {
      holes.push_back(rod({stepX * (i + 0.5), stepY * (j + 0.5), -1.0}, {0.0, 0.0, 1.0}, radius, thickness + 2.0, "hole"));
    }
  }
  return one(cut(plate, holes));
}

Bodies pocketBlock() {
  const Solid body = block({0.0, 0.0, 0.0}, 100.0, 60.0, 30.0, "block");
  return one(body.subtracted(block({30.0, 20.0, 20.0}, 40.0, 20.0, 11.0, "pocket")));
}

Bodies machinedBlock() {
  const double top = 40.0;
  Solid body = block({0.0, 0.0, 0.0}, 120.0, 80.0, top, "block");
  Bodies tools;
  tools.push_back(block({10.0, 10.0, 25.0}, 30.0, 25.0, 16.0, "pocket1"));
  tools.push_back(block({70.0, 45.0, 30.0}, 40.0, 25.0, 11.0, "pocket2"));
  for (int k = 0; k < 6; ++k) {
    tools.push_back(rod({15.0 + 18.0 * k, 70.0, -1.0}, {0.0, 0.0, 1.0}, 4.0, top + 2.0, "through"));
  }
  for (int k = 0; k < 4; ++k) {
    const double x = 55.0 + 18.0 * k;
    tools.push_back(rod({x, 15.0, -1.0}, {0.0, 0.0, 1.0}, 4.0, top + 2.0, "bore"));
    tools.push_back(rod({x, 15.0, top - 8.0}, {0.0, 0.0, 1.0}, 7.0, 9.0, "counterbore"));
  }
  tools.push_back(slot(30.0, 50.0, top, 20.0, 4.0, top + 1.0, "slot1"));
  tools.push_back(slot(60.0, 32.0, top, 30.0, 3.0, 12.0, "slot2"));
  return one(cut(body, tools));
}

Bodies blendedBlock() {
  const Solid body = block({0.0, 0.0, 0.0}, 80.0, 60.0, 40.0, "block");
  return one(body.filletEdges(allEdges(body), 5.0));
}

Bodies chamferedBlock() {
  const Solid body = block({0.0, 0.0, 0.0}, 80.0, 60.0, 40.0, "block");
  return one(body.chamferEdges(allEdges(body), 3.0).subtracted(rod({40.0, 30.0, -1.0}, {0.0, 0.0, 1.0}, 10.0, 42.0, "bore")));
}

Bodies variableBlend() {
  const Solid body = block({0.0, 0.0, 0.0}, 100.0, 50.0, 40.0, "block");
  std::optional<std::uint32_t> along;
  for (const std::uint32_t id : allEdges(body)) {
    const kernel::EdgeGeometry edge = body.edgeGeometry(id);
    if (edge.kind == kernel::EdgeGeometry::Kind::Line && std::abs(edge.direction[0]) > 0.99 && std::abs(edge.start[1]) < 1e-9 &&
        std::abs(edge.start[2] - 40.0) < 1e-9) {
      along = id;
    }
  }
  if (!along) {
    throw std::runtime_error("no top front edge");
  }
  kernel::BlendSet set;
  set.edges = {*along};
  set.radius = 3.0;
  set.points = {kernel::RadiusPoint{*along, 0.5, 12.0}};
  const std::array<kernel::BlendSet, 1> sets{set};
  return one(body.filletEdges(sets, "variable"));
}

Bodies smallBlendOnLarge() {
  const Solid body = block({0.0, 0.0, 0.0}, 1000.0, 600.0, 400.0, "block");
  return one(body.filletEdges(allEdges(body), 0.1));
}

Bodies pocketChains() {
  const Solid body = block({0.0, 0.0, 0.0}, 100.0, 70.0, 30.0, "block")
                         .subtracted(block({25.0, 20.0, 15.0}, 50.0, 30.0, 16.0, "pocket"))
                         .subtracted(rod({12.0, 12.0, -1.0}, {0.0, 0.0, 1.0}, 4.0, 32.0, "hole"));
  return one(body.filletEdges(allEdges(body), 1.0));
}

Solid hollowBox(double wall, double blend, bool blendAll) {
  Solid body = block({0.0, 0.0, 0.0}, 100.0, 80.0, 50.0, "box");
  if (blend > 0.0) {
    std::vector<std::uint32_t> edges;
    for (const std::uint32_t id : allEdges(body)) {
      if (blendAll || std::abs(body.edgeGeometry(id).direction[2]) > 0.99) {
        edges.push_back(id);
      }
    }
    body = body.filletEdges(edges, blend);
  }
  const std::array<std::uint32_t, 1> open{faceAt(body, {50.0, 40.0, 50.0})};
  return body.shelled(open, wall, false, "shell");
}

Bodies bracket() {
  const double t = 1.5;
  const double inner = 2.0;
  const double outer = inner + t;
  const double width = 50.0;
  kernel::Profile profile;
  profile.frame = frameAt({0.0, 0.0, 0.0}, {1.0, 0.0, 0.0}, {0.0, 0.0, 1.0});
  profile.curves = {arc(1, {outer, outer}, {0.0, outer}, {outer, 0.0}),
                    line(2, outer, 0.0, 40.0, 0.0),
                    line(3, 40.0, 0.0, 40.0, t),
                    line(4, 40.0, t, outer, t),
                    arc(5, {outer, outer}, {t, outer}, {outer, t}),
                    line(6, t, outer, t, 30.0),
                    line(7, t, 30.0, 0.0, 30.0),
                    line(8, 0.0, 30.0, 0.0, outer)};
  const Solid body = Solid::extrude(profile, 0.0, -width, "bracket", profile.frame.normal);
  Bodies holes;
  for (const double y : {12.0, 38.0}) {
    holes.push_back(rod({25.0, y, -1.0}, {0.0, 0.0, 1.0}, 2.5, t + 2.0, "base"));
    holes.push_back(rod({-1.0, y, 20.0}, {1.0, 0.0, 0.0}, 2.5, t + 2.0, "upright"));
  }
  return one(cut(body, holes));
}

Bodies ribbedPlate() {
  const Solid plate = block({0.0, 0.0, 0.0}, 200.0, 100.0, 3.0, "plate");
  Bodies ribs;
  for (int k = 1; k <= 9; ++k) {
    ribs.push_back(block({20.0 * k - 0.5, 1.5, 3.0}, 1.0, 97.0, 20.0, "rib"));
  }
  ribs.push_back(block({0.0, 0.0, 3.0}, 200.0, 1.5, 20.0, "wall"));
  ribs.push_back(block({0.0, 98.5, 3.0}, 200.0, 1.5, 20.0, "wall"));
  ribs.push_back(block({0.0, 1.5, 3.0}, 1.5, 97.0, 20.0, "wall"));
  ribs.push_back(block({198.5, 1.5, 3.0}, 1.5, 97.0, 20.0, "wall"));
  ribs.push_back(block({1.5, 49.5, 3.0}, 197.0, 1.0, 12.0, "spine"));
  return one(joined(plate, ribs));
}

Solid turned(const std::vector<std::pair<double, double>>& outline, const std::string& name) {
  std::vector<kernel::OutlinePoint> points;
  points.reserve(outline.size());
  int rank = 0;
  for (const auto& [radius, along] : outline) {
    points.push_back(kernel::OutlinePoint{radius, along, "s" + std::to_string(++rank)});
  }
  return Solid::revolvedOutline(kernel::Axis{}, points, name);
}

Bodies groovedShaft() {
  return one(turned({{0.0, 0.0},     {9.0, 0.0},     {10.0, 1.0},    {10.0, 40.0},   {9.0, 40.0},   {9.0, 41.5},  {10.0, 41.5},
                     {10.0, 80.0},   {12.5, 80.0},   {12.5, 100.0},  {11.5, 100.0},  {11.5, 101.5}, {12.5, 101.5}, {12.5, 150.0},
                     {11.5, 150.0},  {11.5, 151.5},  {12.5, 151.5},  {12.5, 160.0},  {8.0, 160.0},  {8.0, 199.0}, {7.0, 200.0},
                     {0.0, 200.0}},
                    "shaft"));
}

Bodies flange(int holes, double holeRadius, bool counterbored) {
  const Solid disc = turned({{0.0, 0.0}, {80.0, 0.0}, {80.0, 15.0}, {30.0, 15.0}, {30.0, 55.0}, {0.0, 55.0}}, "flange");
  Bodies tools;
  tools.push_back(rod({0.0, 0.0, -1.0}, {0.0, 0.0, 1.0}, 15.0, 57.0, "bore"));
  for (int k = 0; k < holes; ++k) {
    const double angle = 2.0 * pi * k / holes;
    const V3 at{60.0 * std::cos(angle), 60.0 * std::sin(angle), -1.0};
    tools.push_back(rod(at, {0.0, 0.0, 1.0}, holeRadius, 17.0, "bolt"));
    if (counterbored) {
      tools.push_back(rod({at[0], at[1], 11.0}, {0.0, 0.0, 1.0}, holeRadius * 1.8, 5.0, "counterbore"));
    }
  }
  return one(cut(disc, tools));
}

Bodies tinyShoulders() {
  return one(turned({{0.0, 0.0},     {14.95, 0.0},   {15.0, 0.05},  {15.0, 20.0},   {14.95, 20.0},  {14.95, 30.0}, {14.9, 30.0},
                     {14.9, 30.1},   {15.0, 30.1},   {15.0, 40.0},  {14.98, 40.0},  {14.98, 55.0},  {14.88, 55.0}, {14.88, 55.1},
                     {14.98, 55.1},  {14.98, 70.0},  {10.0, 70.0},  {10.0, 79.95}, {9.95, 80.0},   {0.0, 80.0}},
                    "turned"));
}

Curve guide() {
  const std::vector<V3> points{{0.0, 0.0, 0.0}, {50.0, 20.0, 10.0}, {100.0, 0.0, 40.0}, {150.0, -30.0, 40.0}, {200.0, 0.0, 0.0}};
  return Curve::spline(points, V3{1.0, 0.0, 0.0}, std::nullopt, false, "guide");
}

Bodies sweptBar() {
  kernel::Profile profile;
  profile.frame = frameAt({0.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0});
  profile.curves = {circle(1, 0.0, 0.0, 5.0)};
  return one(Solid::sweep(profile, guide(), "swept"));
}

Bodies thinTube() { return one(Solid::tube(guide(), 10.0, 9.0, "tube")); }

Bodies loft() {
  const Curve a = Curve::arc(frameAt({0.0, 0.0, 0.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}), 20.0, 0.0, 360.0, "a");
  const Curve b = Curve::ellipse(frameAt({0.0, 0.0, 50.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}), 30.0, 15.0, 0.0, 360.0, "b");
  const Curve c = Curve::arc(frameAt({0.0, 0.0, 100.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}), 10.0, 0.0, 360.0, "c");
  const std::array<const Curve*, 3> sections{&a, &b, &c};
  const std::array<std::string, 3> labels{"a", "b", "c"};
  Solid::SectionOptions options;
  options.solid = true;
  return one(Solid::throughCurves(sections, labels, options, "loft"));
}

// A sheet through open spline sections across y, its height z = shape(x, y), thickened below.
Bodies thickenedSurface(const std::function<double(double, double)>& shape, int sections, int samples, double thickness, const std::string& name) {
  std::vector<Curve> curves;
  std::vector<std::string> labels;
  for (int j = 0; j < sections; ++j) {
    const double y = 100.0 * j / (sections - 1);
    std::vector<V3> points;
    for (int i = 0; i < samples; ++i) {
      const double x = 100.0 * i / (samples - 1);
      points.push_back({x, y, shape(x, y)});
    }
    labels.push_back("s" + std::to_string(j + 1));
    curves.push_back(Curve::spline(points, std::nullopt, std::nullopt, false, labels.back()));
  }
  std::vector<const Curve*> pointersTo;
  pointersTo.reserve(curves.size());
  for (const Curve& curve : curves) {
    pointersTo.push_back(&curve);
  }
  const Solid sheet = Solid::throughCurves(pointersTo, labels, Solid::SectionOptions{}, name);
  return one(sheet.thickened(0.0, -thickness, name));
}

Bodies bump() {
  return thickenedSurface([](double x, double y) { return 15.0 * std::exp(-((x - 50.0) * (x - 50.0) + (y - 50.0) * (y - 50.0)) / 400.0); }, 7, 11, 2.0,
                          "bump");
}

Bodies wave() {
  return thickenedSurface([](double x, double y) { return 3.0 * std::sin(2.0 * pi * x / 20.0) * std::sin(2.0 * pi * y / 25.0); }, 17, 41, 0.5, "wave");
}

Bodies stack() {
  Bodies bodies;
  for (int k = 0; k < 3; ++k) {
    bodies.push_back(block({0.0, 0.0, 20.0 * k}, 50.0, 50.0, 20.0, "layer" + std::to_string(k + 1)));
  }
  return bodies;
}

// Three courses of four bricks, each course shifted by half a brick: every brick touches those
// above and below on part of its face only, and its neighbours in the course on a whole face.
Bodies staggered() {
  Bodies bodies;
  for (int course = 0; course < 3; ++course) {
    const double shift = course % 2 == 0 ? 0.0 : 20.0;
    for (int k = 0; k < 4; ++k) {
      bodies.push_back(block({shift + 40.0 * k, 0.0, 15.0 * course}, 40.0, 30.0, 15.0, "brick" + std::to_string(course * 4 + k + 1)));
    }
  }
  return bodies;
}

Bodies gaps() {
  Bodies bodies;
  bodies.push_back(block({0.0, 0.0, 0.0}, 40.0, 40.0, 20.0, "left"));
  bodies.push_back(block({40.05, 0.0, 0.0}, 40.0, 40.0, 20.0, "middle"));
  bodies.push_back(block({80.55, 0.0, 0.0}, 40.0, 40.0, 20.0, "right"));
  return bodies;
}

Bodies pinsInHoles() {
  const Solid plate = block({0.0, 0.0, 0.0}, 80.0, 40.0, 10.0, "plate");
  Bodies holes;
  holes.push_back(rod({20.0, 20.0, -1.0}, {0.0, 0.0, 1.0}, 5.0, 12.0, "fit"));
  holes.push_back(rod({60.0, 20.0, -1.0}, {0.0, 0.0, 1.0}, 5.0, 12.0, "clearance"));
  Bodies bodies;
  bodies.push_back(cut(plate, holes));
  bodies.push_back(rod({20.0, 20.0, -5.0}, {0.0, 0.0, 1.0}, 5.0, 25.0, "pin"));
  bodies.push_back(rod({60.0, 20.0, -5.0}, {0.0, 0.0, 1.0}, 4.95, 25.0, "loosePin"));
  return bodies;
}

Bodies millimetrePart() {
  Solid body = block({0.0, 0.0, 0.0}, 1.0, 1.0, 0.6, "tiny").subtracted(rod({0.5, 0.5, -0.1}, {0.0, 0.0, 1.0}, 0.2, 0.8, "hole"));
  std::vector<std::uint32_t> top;
  for (const std::uint32_t id : allEdges(body)) {
    const kernel::EdgeGeometry edge = body.edgeGeometry(id);
    if (edge.kind == kernel::EdgeGeometry::Kind::Line && std::abs(edge.start[2] - 0.6) < 1e-9 && std::abs(edge.end[2] - 0.6) < 1e-9) {
      top.push_back(id);
    }
  }
  return one(body.filletEdges(top, 0.05));
}

Bodies fiveMetrePlate() {
  const Solid plate = block({0.0, 0.0, 0.0}, 5000.0, 2000.0, 100.0, "frame");
  Bodies tools;
  for (int i = 0; i < 10; ++i) {
    for (int j = 0; j < 2; ++j) {
      tools.push_back(rod({250.0 + 500.0 * i, 250.0 + 1500.0 * j, -1.0}, {0.0, 0.0, 1.0}, 25.0, 102.0, "hole"));
    }
  }
  for (int i = 0; i < 4; ++i) {
    tools.push_back(block({300.0 + 1150.0 * i, 600.0, 40.0}, 900.0, 800.0, 61.0, "pocket"));
  }
  return one(cut(plate, tools));
}

Bodies slenderBeam() {
  const double h = 20.0;
  const double w = 10.0;
  const double f = 2.0;
  const double web = 1.5;
  const kernel::Frame frame = frameAt({0.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0});
  const double a = w / 2.0;
  const double b = web / 2.0;
  return one(extruded(polygonProfile(frame, {{-a, 0.0}, {a, 0.0}, {a, f}, {b, f}, {b, h - f}, {a, h - f}, {a, h}, {-a, h}, {-a, h - f}, {-b, h - f}, {-b, f}, {-a, f}}),
                      200.0 * h, "beam"));
}

}  // namespace

std::vector<Recipe> recipes() {
  return {
      {"prism-pocket-block", "prismatic", 1, pocketBlock},
      {"prism-machined-block", "prismatic", 2, machinedBlock},
      {"prism-plate-holes-10", "prismatic", 1, [] { return holesGrid(200.0, 100.0, 5.0, 5, 2, 4.0); }},
      {"prism-plate-holes-100", "prismatic", 2, [] { return holesGrid(300.0, 300.0, 5.0, 10, 10, 4.0); }},
      {"prism-plate-holes-400", "prismatic", 3, [] { return holesGrid(400.0, 400.0, 4.0, 20, 20, 3.0); }},
      {"blend-block-all-edges", "blend", 1, blendedBlock},
      {"blend-chamfer-block", "blend", 1, chamferedBlock},
      {"blend-variable-radius", "blend", 2, variableBlend},
      {"blend-pocket-chains", "blend", 3, pocketChains},
      {"blend-small-on-large", "blend", 3, smallBlendOnLarge},
      {"thin-shell-3", "thin", 1, [] { return one(hollowBox(3.0, 0.0, false)); }},
      {"thin-shell-1", "thin", 2, [] { return one(hollowBox(1.0, 8.0, false)); }},
      {"thin-shell-0.5", "thin", 3, [] { return one(hollowBox(0.5, 8.0, false)); }},
      {"thin-shell-blended-1", "thin", 3, [] { return one(hollowBox(1.0, 8.0, true)); }},
      {"thin-shell-blended-0.5", "thin", 3, [] { return one(hollowBox(0.5, 8.0, true)); }},
      {"thin-bracket", "thin", 2, bracket},
      {"thin-ribbed-plate", "thin", 2, ribbedPlate},
      {"turn-grooved-shaft", "revolved", 1, groovedShaft},
      {"turn-flange-8", "revolved", 2, [] { return flange(8, 6.0, false); }},
      {"turn-flange-24-counterbored", "revolved", 3, [] { return flange(24, 3.0, true); }},
      {"turn-tiny-shoulders", "revolved", 3, tinyShoulders},
      {"free-swept-bar", "freeform", 1, sweptBar},
      {"free-loft", "freeform", 2, loft},
      {"free-bump", "freeform", 2, bump},
      {"free-thin-tube", "freeform", 3, thinTube},
      {"free-wave", "freeform", 3, wave},
      {"multi-stack-glued", "multibody", 1, stack},
      {"multi-gaps", "multibody", 2, gaps},
      {"multi-pins-in-holes", "multibody", 2, pinsInHoles},
      {"multi-staggered-12", "multibody", 3, staggered},
      {"scale-1mm", "scale", 2, millimetrePart},
      {"scale-5m", "scale", 2, fiveMetrePlate},
      {"scale-slender-beam", "scale", 3, slenderBeam},
  };
}

Measures measuresOf(const std::vector<kernel::Solid>& bodies) {
  Measures measures;
  measures.bodies = static_cast<int>(bodies.size());
  measures.valid = !bodies.empty();
  for (const Solid& body : bodies) {
    const kernel::ShapeStats stats = body.stats();
    measures.volume += stats.volume;
    measures.area += stats.area;
    measures.faces += stats.faces;
    measures.edges += stats.edges;
    measures.valid = measures.valid && stats.valid;
  }
  return measures;
}

}  // namespace stepparts
