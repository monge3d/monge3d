// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <numbers>
#include <span>
#include <set>
#include <string>
#include <vector>

#include "assembly_support.hpp"
#include "kernel/solid.hpp"

using namespace assembled;

namespace {

// A block 100 x 50 x 20 on the origin with a blind hole of 10 from its top, its drawing on an A3
// sheet at 1:1 with a front view at (150, 150).
struct Shaded {
  Session session{"test"};
  std::uint32_t part = 0;
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;
  std::uint32_t front = 0;

  Shaded() {
    part = blockPart(session, "part", 100.0, 50.0, 20.0);
    const Json hole = {{"points", {{{"type", "point"}, {"at", {50.0, 25.0, 20.0}}}}}, {"diameter", 10.0}, {"depthLimit", "value"},
                       {"depth", 12.0},                                              {"tipAngle", 0.0},  {"direction", "normalToFace"}};
    REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "hole"}, {"params", hole}})).empty());
    const Json created = call(session, "drawing.create", {{"part", part}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    sheet = created["sheet"].get<std::uint32_t>();
    front = ok("drawingView.add", {{"sheet", sheet}, {"orientation", "front"}, {"origin", {150.0, 150.0}}})["id"].get<std::uint32_t>();
  }

  Json run(const std::string& method, Json params) {
    params["doc"] = doc;
    return call(session, method, params);
  }
  Json ok(const std::string& method, Json params) {
    Json result = run(method, std::move(params));
    INFO(method << " " << result.dump().substr(0, 400));
    REQUIRE(errorOf(result).empty());
    return result;
  }
  Json options(std::uint32_t id) {
    const Json all = call(session, "doc.state", {{"doc", doc}});
    for (const Json& one : all["drawing"]["views"]) {
      if (one["id"] == id) {
        return one["options"];
      }
    }
    FAIL("no view " << id);
    return {};
  }
};

std::vector<Json> loopsOf(const Json& polygon) {
  std::vector<Json> loops{polygon["points"]};
  for (const Json& ring : polygon.value("rings", Json::array())) {
    loops.push_back(ring);
  }
  return loops;
}

// The loops of a merged face run one way round its outside, the other round its holes: their signed
// areas add up to its area.
double areaOf(const Json& polygon) {
  double twice = 0.0;
  for (const Json& p : loopsOf(polygon)) {
    for (std::size_t k = 0; k < p.size(); ++k) {
      const Json& a = p[k];
      const Json& b = p[(k + 1) % p.size()];
      twice += a[0].get<double>() * b[1].get<double>() - b[0].get<double>() * a[1].get<double>();
    }
  }
  return std::abs(twice) / 2.0;
}

double totalArea(const Json& laid) {
  double sum = 0.0;
  for (const Json& polygon : laid["shading"]) {
    sum += areaOf(polygon);
  }
  return sum;
}

// The colour drawn last at a point of the sheet, as a viewer paints the polygons in order.
std::string colourAt(const Json& laid, double x, double y) {
  std::string found;
  for (const Json& polygon : laid["shading"]) {
    bool inside = false;
    for (const Json& p : loopsOf(polygon)) {
      for (std::size_t k = 0, j = p.size() - 1; k < p.size(); j = k++) {
        const double xk = p[k][0].get<double>();
        const double yk = p[k][1].get<double>();
        const double xj = p[j][0].get<double>();
        const double yj = p[j][1].get<double>();
        if ((yk > y) != (yj > y) && x < (xj - xk) * (y - yk) / (yj - yk) + xk) {
          inside = !inside;
        }
      }
    }
    if (inside) {
      found = polygon["color"].get<std::string>();
    }
  }
  return found;
}

std::size_t count(const std::string& in, const std::string& what) {
  std::size_t found = 0;
  for (std::size_t at = in.find(what); at != std::string::npos; at = in.find(what, at + 1)) {
    ++found;
  }
  return found;
}

std::set<std::string> coloursOf(const Json& laid) {
  std::set<std::string> found;
  for (const Json& polygon : laid["shading"]) {
    found.insert(polygon["color"].get<std::string>());
  }
  return found;
}

