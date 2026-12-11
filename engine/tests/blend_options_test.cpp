// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <BRepExtrema_DistShapeShape.hxx>
#include <BRepGProp_Face.hxx>
#include <BRepOffsetAPI_MakeThickSolid.hxx>

#include "kernel_internal.hpp"
#include "wireframe_support.hpp"

using namespace support;

namespace {

const std::string topRightEdge = "edge(extrude:2:end|extrude:2:side:12)";
const std::string blendFace = "fillet:3:" + topRightEdge;
const double halfSine = std::numbers::sqrt2 / 2.0;

using Point2 = std::array<double, 2>;

// The section between two faces at a right angle, the corner at the origin and the contacts a boundary radius
// along each face: what the conic of `rho` leaves of the triangle they make with it, as a polygon.
std::vector<Point2> cornerRegion(double boundary, double rho, const Point2& corner, const Point2& alongFirst, const Point2& alongSecond) {
  const double w = rho / (1.0 - rho);
  const Point2 start{corner[0] + alongFirst[0] * boundary, corner[1] + alongFirst[1] * boundary};
  const Point2 end{corner[0] + alongSecond[0] * boundary, corner[1] + alongSecond[1] * boundary};
  std::vector<Point2> polygon{corner};
  const int steps = 20000;
  for (int k = 0; k <= steps; ++k) {
    const double t = static_cast<double>(k) / steps;
    const double a = (1 - t) * (1 - t);
    const double b = 2 * t * (1 - t) * w;
    const double c = t * t;
    polygon.push_back({(a * start[0] + b * corner[0] + c * end[0]) / (a + b + c), (a * start[1] + b * corner[1] + c * end[1]) / (a + b + c)});
  }
  return polygon;
}

struct Region {
  double area = 0.0;
  double centroidX = 0.0;
  double arc = 0.0;
};

Region measured(const std::vector<Point2>& polygon) {
  Region region;
  double moment = 0.0;
  for (std::size_t k = 0; k < polygon.size(); ++k) {
    const Point2& p = polygon[k];
    const Point2& q = polygon[(k + 1) % polygon.size()];
    const double cross = p[0] * q[1] - q[0] * p[1];
    region.area += cross / 2.0;
    moment += (p[0] + q[0]) * cross / 6.0;
    // The arc runs from the second point of the polygon to its last.
    if (k >= 1 && k + 1 < polygon.size()) {
      region.arc += std::hypot(q[0] - p[0], q[1] - p[1]);
    }
  }
  region.centroidX = moment / region.area;
  region.area = std::abs(region.area);
  return region;
}

// A conic of the boundary radius and rho along the top right edge of the block: its volume and area.
void checkConicOnBlock(const Document& document, double boundary, double rho) {
  const Region cut = measured(cornerRegion(boundary, rho, {0, 0}, {1, 0}, {0, 1}));
  const auto stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 7);
  CHECK(stats.edges == 15);
  CHECK_THAT(blockVolume - volume(document), WithinRel(cut.area * depth, 1e-6));
  const double blockArea = 2.0 * (width * depth + width * height + depth * height);
  CHECK_THAT(stats.area, WithinRel(blockArea - 2.0 * boundary * depth - 2.0 * cut.area + cut.arc * depth, 1e-6));
  CHECK(hasFace(document, blendFace));
  checkSound(document);
}

std::string failureOf(Document& document, const char* type, const Json& params) {
  std::string said = refusal([&] { document.add(type, params); });
  return said.empty() ? errorOf(document, 3) : said;
}

}  // namespace

TEST_CASE("a conic blend by boundary and rho replaces the circle between the same contact lines") {
  Document document = block();
  document.add("edgeBlend", {{"edges", {topRightEdge}}, {"shape", "conic"}, {"radius", 4.0}, {"rho", 0.6}});
  checkConicOnBlock(document, 4.0, 0.6);

  // The rho of the circle between faces at a right angle gives the circular blend.
  Document circle = block();
  circle.add("edgeBlend", {{"edges", {topRightEdge}}, {"shape", "conic"}, {"radius", 4.0}, {"rho", halfSine / (1.0 + halfSine)}});
  CHECK_THAT(blockVolume - volume(circle), WithinRel((1.0 - pi / 4.0) * 16.0 * depth, 1e-6));
  checkConicOnBlock(circle, 4.0, halfSine / (1.0 + halfSine));

  // A flatter conic than the parabola still meets both faces tangentially.
  Document flat = block();
  flat.add("edgeBlend", {{"edges", {topRightEdge}}, {"shape", "conic"}, {"radius", 3.0}, {"rho", 0.2}});
  checkConicOnBlock(flat, 3.0, 0.2);
}