// Every point of the shading within the bounds of the view, the stroke of the curves aside.
bool within(const Json& laid, double slack) {
  const auto low = laid["bounds"]["min"].get<std::array<double, 2>>();
  const auto high = laid["bounds"]["max"].get<std::array<double, 2>>();
  for (const Json& polygon : laid["shading"]) {
    for (const Json& loop : loopsOf(polygon)) {
      for (const Json& p : loop) {
        const double x = p[0].get<double>();
        const double y = p[1].get<double>();
        if (x < low[0] - slack || x > high[0] + slack || y < low[1] - slack || y > high[1] + slack) {
          return false;
        }
      }
    }
  }
  return true;
}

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

std::array<int, 3> rgbOf(const std::string& hex) {
  const unsigned long value = std::stoul(hex.substr(1), nullptr, 16);
  return {static_cast<int>((value >> 16U) & 0xffU), static_cast<int>((value >> 8U) & 0xffU), static_cast<int>(value & 0xffU)};
}

}  // namespace

TEST_CASE("a view is wireframe until its rendering is shaded, which is kept only when set, and refused when unknown") {
  Shaded s;
  CHECK_FALSE(s.ok("drawingView.curves", {{"id", s.front}}).contains("shading"));
  CHECK_FALSE(s.options(s.front).contains("rendering"));
  CHECK_FALSE(errorOf(s.run("drawingView.update", {{"id", s.front}, {"options", {{"rendering", "partial"}}}})).empty());
  CHECK_FALSE(errorOf(s.run("drawingView.update", {{"id", s.front}, {"options", {{"shadingTolerance", "ultra"}}}})).empty());
  CHECK_FALSE(errorOf(s.run("drawingView.update", {{"id", s.front}, {"options", {{"wireColor", "red"}}}})).empty());
  s.ok("drawingView.update", {{"id", s.front}, {"options", {{"rendering", "shaded"}, {"wireColor", "#3366CC"}, {"shadingTolerance", "fine"}}}});
  const Json options = s.options(s.front);
  CHECK(options["rendering"] == "shaded");
  CHECK(options["wireColor"] == "#3366cc");
  CHECK(options["shadingTolerance"] == "fine");
  s.ok("drawingView.update", {{"id", s.front}, {"options", {{"rendering", "wireframe"}, {"wireColor", nullptr}, {"shadingTolerance", "standard"}}}});
  const Json back = s.options(s.front);
  CHECK_FALSE(back.contains("rendering"));
  CHECK_FALSE(back.contains("wireColor"));
  CHECK_FALSE(back.contains("shadingTolerance"));
}

TEST_CASE("a shaded front view of a block is filled over the outline it draws, in one tint of the default body colour, the hidden hole left out") {
  Shaded s;
  s.ok("drawingView.update", {{"id", s.front}, {"options", {{"rendering", "shaded"}}}});
  const Json laid = s.ok("drawingView.curves", {{"id", s.front}});
  REQUIRE(laid.contains("shading"));
  REQUIRE(!laid["shading"].empty());
  // The front face, 100 x 20, wholly seen: its triangles kept whole, the faces seen edge on and the hole behind it dropped.
  CHECK(laid["shading"].size() < 20);
  CHECK(std::abs(totalArea(laid) - 2000.0) < 1.0);
  CHECK(within(laid, 0.01));
  const auto colours = coloursOf(laid);
  REQUIRE(colours.size() == 1);
  // The default colour (179, 200, 206), lit at less than full strength.
  const auto rgb = rgbOf(*colours.begin());
  CHECK(rgb[0] < rgb[1]);
  CHECK(rgb[1] < rgb[2]);
  CHECK(rgb[2] <= 206);
  CHECK(rgb[2] > 120);
  CHECK_FALSE(laid.contains("wireColor"));
}

TEST_CASE("a shaded isometric view covers the outline of the part once, each face its own tint, in the colour set on the body") {
  Shaded s;
  REQUIRE(errorOf(call(s.session, "body.setAttributes", {{"doc", s.part}, {"body", 1}, {"attributes", {{"color", {0.8, 0.1, 0.1}}}}})).empty());
  const auto iso = s.ok("drawingView.add", {{"sheet", s.sheet}, {"orientation", "isometric"}, {"origin", {300.0, 150.0}}, {"options", {{"rendering", "shaded"}}}})["id"]
                       .get<std::uint32_t>();
  const Json laid = s.ok("drawingView.curves", {{"id", iso}});
  REQUIRE(!laid["shading"].empty());
  // The outline of a box seen along (1, -1, 1) / sqrt(3): the hole inside it adds nothing.
  const double outline = (50.0 * 20.0 + 100.0 * 20.0 + 100.0 * 50.0) / std::numbers::sqrt3;
  INFO("area " << totalArea(laid) << " of " << outline << ", " << laid["shading"].size() << " polygons");
  CHECK(totalArea(laid) > 0.995 * outline);
  CHECK(totalArea(laid) < 1.02 * outline);
  CHECK(within(laid, 0.01));
  const auto colours = coloursOf(laid);
  // Three faces of the box, the wall and floor of the hole.
  CHECK(colours.size() >= 4);
  for (const std::string& colour : colours) {
    const auto rgb = rgbOf(colour);
    CHECK(rgb[0] > 3 * rgb[1]);
    CHECK(rgb[1] == rgb[2]);
  }
}

TEST_CASE("shading scales with its view, follows the model on update, and goes with the rendering to the views made from it") {
  Shaded s;
  s.ok("drawingView.update", {{"id", s.front}, {"options", {{"rendering", "shaded"}}}});
  const auto top = s.ok("drawingView.add", {{"type", "projected"}, {"parent", s.front}, {"side", "above"}, {"distance", 60.0}})["id"].get<std::uint32_t>();
  const Json projected = s.ok("drawingView.curves", {{"id", top}});
  REQUIRE(projected.contains("shading"));
  // The top face less the hole, and the floor of the hole seen through it.
  CHECK(std::abs(totalArea(projected) - 5000.0) < 5.0);
  s.ok("drawingView.update", {{"id", s.front}, {"scale", 0.5}});
  const Json half = s.ok("drawingView.curves", {{"id", s.front}});
  CHECK(std::abs(totalArea(half) - 500.0) < 0.5);
  CHECK(within(half, 0.01));
  s.ok("drawingView.update", {{"id", s.front}, {"options", {{"rendering", "wireframe"}}}});
  CHECK_FALSE(s.ok("drawingView.curves", {{"id", top}}).contains("shading"));
  s.ok("drawingView.update", {{"id", s.front}, {"options", {{"rendering", "shaded"}}}});
  // The block made longer: the shading follows, as the lines do.
  REQUIRE(errorOf(call(s.session, "feature.update", {{"doc", s.part}, {"id", 1}, {"params", {{"dx", 120.0}, {"dy", 50.0}, {"dz", 20.0}}}})).empty());
  const Json longer = s.ok("drawingView.curves", {{"id", s.front}});
  CHECK(std::abs(totalArea(longer) - 600.0) < 0.5);
  CHECK(within(longer, 0.01));
  // A view whose Automatic Update is off keeps its shading until Update Views.
  s.ok("drawingView.update", {{"id", s.front}, {"options", {{"autoUpdate", false}}}});
  REQUIRE(errorOf(call(s.session, "feature.update", {{"doc", s.part}, {"id", 1}, {"params", {{"dx", 80.0}, {"dy", 50.0}, {"dz", 20.0}}}})).empty());
  CHECK(std::abs(totalArea(s.ok("drawingView.curves", {{"id", s.front}})) - 600.0) < 0.5);
  s.ok("drawing.updateViews", {{"views", {s.front}}});
  CHECK(std::abs(totalArea(s.ok("drawingView.curves", {{"id", s.front}})) - 400.0) < 0.5);
}