TEST_CASE("a conic blend by boundary and center radius, or by center radius and rho") {
  Document document = block();
  document.add("edgeBlend", {{"edges", {topRightEdge}}, {"shape", "conic"}, {"conicMethod", "boundaryAndCenter"}, {"radius", 4.0}, {"centerRadius", 3.0}});
  checkConicOnBlock(document, 4.0, 1.0 - 0.75 / (1.0 + halfSine));

  Document byCenter = block();
  byCenter.add("edgeBlend", {{"edges", {topRightEdge}}, {"shape", "conic"}, {"conicMethod", "centerAndRho"}, {"centerRadius", 3.0}, {"rho", 0.5}});
  checkConicOnBlock(byCenter, 3.0 / (0.5 * (1.0 + halfSine)), 0.5);

  // Boundary and center radii equal: the circle.
  Document circle = block();
  circle.add("edgeBlend", {{"edges", {topRightEdge}}, {"shape", "conic"}, {"conicMethod", "boundaryAndCenter"}, {"radius", 4.0}, {"centerRadius", 4.0}});
  CHECK_THAT(blockVolume - volume(circle), WithinRel((1.0 - pi / 4.0) * 16.0 * depth, 1e-6));

  Document tooLarge = block();
  CHECK(contains(failureOf(tooLarge, "edgeBlend", {{"edges", {topRightEdge}}, {"shape", "conic"}, {"conicMethod", "boundaryAndCenter"}, {"radius", 4.0}, {"centerRadius", 7.0}}),
                 "must be smaller than 6.828 mm"));
}

TEST_CASE("a conic blend round the rim of a cylinder is revolved about its axis") {
  Document document;
  document.add("sketch", circle(datum("XY"), 0.0, 0.0, 10.0));
  document.add("extrude", {{"sketch", 1}, {"end", 20.0}});
  const std::string rim = edgeBetween(document, "extrude:2:end", "extrude:2:side");
  document.add("edgeBlend", {{"edges", {rim}}, {"shape", "conic"}, {"radius", 2.0}, {"rho", 0.5}});
  // In the plane through the axis: the corner at radius 10 and height 20, the contacts on the top and on the side.
  const Region cut = measured(cornerRegion(2.0, 0.5, {10.0, 20.0}, {-1, 0}, {0, -1}));
  const auto stats = document.solid()->stats();
  CHECK(stats.valid);
  // The circle at the foot, the seams of the side and of the blend, and the two contact circles.
  CHECK(stats.faces == 4);
  CHECK(stats.edges == 5);
  CHECK_THAT(pi * 100.0 * 20.0 - volume(document), WithinRel(2.0 * pi * cut.centroidX * cut.area, 1e-6));
  const double top = pi * 8.0 * 8.0;
  const double side = 2.0 * pi * 10.0 * 18.0;
  const double bottom = pi * 100.0;
  // The conic face by Pappus: its arc revolved about the axis, at the radius of the arc's centroid.
  const auto arc = cornerRegion(2.0, 0.5, {10.0, 20.0}, {-1, 0}, {0, -1});
  double turned = 0.0;
  for (std::size_t k = 1; k + 1 < arc.size(); ++k) {
    turned += std::hypot(arc[k + 1][0] - arc[k][0], arc[k + 1][1] - arc[k][1]) * pi * (arc[k][0] + arc[k + 1][0]);
  }
  CHECK_THAT(stats.area, WithinRel(top + side + bottom + turned, 1e-6));
  CHECK(hasFace(document, "fillet:3:" + rim));
  checkSound(document);
}

TEST_CASE("what a conic blend and the edge blend refuse is said in words") {
  Document corner = block();
  const std::vector<std::string> three{topRightEdge, "edge(extrude:2:end|extrude:2:side:11)", "edge(extrude:2:side:11|extrude:2:side:12)"};
  CHECK(contains(failureOf(corner, "edgeBlend", {{"edges", three}, {"shape", "conic"}, {"radius", 2.0}, {"rho", 0.5}}), "conic blend"));

  Document rho = block();
  CHECK(contains(failureOf(rho, "edgeBlend", {{"edges", {topRightEdge}}, {"shape", "conic"}, {"radius", 2.0}, {"rho", 1.0}}), "strictly between 0 and 1"));

  Document points = block();
  CHECK(contains(failureOf(points, "edgeBlend", {{"edges", {topRightEdge}}, {"shape", "conic"}, {"radius", 2.0}, {"rho", 0.5},
                                                 {"points", {{{"edge", topRightEdge}, {"percent", 50.0}, {"radius", 3.0}}}}}),
                 "no variable radius points"));

  Document curvature = block();
  CHECK(contains(failureOf(curvature, "edgeBlend", {{"edges", {topRightEdge}}, {"radius", 2.0}, {"continuity", "g2"}}), "(G2) blend is not built"));
}

TEST_CASE("a draft from edges tilts each face about the edge it rises from") {
  Document document = block();
  const std::string bottomRight = edgeBetween(document, "extrude:2:side:12", "extrude:2:start");
  const double tilt = std::tan(5.0 * pi / 180.0);
  document.add("draft", {{"type", "edges"}, {"edges", {bottomRight}}, {"angle", 5.0}});
  auto stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK_THAT(blockVolume - volume(document), WithinRel(0.5 * height * height * tilt * depth, 1e-9));
  const double blockArea = 2.0 * (width * depth + width * height + depth * height);
  CHECK_THAT(stats.area, WithinRel(blockArea - height * depth + height / std::cos(5.0 * pi / 180.0) * depth - height * tilt * depth - height * height * tilt, 1e-9));
  CHECK(hasFace(document, "extrude:2:side:12"));
  checkSound(document);

  // Two sets, each face by its own angle; the corner between them is cut by both.
  Document two = block();
  const std::string bottomFront = edgeBetween(two, "extrude:2:side:11", "extrude:2:start");
  const double other = std::tan(3.0 * pi / 180.0);
  two.add("draft", {{"type", "edges"}, {"sets", {{{"edges", {bottomRight}}, {"angle", 5.0}}, {{"edges", {bottomFront}}, {"angle", 3.0}}}}});
  stats = two.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  const double cubed = height * height * height;
  CHECK_THAT(blockVolume - volume(two),
             WithinRel(0.5 * height * height * (tilt * depth + other * width) - tilt * other * cubed / 3.0, 1e-9));
  checkSound(two);
}

TEST_CASE("what a draft from edges refuses is said in words") {
  Document top = block();
  CHECK(contains(failureOf(top, "draft", {{"type", "edges"}, {"edges", {topRightEdge}}, {"angle", 5.0}}), "no face rises from edge"));

  Document vertical = block();
  const std::string upright = edgeBetween(vertical, "extrude:2:side:11", "extrude:2:side:12");
  CHECK(contains(failureOf(vertical, "draft", {{"type", "edges"}, {"edges", {upright}}, {"angle", 5.0}}), "no face rises from edge"));

  Document tangent = block();
  CHECK(contains(failureOf(tangent, "draft", {{"type", "tangentToFaces"}, {"faces", {"extrude:2:side:12"}}, {"angle", 5.0}}), "tangent to faces is not built"));

  Document parting = block();
  CHECK(contains(failureOf(parting, "draft", {{"type", "partingEdges"}, {"edges", {topRightEdge}}, {"angle", 5.0}}), "parting edges is not built"));
}