TEST_CASE("a shaded section view fills what its cut leaves, and a detail view of it is cut at its boundary") {
  Shaded s;
  const auto top = s.ok("drawingView.add", {{"sheet", s.sheet}, {"orientation", "top"}, {"origin", {300.0, 230.0}}})["id"].get<std::uint32_t>();
  const auto section = s.ok("drawingView.add", {{"type", "section"}, {"parent", top}, {"side", "below"}, {"distance", 100.0},{"line", {{"points", {{50.0, 25.0}}}}}})["id"]
                           .get<std::uint32_t>();
  s.ok("drawingView.update", {{"id", section}, {"options", {{"rendering", "shaded"}}}});
  const Json laid = s.ok("drawingView.curves", {{"id", section}});
  REQUIRE(!laid["shading"].empty());
  // The face of the cut, 100 x 20 less the hole cut lengthwise (10 x 12), and the far wall of the hole behind it.
  CHECK(totalArea(laid) > 2000.0 - 120.0 - 1.0);
  CHECK(totalArea(laid) < 2000.0 + 1.0);
  CHECK(within(laid, 0.01));
  CHECK(coloursOf(laid).size() >= 2);
  // 10 from the lower left corner of the face of the cut, in millimetres of the view at full scale.
  const double scale = laid["scale"].get<double>();
  const std::array<double, 2> corner{(laid["bounds"]["min"][0].get<double>() - laid["origin"][0].get<double>()) / scale,
                                     (laid["bounds"]["min"][1].get<double>() - laid["origin"][1].get<double>()) / scale};
  const auto detail = s.ok("drawingView.add", {{"type", "detail"}, {"parent", section}, {"center", {corner[0] + 10.0, corner[1] + 10.0}},{"radius", 8.0}, {"origin", {300.0, 60.0}}, {"scale", 2.0}})["id"]
                          .get<std::uint32_t>();
  const Json enlarged = s.ok("drawingView.curves", {{"id", detail}});
  REQUIRE(enlarged.contains("shading"));
  // The circle of 8 lies wholly on the face of the cut: all of it, at 2:1.
  const double circle = std::numbers::pi * 16.0 * 16.0;
  CHECK(totalArea(enlarged) > 0.99 * circle);
  CHECK(totalArea(enlarged) < 1.001 * circle);
}

TEST_CASE("the exports write the shading under the lines: polygons of SVG on their own layer, filled and stroked paths of PDF, nothing in DXF") {
  Shaded s;
  s.ok("drawingView.update", {{"id", s.front}, {"options", {{"rendering", "shaded"}, {"wireColor", "#0000ff"}}}});
  const Json laid = s.ok("drawingView.curves", {{"id", s.front}});
  CHECK(laid["wireColor"] == "#0000ff");
  const std::size_t polygons = laid["shading"].size();
  const Exported svg = exportOf(s.session, s.doc, s.sheet, 0);
  REQUIRE(svg.status == 0);
  const std::size_t layer = svg.bytes.find("<g id=\"SHADING\"");
  REQUIRE(layer != std::string::npos);
  const std::size_t layerEnd = svg.bytes.find("</g>", layer);
  CHECK(layerEnd < svg.bytes.find("<g id=\"VISIBLE\""));
  const std::string shading = svg.bytes.substr(layer, layerEnd - layer);
  CHECK(shading.find("shape-rendering=\"crispEdges\" stroke-width=\"0.05\"") != std::string::npos);
  CHECK(count(shading, "<polygon ") + count(shading, "<path ") == polygons);
  // The visible lines in the wire colour.
  CHECK(svg.bytes.find("stroke=\"#0000ff\"") != std::string::npos);
  const Exported pdf = exportOf(s.session, s.doc, s.sheet, 1);
  REQUIRE(pdf.status == 0);
  // The tint set for fill and stroke, then the seam width, once, before the first polygon.
  CHECK(pdf.bytes.find(" rg\n0.05 w [] 0 d\n") != std::string::npos);
  CHECK(count(pdf.bytes, "0.05 w [] 0 d\n") == 1);
  CHECK(count(pdf.bytes, "h B\n") + count(pdf.bytes, "h B*\n") == polygons);
  CHECK(pdf.bytes.find("h B") < pdf.bytes.find(" S\n"));
  const Exported dxf = exportOf(s.session, s.doc, s.sheet, 2);
  REQUIRE(dxf.status == 0);
  CHECK(dxf.bytes.find("SOLID") == std::string::npos);
  // The layer is declared, and holds no entity.
  CHECK(dxf.bytes.find("SHADING") != std::string::npos);
  CHECK(count(dxf.bytes, "  8\nSHADING\n") == 0);
}