namespace {

namespace detail = kernel::detail;

double shapeVolume(const TopoDS_Shape& shape) {
  GProp_GProps props;
  detail::volumeProperties(shape, props, detail::Integrated::Volume);
  return props.Mass();
}

bool conicSurface(const TopoDS_Face& face) {
  const GeomAbs_SurfaceType type = BRepAdaptor_Surface(face).GetType();
  return type == GeomAbs_BSplineSurface || type == GeomAbs_SurfaceOfRevolution || type == GeomAbs_OffsetSurface;
}

// The circular blend of the edges, then its faces given the conic section.
TopoDS_Shape conicOn(const TopoDS_Shape& solid, const std::vector<TopoDS_Edge>& edges, double radius, const kernel::ConicSection& section) {
  BRepFilletAPI_MakeFillet maker(solid);
  for (const TopoDS_Edge& edge : edges) {
    maker.Add(radius, edge);
  }
  maker.Build();
  REQUIRE(maker.IsDone());
  std::vector<detail::ConicFace> faces;
  for (int contour = 1; contour <= maker.NbContours(); ++contour) {
    for (int k = 1; k <= maker.NbEdges(contour); ++k) {
      for (const TopoDS_Shape& face : maker.Generated(maker.Edge(contour, k))) {
        if (face.ShapeType() == TopAbs_FACE &&
            std::none_of(faces.begin(), faces.end(), [&](const detail::ConicFace& known) { return known.face.IsSame(face); })) {
          faces.push_back({TopoDS::Face(face), section});
        }
      }
    }
  }
  return detail::conicBlended(maker.Shape(), faces);
}

TopoDS_Edge edgeOf(const TopoDS_Shape& shape, const gp_Pnt& through) {
  const TopoDS_Vertex probe = BRepBuilderAPI_MakeVertex(through).Vertex();
  for (TopExp_Explorer edges(shape, TopAbs_EDGE); edges.More(); edges.Next()) {
    const TopoDS_Edge edge = TopoDS::Edge(edges.Current());
    BRepExtrema_DistShapeShape distance(edge, probe);
    if (distance.IsDone() && distance.Value() < 1e-7) {
      return edge;
    }
  }
  FAIL("no edge through the point");
  return {};
}

struct Seams {
  int tangent = 0;
  int crossing = 0;
};

// Along every edge of every conic face, at many points: the edge, its curves on both its faces and
// both surfaces agree, and the faces either meet tangentially or clearly cross.
Seams checkSeams(const TopoDS_Shape& shape) {
  TopTools_IndexedDataMapOfShapeListOfShape facesOfEdges;
  TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, facesOfEdges);
  TopTools_MapOfShape seen;
  Seams seams;
  for (TopExp_Explorer faces(shape, TopAbs_FACE); faces.More(); faces.Next()) {
    if (!conicSurface(TopoDS::Face(faces.Current()))) {
      continue;
    }
    for (TopExp_Explorer edges(faces.Current(), TopAbs_EDGE); edges.More(); edges.Next()) {
      if (!seen.Add(edges.Current())) {
        continue;
      }
      // Each face of the edge, with the edge as it runs in that face.
      std::vector<std::pair<TopoDS_Face, TopoDS_Edge>> sides;
      TopTools_MapOfShape faceSeen;
      for (const TopoDS_Shape& other : facesOfEdges.FindFromKey(edges.Current())) {
        if (!faceSeen.Add(other)) {
          continue;
        }
        for (TopExp_Explorer own(other, TopAbs_EDGE); own.More(); own.Next()) {
          if (own.Current().IsSame(edges.Current())) {
            sides.emplace_back(TopoDS::Face(other), TopoDS::Edge(own.Current()));
          }
        }
      }
      REQUIRE(sides.size() == 2);
      const BRepAdaptor_Curve curve(TopoDS::Edge(edges.Current()));
      double widest = 0.0;
      double narrowest = pi;
      double gap = 0.0;
      for (int k = 0; k <= 40; ++k) {
        const double t = curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * k / 40.0;
        const gp_Pnt point = curve.Value(t);
        std::array<gp_Vec, 2> normals;
        for (std::size_t side = 0; side < 2; ++side) {
          const gp_Pnt2d uv = BRepAdaptor_Curve2d(sides[side].second, sides[side].first).Value(t);
          gp_Pnt on;
          BRepGProp_Face(sides[side].first).Normal(uv.X(), uv.Y(), on, normals[side]);
          gap = std::max(gap, on.Distance(point));
        }
        const double angle = normals[0].Angle(normals[1]);
        widest = std::max(widest, angle);
        narrowest = std::min(narrowest, angle);
      }
      INFO("gap between an edge and its faces " << gap);
      CHECK(gap < 1e-6);
      if (sides[0].first.IsSame(sides[1].first)) {
        continue;
      }
      INFO("angle between the faces along an edge, from " << narrowest << " to " << widest);
      if (widest < 1e-6) {
        ++seams.tangent;
      } else {
        CHECK(narrowest > 1e-2);
        ++seams.crossing;
      }
    }
  }
  return seams;
}

// The solid cut and kept by a tool: both valid, and their volumes add up to the solid's.
void checkBooleans(const TopoDS_Shape& shape, const TopoDS_Shape& tool) {
  BRepAlgoAPI_Cut cut(shape, tool);
  BRepAlgoAPI_Common common(shape, tool);
  REQUIRE(cut.IsDone());
  REQUIRE(common.IsDone());
  CHECK(BRepCheck_Analyzer(cut.Shape()).IsValid());
  CHECK(BRepCheck_Analyzer(common.Shape()).IsValid());
  const double kept = shapeVolume(common.Shape());
  CHECK(kept > 1.0);
  CHECK_THAT(shapeVolume(cut.Shape()) + kept, WithinRel(shapeVolume(shape), 1e-7));
}

kernel::ConicSection byRho(double rho) {
  kernel::ConicSection section;
  section.rho = rho;
  return section;
}

}  // namespace

TEST_CASE("a conic blend is tangent to its faces all along its contact curves, and cuts as a solid") {
  const TopoDS_Shape box = BRepPrimAPI_MakeBox(40.0, 25.0, 20.0).Shape();
  const TopoDS_Edge edge = edgeOf(box, gp_Pnt(40.0, 12.5, 20.0));
  for (const double rho : {0.02, 0.2, 0.5, 0.8, 0.98}) {
    INFO("rho " << rho);
    const TopoDS_Shape shape = conicOn(box, {edge}, 4.0, byRho(rho));
    CHECK(BRepCheck_Analyzer(shape).IsValid());
    const Seams seams = checkSeams(shape);
    CHECK(seams.tangent == 2);
    CHECK(seams.crossing == 2);
    const Region cut = measured(cornerRegion(4.0, rho, {0, 0}, {1, 0}, {0, 1}));
    for (TopExp_Explorer faces(shape, TopAbs_FACE); faces.More(); faces.Next()) {
      if (conicSurface(TopoDS::Face(faces.Current()))) {
        GProp_GProps props;
        detail::surfaceProperties(faces.Current(), props);
        CHECK_THAT(props.Mass(), WithinRel(cut.arc * 25.0, 1e-6));
      }
    }
    // A bar across the blend, through the top and the side.
    checkBooleans(shape, BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(25.0, 12.5, 20.0), gp_Dir(1, 0, 0)), 3.0, 30.0).Shape());
    // A bar along the blend, through both end faces.
    checkBooleans(shape, BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(38.0, -5.0, 18.0), gp_Dir(0, 1, 0)), 1.5, 35.0).Shape());

    // Shelled open at the bottom: the wall inside the blend stays tangent to the walls beside it. The
    // wall is under the least radius of curvature of these conics (0.5 at rho 0.2, 0.7 at 0.8).
    if (rho < 0.1 || rho > 0.9) {
      continue;
    }
    TopTools_ListOfShape open;
    for (TopExp_Explorer faces(shape, TopAbs_FACE); faces.More(); faces.Next()) {
      GProp_GProps props;
      BRepGProp::SurfaceProperties(faces.Current(), props);
      if (std::abs(props.CentreOfMass().Z()) < 1e-9) {
        open.Append(faces.Current());
      }
    }
    REQUIRE(open.Extent() == 1);
    BRepOffsetAPI_MakeThickSolid shell;
    shell.MakeThickSolidByJoin(shape, open, -0.4, 1e-6);
    REQUIRE(shell.IsDone());
    CHECK(BRepCheck_Analyzer(shell.Shape()).IsValid());
    CHECK(detail::countSubshapes(shell.Shape(), TopAbs_FACE) == 13);
    const Seams shelled = checkSeams(shell.Shape());
    CHECK(shelled.tangent == 4);
    CHECK(shelled.crossing == 4);
  }

  // Round the rim of a cylinder, and round the foot of a boss, where the blend adds material.
  const TopoDS_Shape post = BRepPrimAPI_MakeCylinder(10.0, 20.0).Shape();
  const TopoDS_Shape rim = conicOn(post, {edgeOf(post, gp_Pnt(0.0, 10.0, 20.0))}, 2.0, byRho(0.7));
  CHECK(BRepCheck_Analyzer(rim).IsValid());
  CHECK(checkSeams(rim).tangent == 2);
  checkBooleans(rim, BRepPrimAPI_MakeBox(gp_Pnt(0.0, -20.0, -1.0), 30.0, 40.0, 30.0).Shape());

  BRepAlgoAPI_Fuse bossed(BRepPrimAPI_MakeBox(gp_Pnt(-20.0, -20.0, -10.0), 40.0, 40.0, 10.0).Shape(),
                                BRepPrimAPI_MakeCylinder(6.0, 15.0).Shape());
  const TopoDS_Shape foot = conicOn(bossed.Shape(), {edgeOf(bossed.Shape(), gp_Pnt(0.0, 6.0, 0.0))}, 3.0, byRho(0.3));
  CHECK(BRepCheck_Analyzer(foot).IsValid());
  CHECK(checkSeams(foot).tangent == 2);
  checkBooleans(foot, BRepPrimAPI_MakeBox(gp_Pnt(-30.0, 0.0, -5.0), 60.0, 30.0, 30.0).Shape());
}