TEST_CASE("a view break cuts the shading at its lines and moves what lies past it, leaving its gap empty") {
  Shaded s;
  s.ok("drawingView.update", {{"id", s.front},
                              {"options", {{"rendering", "shaded"}}},
                              {"breaks", Json::array({Json{{"direction", "horizontal"}, {"from", 30.0}, {"to", 70.0}, {"gap", 10.0}}})}});
  const Json laid = s.ok("drawingView.curves", {{"id", s.front}});
  // 60 of the 100 left, 20 high; the gap of 10 between the two pieces unfilled.
  CHECK(std::abs(totalArea(laid) - 1200.0) < 1.0);
  CHECK(within(laid, 0.01));
  // Cut along the zigzag the break lines are drawn with: its corners 2.5 either side of the lines.
  const double left = laid["bounds"]["min"][0].get<double>();
  double nearest = 0.0;
  double farthest = 100.0;
  for (const Json& polygon : laid["shading"]) {
    for (const Json& loop : loopsOf(polygon)) {
      for (const Json& p : loop) {
        const double x = p[0].get<double>() - left;
        CHECK((x < 32.5 + 1e-3 || x > 37.5 - 1e-3));
        if (x < 35.0) {
          nearest = std::max(nearest, x);
        } else {
          farthest = std::min(farthest, x);
        }
      }
    }
  }
  CHECK(nearest > 32.5 - 1e-3);
  CHECK(farthest < 42.5 + 1e-3);
  // Where the zigzag runs, the shading follows it, both sides alike.
  const double bottom = laid["bounds"]["min"][1].get<double>();
  CHECK(colourAt(laid, left + 31.0, bottom + 10.0 + 0.8).empty() != colourAt(laid, left + 31.0, bottom + 10.0 - 0.8).empty());
}

TEST_CASE("the polygons are painted in the order of depth: of two bodies through each other, the nearer one is seen") {
  Session session{"test"};
  const auto part = blockPart(session, "part", 100.0, 50.0, 20.0);
  // A bar through the block, standing out in front of it and behind, below its top.
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "block"},
                                                {"params", {{"origin", {30.0, -10.0, 5.0}}, {"dx", 20.0}, {"dy", 70.0}, {"dz", 10.0}, {"boolean", "none"}}}})).empty());
  REQUIRE(errorOf(call(session, "body.setAttributes", {{"doc", part}, {"body", 1}, {"attributes", {{"color", {0.9, 0.1, 0.1}}}}})).empty());
  REQUIRE(errorOf(call(session, "body.setAttributes", {{"doc", part}, {"body", 2}, {"attributes", {{"color", {0.1, 0.1, 0.9}}}}})).empty());
  const Json created = call(session, "drawing.create", {{"part", part}});
  REQUIRE(errorOf(created).empty());
  const auto doc = created["doc"].get<std::uint32_t>();
  const auto sheet = created["sheet"].get<std::uint32_t>();
  const auto viewOf = [&](const char* orientation, std::array<double, 2> at) {
    const Json made = call(session, "drawingView.add", {{"doc", doc}, {"sheet", sheet}, {"orientation", orientation}, {"origin", at}, {"options", {{"rendering", "shaded"}}}});
    REQUIRE(errorOf(made).empty());
    const Json laid = call(session, "drawingView.curves", {{"doc", doc}, {"id", made["id"]}});
    REQUIRE(errorOf(laid).empty());
    REQUIRE(laid.contains("shading"));
    return laid;
  };
  const auto red = [](const std::string& colour) { return !colour.empty() && rgbOf(colour)[0] > 3 * rgbOf(colour)[2]; };
  const auto blue = [](const std::string& colour) { return !colour.empty() && rgbOf(colour)[2] > 3 * rgbOf(colour)[0]; };
  // At (x, y) of the view from where it puts the origin of the part.
  const auto at = [&](const Json& laid, double x, double y) { return colourAt(laid, laid["origin"][0].get<double>() + x, laid["origin"][1].get<double>() + y); };
  // From the front, along y, the bar stands nearer than the block: (x, z).
  const Json front = viewOf("front", {100.0, 100.0});
  CHECK(blue(at(front, 40.0, 10.0)));
  CHECK(red(at(front, 10.0, 10.0)));
  CHECK(red(at(front, 40.0, 17.0)));
  // From above, the block's top hides the bar but where it stands out: (x, y).
  const Json top = viewOf("top", {250.0, 100.0});
  CHECK(red(at(top, 40.0, 25.0)));
  CHECK(blue(at(top, 40.0, -5.0)));
  CHECK(blue(at(top, 40.0, 55.0)));
}