TEST_CASE("a conic blend along a tangent chain of straight edges and arcs") {
  // A block with its upright edges rounded: its top edges make one closed tangent chain.
  Document document = block();
  std::vector<std::string> upright;
  for (const auto& [one, other] : std::vector<std::pair<std::string, std::string>>{
           {"side:11", "side:12"}, {"side:12", "side:13"}, {"side:13", "side:14"}, {"side:14", "side:11"}}) {
    upright.push_back(edgeBetween(document, "extrude:2:" + one, "extrude:2:" + other));
  }
  const double corner = 5.0;
  document.add("edgeBlend", {{"edges", upright}, {"radius", corner}});
  const double rounded = blockVolume - (4.0 - pi) * corner * corner * height;
  REQUIRE_THAT(volume(document), WithinRel(rounded, 1e-9));
  const std::string top = "edge(extrude:2:end|extrude:2:side:12)";
  for (const double rho : {0.25, 0.5, 0.75}) {
    INFO("rho " << rho);
    Document chained = Document::load(document.save());
    chained.add("edgeBlend", {{"edges", {top}}, {"shape", "conic"}, {"radius", 2.0}, {"rho", rho}});
    REQUIRE(errorOf(chained, 4).empty());
    const Region cut = measured(cornerRegion(2.0, rho, {0, 0}, {1, 0}, {0, 1}));
    const double straight = 2.0 * (width - 2.0 * corner) + 2.0 * (depth - 2.0 * corner);
    // Along the arcs, the section turns about each upright axis at the distance of its centroid.
    const double turned = 2.0 * pi * (corner - cut.centroidX) * cut.area;
    CHECK_THAT(rounded - volume(chained), WithinRel(cut.area * straight + turned, 1e-6));
    const auto stats = chained.solid()->stats();
    CHECK(stats.valid);
    CHECK(stats.faces == 18);
    CHECK(stats.edges == 40);
    checkSound(chained);
  }

  const TopoDS_Shape box = BRepPrimAPI_MakeBox(40.0, 25.0, 20.0).Shape();
  BRepFilletAPI_MakeFillet uprights(box);
  for (const auto& [x, y] : std::vector<std::pair<double, double>>{{0, 0}, {40, 0}, {40, 25}, {0, 25}}) {
    uprights.Add(corner, edgeOf(box, gp_Pnt(x, y, 10.0)));
  }
  const TopoDS_Shape shape = conicOn(uprights.Shape(), {edgeOf(uprights.Shape(), gp_Pnt(40.0, 12.5, 20.0))}, 2.0, byRho(0.6));
  CHECK(BRepCheck_Analyzer(shape).IsValid());
  const Seams seams = checkSeams(shape);
  // Two contact curves along each of the eight faces, and the eight seams between the faces.
  CHECK(seams.tangent == 24);
  CHECK(seams.crossing == 0);
  checkBooleans(shape, BRepPrimAPI_MakeBox(gp_Pnt(30.0, 15.0, 10.0), 20.0, 20.0, 20.0).Shape());
}

TEST_CASE("a conic blend in a concave edge, on edges of different lengths, small or nearly flat") {
  // A boss on the block: the blend round its foot is revolved, and adds material.
  Document bossed = block();
  bossed.add("sketch", circle(datum("XY"), 20.0, 12.5, 5.0));
  bossed.add("extrude", {{"sketch", 3}, {"end", 30.0}, {"boolean", "unite"}});
  const std::string foot = edgeBetween(bossed, "extrude:2:end", "extrude:4:side");
  const double bossVolume = volume(bossed);
  bossed.add("edgeBlend", {{"edges", {foot}}, {"shape", "conic"}, {"radius", 2.0}, {"rho", 0.4}});
  REQUIRE(errorOf(bossed, 5).empty());
  const Region ring = measured(cornerRegion(2.0, 0.4, {5.0, 20.0}, {1, 0}, {0, 1}));
  CHECK_THAT(volume(bossed) - bossVolume, WithinRel(2.0 * pi * ring.centroidX * ring.area, 1e-6));
  CHECK(bossed.solid()->stats().valid);
  checkSound(bossed);

  // Two edges apart, 25 and 40 mm long, in one set.
  Document apart = block();
  const std::string bottomFront = edgeBetween(apart, "extrude:2:start", "extrude:2:side:11");
  apart.add("edgeBlend", {{"edges", {topRightEdge, bottomFront}}, {"shape", "conic"}, {"radius", 3.0}, {"rho", 0.45}});
  const Region cut = measured(cornerRegion(3.0, 0.45, {0, 0}, {1, 0}, {0, 1}));
  CHECK_THAT(blockVolume - volume(apart), WithinRel(cut.area * (depth + width), 1e-6));
  CHECK(apart.solid()->stats().faces == 8);
  CHECK(apart.solid()->stats().edges == 18);
  checkSound(apart);

  Document small = block();
  small.add("edgeBlend", {{"edges", {topRightEdge}}, {"shape", "conic"}, {"radius", 0.05}, {"rho", 0.5}});
  REQUIRE(errorOf(small, 3).empty());
  checkConicOnBlock(small, 0.05, 0.5);

  for (const double rho : {0.02, 0.98}) {
    INFO("rho " << rho);
    Document document = block();
    document.add("edgeBlend", {{"edges", {topRightEdge}}, {"shape", "conic"}, {"radius", 4.0}, {"rho", rho}});
    REQUIRE(errorOf(document, 3).empty());
    checkConicOnBlock(document, 4.0, rho);
  }
}

TEST_CASE("a conic blend in the concave feet of a rib") {
  // A rib standing across a block: its two feet are concave edges.
  BRepAlgoAPI_Fuse fused(BRepPrimAPI_MakeBox(40.0, 25.0, 20.0).Shape(), BRepPrimAPI_MakeBox(gp_Pnt(10.0, 0.0, 0.0), 10.0, 25.0, 30.0).Shape());
  ShapeUpgrade_UnifySameDomain unify(fused.Shape());
  unify.Build();
  const TopoDS_Shape ribbed = unify.Shape();
  REQUIRE_THAT(shapeVolume(ribbed), WithinRel(20000.0 + 2500.0, 1e-9));
  const int facesBefore = detail::countSubshapes(ribbed, TopAbs_FACE);
  const int edgesBefore = detail::countSubshapes(ribbed, TopAbs_EDGE);
  const TopoDS_Shape shape =
      conicOn(ribbed, {edgeOf(ribbed, gp_Pnt(10.0, 12.5, 20.0)), edgeOf(ribbed, gp_Pnt(20.0, 12.5, 20.0))}, 3.0, byRho(0.6));
  CHECK(BRepCheck_Analyzer(shape).IsValid());
  const Region fill = measured(cornerRegion(3.0, 0.6, {0, 0}, {1, 0}, {0, 1}));
  CHECK_THAT(shapeVolume(shape) - 22500.0, WithinRel(2.0 * fill.area * depth, 1e-6));
  CHECK(detail::countSubshapes(shape, TopAbs_FACE) == facesBefore + 2);
  CHECK(detail::countSubshapes(shape, TopAbs_EDGE) == edgesBefore + 6);
  const Seams seams = checkSeams(shape);
  CHECK(seams.tangent == 4);
  CHECK(seams.crossing == 4);
  checkBooleans(shape, BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(0.0, 12.5, 21.0), gp_Dir(1, 0, 0)), 2.0, 40.0).Shape());
}

TEST_CASE("a conic blend keeps its face's name when its section changes, for the features after it") {
  Document document = block();
  document.add("edgeBlend", {{"edges", {topRightEdge}}, {"shape", "conic"}, {"radius", 4.0}, {"rho", 0.6}});
  // A bore through the foot and the blend.
  document.add("sketch", circle(datum("XY"), 38.0, 12.5, 1.5));
  document.add("extrude", {{"sketch", 4}, {"end", 30.0}, {"boolean", "subtract"}});
  INFO(errorOf(document, 5));
  REQUIRE(errorOf(document, 5).empty());
  const double first = volume(document);
  CHECK(document.solid()->stats().valid);
  document.update(3, {{"edges", {topRightEdge}}, {"shape", "conic"}, {"radius", 4.0}, {"rho", 0.3}});
  CHECK(errorOf(document, 5).empty());
  CHECK(document.solid()->stats().valid);
  CHECK(hasFace(document, blendFace));
  // A flatter section leaves less of the block.
  CHECK(volume(document) < first);
  checkSound(document);
}