TEST_CASE("a view made from a shaded one keeps the shading options it was set otherwise when its parent's change") {
  Shaded s;
  s.ok("drawingView.update", {{"id", s.front}, {"options", {{"rendering", "shaded"}}}});
  const auto top = s.ok("drawingView.add", {{"type", "projected"}, {"parent", s.front}, {"side", "above"}, {"distance", 60.0}})["id"].get<std::uint32_t>();
  CHECK(s.options(top)["rendering"] == "shaded");
  s.ok("drawingView.update", {{"id", top}, {"options", {{"shadingTolerance", "fine"}, {"wireColor", "#ff0000"}}}});
  s.ok("drawingView.update", {{"id", s.front}, {"options", {{"shadingTolerance", "coarse"}, {"wireColor", "#0000ff"}}}});
  CHECK(s.options(top)["shadingTolerance"] == "fine");
  CHECK(s.options(top)["wireColor"] == "#ff0000");
  // What it was not set otherwise in follows.
  s.ok("drawingView.update", {{"id", s.front}, {"options", {{"rendering", "wireframe"}}}});
  CHECK_FALSE(s.options(top).contains("rendering"));
}

TEST_CASE("the shading tolerance sets how finely curved faces are cut, without changing the mesh the part is displayed with") {
  Shaded s;
  const auto iso = s.ok("drawingView.add", {{"sheet", s.sheet}, {"orientation", "isometric"}, {"origin", {300.0, 150.0}}, {"options", {{"rendering", "shaded"}, {"shadingTolerance", "coarse"}}}})["id"]
                       .get<std::uint32_t>();
  const Json coarse = s.ok("drawingView.curves", {{"id", iso}});
  s.ok("drawingView.update", {{"id", iso}, {"options", {{"shadingTolerance", "fine"}}}});
  const Json fine = s.ok("drawingView.curves", {{"id", iso}});
  INFO(coarse["shading"].size() << " polygons coarse, " << fine["shading"].size() << " fine");
  CHECK(coarse["shading"].size() < fine["shading"].size());
  CHECK_FALSE(fine.contains("shadingTolerance"));
  CHECK(std::abs(totalArea(coarse) - totalArea(fine)) < 0.01 * totalArea(fine));

  const kernel::Solid cylinder = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 20.0, 30.0, "c");
  const std::size_t displayed = cylinder.tessellate(0.5).indices.size();
  CHECK(cylinder.tessellateCopy(0.005).indices.size() > 4 * displayed);
  CHECK(cylinder.tessellate(0.5).indices.size() == displayed);
  // Nor is a copy held to a finer mesh the solid was given.
  const std::size_t refined = cylinder.tessellate(0.005).indices.size();
  CHECK(cylinder.tessellateCopy(0.5).indices.size() == displayed);
  CHECK(cylinder.tessellate(0.5).indices.size() == refined);
}

TEST_CASE("the shading of a filleted part stays small: its flat faces merged, its polygons sent once") {
  Session session{"test"};
  const auto part = blockPart(session, "part", 100.0, 50.0, 20.0);
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "edgeBlend"}, {"params", {{"edgeIds", {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12}}, {"radius", 4.0}}}})).empty());
  const Json created = call(session, "drawing.create", {{"part", part}});
  const auto doc = created["doc"].get<std::uint32_t>();
  const Json made = call(session, "drawingView.add", {{"doc", doc}, {"sheet", created["sheet"]}, {"orientation", "isometric"}, {"origin", {200.0, 150.0}}, {"options", {{"rendering", "shaded"}}}});
  REQUIRE(errorOf(made).empty());
  const Json laid = call(session, "drawingView.curves", {{"doc", doc}, {"id", made["id"]}});
  REQUIRE(errorOf(laid).empty());
  const std::size_t bytes = laid["shading"].dump().size();
  INFO(laid["shading"].size() << " polygons, " << bytes << " bytes");
  CHECK(bytes < 200000);
  // The three flat faces seen, each one polygon.
  std::size_t merged = 0;
  for (const Json& polygon : laid["shading"]) {
    merged += polygon["points"].size() > 3 ? 1 : 0;
  }
  CHECK(merged >= 3);
  // Asked again with the stamp it was given, nothing is sent; once the view moves, all of it again.
  const Json again = call(session, "drawingView.curves", {{"doc", doc}, {"id", made["id"]}, {"shadingKnown", laid["shadingStamp"]}});
  CHECK(again["shadingUnchanged"] == true);
  CHECK_FALSE(again.contains("shading"));
  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", doc}, {"id", made["id"]}, {"origin", {210.0, 150.0}}})).empty());
  const Json moved = call(session, "drawingView.curves", {{"doc", doc}, {"id", made["id"]}, {"shadingKnown", laid["shadingStamp"]}});
  CHECK(moved["shading"].size() == laid["shading"].size());
  CHECK(moved["shadingStamp"] != laid["shadingStamp"]);
}