TEST_CASE("a draft from edges keeps each edge in place and tilts its face by the angle") {
  const double tilt = std::tan(5.0 * pi / 180.0);
  // The four feet together: the block becomes a frustum, its foot unchanged.
  Document all = block();
  std::vector<std::string> feet;
  for (const char* side : {"side:11", "side:12", "side:13", "side:14"}) {
    feet.push_back(edgeBetween(all, "extrude:2:start", std::string("extrude:2:") + side));
  }
  all.add("draft", {{"type", "edges"}, {"edges", feet}, {"angle", 5.0}});
  REQUIRE(errorOf(all, 3).empty());
  const double in = height * tilt;
  const double frustum = height / 6.0 * (width * depth + 4.0 * (width - in) * (depth - in) + (width - 2.0 * in) * (depth - 2.0 * in));
  CHECK_THAT(volume(all), WithinRel(frustum, 1e-9));
  CHECK(all.solid()->stats().faces == 6);
  CHECK(all.solid()->stats().edges == 12);
  checkPoint(faceCentre(all, "extrude:2:start"), {width / 2.0, depth / 2.0, 0.0});
  checkPoint(faceCentre(all, "extrude:2:end"), {width / 2.0, depth / 2.0, height});
  checkSound(all);

  // One foot: the face leans in by the angle about it, its centroid half its height in.
  Document one = block();
  const std::string bottomRight = edgeBetween(one, "extrude:2:start", "extrude:2:side:12");
  one.add("draft", {{"type", "edges"}, {"edges", {bottomRight}}, {"angle", 5.0}});
  checkPoint(faceCentre(one, "extrude:2:side:12"), {width - height / 2.0 * tilt, depth / 2.0, height / 2.0});
  checkPoint(faceCentre(one, "extrude:2:start"), {width / 2.0, depth / 2.0, 0.0});

  // Drawn downwards, from a top edge: the face below it leans in going down, the top stays.
  Document reversed = block();
  Json down = axisDatum("Z");
  down["reverse"] = true;
  reversed.add("draft", {{"type", "edges"}, {"edges", {topRightEdge}}, {"angle", 5.0}, {"direction", down}});
  INFO(errorOf(reversed, 3));
  REQUIRE(errorOf(reversed, 3).empty());
  CHECK_THAT(blockVolume - volume(reversed), WithinRel(0.5 * height * height * tilt * depth, 1e-9));
  checkPoint(faceCentre(reversed, "extrude:2:side:12"), {width - height / 2.0 * tilt, depth / 2.0, height / 2.0});
  checkPoint(faceCentre(reversed, "extrude:2:end"), {width / 2.0, depth / 2.0, height});
  checkSound(reversed);

  // A negative angle leans the face out.
  Document out = block();
  out.add("draft", {{"type", "edges"}, {"edges", {bottomRight}}, {"angle", -5.0}});
  CHECK_THAT(volume(out) - blockVolume, WithinRel(0.5 * height * height * tilt * depth, 1e-9));
}

namespace {

// The block shelled open at the bottom, its walls `wall` thick: the cavity's section is the inner
// parallel of the outer one (each square corner gives back `wall * wall`, the blend its turning
// `wall * wall * pi / 4`) carried down to the open bottom.
void checkShelled(Document& document, double boundary, double rho, double wall) {
  document.add("shell", {{"faces", {"extrude:2:start"}}, {"thickness", wall}});
  INFO(errorOf(document, 4));
  REQUIRE(errorOf(document, 4).empty());
  const Region cut = measured(cornerRegion(boundary, rho, {0, 0}, {1, 0}, {0, 1}));
  const double section = width * height - cut.area;
  const double perimeter = 2.0 * (width + height) - 2.0 * boundary + cut.arc;
  const double inner = section - wall * perimeter + wall * wall * (3.0 + pi / 4.0) + (width - 2.0 * wall) * wall;
  CHECK_THAT(volume(document), WithinRel(section * depth - inner * (depth - 2.0 * wall), 1e-6));
  const auto stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 13);
  checkSound(document);
}

}  // namespace

TEST_CASE("a body with a conic blend is shelled as one with a circular blend") {
  Document circular = block();
  circular.add("edgeBlend", {{"edges", {topRightEdge}}, {"radius", 4.0}});
  checkShelled(circular, 4.0, halfSine / (1.0 + halfSine), 1.0);
  for (const double rho : {0.3, 0.6}) {
    INFO("rho " << rho);
    Document document = block();
    document.add("edgeBlend", {{"edges", {topRightEdge}}, {"shape", "conic"}, {"radius", 4.0}, {"rho", rho}});
    checkShelled(document, 4.0, rho, 1.0);
  }

  // Closed all round: the offset of the whole body, taken from it.
  Document closed = block();
  closed.add("edgeBlend", {{"edges", {topRightEdge}}, {"shape", "conic"}, {"radius", 4.0}, {"rho", 0.6}});
  const double solid = volume(closed);
  closed.add("shell", {{"type", "shellAllFaces"}, {"thickness", 1.0}});
  INFO(errorOf(closed, 4));
  REQUIRE(errorOf(closed, 4).empty());
  const Region cut = measured(cornerRegion(4.0, 0.6, {0, 0}, {1, 0}, {0, 1}));
  const double inner = width * height - cut.area - (2.0 * (width + height) - 8.0 + cut.arc) + 3.0 + pi / 4.0;
  CHECK_THAT(volume(closed), WithinRel(solid - inner * (depth - 2.0), 1e-6));
  CHECK(closed.solid()->stats().valid);
}
