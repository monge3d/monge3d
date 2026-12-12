// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"
#include "stage_timing.hpp"

#include <TopoDS_Shell.hxx>

#include <BOPAlgo_Builder.hxx>
#include <BRepAlgoAPI_Splitter.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <BRepOffsetAPI_MakeOffset.hxx>
#include <BRepOffsetAPI_MakePipe.hxx>
#include <BRepOffsetAPI_MakePipeShell.hxx>
#include <BRepPrimAPI_MakeRevol.hxx>
#include <BRepTopAdaptor_FClass2d.hxx>
#include <BRepTools.hxx>
#include <BRepTools_WireExplorer.hxx>
#include <BRepAdaptor_Curve.hxx>
#include <Geom2dAPI_InterCurveCurve.hxx>
#include <GeomAPI.hxx>
#include <Geom_TrimmedCurve.hxx>
#include <TopoDS_Iterator.hxx>
#include <gp_Ax1.hxx>

#include <algorithm>
#include <iterator>

namespace kernel {

using namespace detail;

namespace {

// Two points of a profile closer than this are one.
constexpr double samePoint = 1e-7;

// The plane a section is built in, with the conversions between its
// coordinates and space.
struct Planar {
  gp_Pnt origin;
  gp_Dir normal;
  gp_Dir xDir;
  gp_Vec yVec;
  gp_Pln plane;

  Planar(const Frame& frame, const gp_Pnt& at)
      : origin(at), normal(toDir(frame.normal)), xDir(toDir(frame.x)), yVec(gp_Vec(normal).Crossed(gp_Vec(xDir))),
        plane(gp_Ax3(origin, normal, xDir)) {}

  gp_Pnt lift(const std::array<double, 2>& p) const { return origin.Translated(gp_Vec(xDir) * p[0] + yVec * p[1]); }
  std::array<double, 2> drop(const gp_Pnt& p) const {
    const gp_Vec at(origin, p);
    return {at.Dot(gp_Vec(xDir)), at.Dot(yVec)};
  }
};

struct Node {
  std::array<double, 2> at{};
  TopoDS_Vertex vertex;
  std::vector<std::size_t> edges;
};

struct Piece {
  TopoDS_Edge edge;
  std::uint32_t entity = 0;
  // What the face swept from the edge is called after "side:"; the entity when empty.
  std::string label;
  std::size_t from = 0;
  std::size_t to = 0;
  bool closed = false;
  bool used = false;
};

struct Curves {
  std::vector<Node> nodes;
  std::vector<Piece> pieces;
};

// The ellipse of a profile curve, its major radius along the x direction as
// the geometry library takes it.
Handle(Geom_Ellipse) profileEllipse(const ProfileCurve& curve, const Planar& planar) {
  if (!(curve.radius > 1e-9) || !(curve.minorRadius > 1e-9)) {
    throw std::invalid_argument("an ellipse of the profile has no size");
  }
  double major = curve.radius;
  double minor = curve.minorRadius;
  double turn = curve.rotation * std::numbers::pi / 180.0;
  if (minor > major) {
    std::swap(major, minor);
    turn += std::numbers::pi / 2.0;
  }
  const gp_Dir x(gp_Vec(planar.xDir) * std::cos(turn) + planar.yVec * std::sin(turn));
  return new Geom_Ellipse(gp_Ax2(planar.lift(curve.centre), planar.normal, x), major, minor);
}

// The curves of a profile as edges. Curve ends that coincide share one vertex,
// so that loops are closed topologically and every edge keeps its identity up
// to the sweep.
Curves makeCurves(const Profile& profile, const Planar& planar) {
  Curves curves;
  auto& nodes = curves.nodes;
  const auto nodeAt = [&](const std::array<double, 2>& p) {
    for (std::size_t k = 0; k < nodes.size(); ++k) {
      if (std::hypot(nodes[k].at[0] - p[0], nodes[k].at[1] - p[1]) < samePoint) {
        return k;
      }
    }
    nodes.push_back({p, BRepBuilderAPI_MakeVertex(planar.lift(p)).Vertex(), {}});
    return nodes.size() - 1;
  };
  for (const ProfileCurve& curve : profile.curves) {
    Piece piece;
    piece.entity = curve.entity;
    if (curve.kind == ProfileCurve::Kind::Circle) {
      if (!(curve.radius > 1e-9)) {
        throw std::invalid_argument("a circle of the profile has no radius");
      }
      piece.edge =
          BRepBuilderAPI_MakeEdge(gp_Circ(gp_Ax2(planar.lift(curve.centre), planar.normal, planar.xDir), curve.radius))
              .Edge();
      piece.closed = true;
    } else if (curve.kind == ProfileCurve::Kind::Ellipse && !curve.partial) {
      piece.edge = BRepBuilderAPI_MakeEdge(profileEllipse(curve, planar)).Edge();
      piece.closed = true;
    } else if (curve.kind == ProfileCurve::Kind::Spline && !curve.spline) {
      throw std::invalid_argument("a spline of the profile has no shape");
    } else if (curve.kind == ProfileCurve::Kind::Spline && (curve.spline->periodic || std::hypot(curve.a[0] - curve.b[0], curve.a[1] - curve.b[1]) < samePoint)) {
      piece.edge = planeSplineEdge(*curve.spline, [&](const std::array<double, 2>& p) { return planar.lift(p); });
      piece.closed = true;
    } else {
      piece.from = nodeAt(curve.a);
      piece.to = nodeAt(curve.b);
      if (piece.from == piece.to) {
        throw std::invalid_argument("a curve of the profile has no length");
      }
      if (curve.kind == ProfileCurve::Kind::Line) {
        piece.edge = BRepBuilderAPI_MakeEdge(nodes[piece.from].vertex, nodes[piece.to].vertex).Edge();
      } else if (curve.kind == ProfileCurve::Kind::Spline) {
        const TopoDS_Edge free = planeSplineEdge(*curve.spline, [&](const std::array<double, 2>& p) { return planar.lift(p); });
        double first = 0.0;
        double last = 0.0;
        const Handle(Geom_Curve) shape = BRep_Tool::Curve(free, first, last);
        BRepBuilderAPI_MakeEdge spline(shape, nodes[piece.from].vertex, nodes[piece.to].vertex, first, last);
        if (!spline.IsDone()) {
          throw std::invalid_argument("a spline of the profile does not pass through its end points");
        }
        piece.edge = spline.Edge();
      } else if (curve.kind == ProfileCurve::Kind::Ellipse) {
        BRepBuilderAPI_MakeEdge part(profileEllipse(curve, planar), nodes[piece.from].vertex, nodes[piece.to].vertex);
        if (!part.IsDone()) {
          throw std::invalid_argument("a part of an ellipse of the profile does not pass through its end points");
        }
        piece.edge = part.Edge();
      } else {
        const double radius = std::hypot(curve.a[0] - curve.centre[0], curve.a[1] - curve.centre[1]);
        const Handle(Geom_Circle) circle =
            new Geom_Circle(gp_Ax2(planar.lift(curve.centre), planar.normal, planar.xDir), radius);
        BRepBuilderAPI_MakeEdge arc(circle, nodes[piece.from].vertex, nodes[piece.to].vertex);
        if (!arc.IsDone()) {
          throw std::invalid_argument("an arc of the profile does not pass through its end points");
        }
        piece.edge = arc.Edge();
      }
      nodes[piece.from].edges.push_back(curves.pieces.size());
      nodes[piece.to].edges.push_back(curves.pieces.size());
    }
    curves.pieces.push_back(piece);
  }
  // Edges of curves in space are rebuilt on the vertices of the profile, moved
  // with the plane when the section is built away from where it was drawn.
  const gp_Pnt drawn = toPnt(profile.frame.origin);
  const gp_Vec shift(drawn, planar.origin);
  for (const ProfileWire& wire : profile.wires) {
    const Curve::Impl& source = wire.curve->impl();
    std::vector<std::uint32_t> ids = wire.edges;
    if (ids.empty()) {
      for (std::uint32_t id = 1; id <= source.edges.size(); ++id) {
        ids.push_back(id);
      }
    }
    for (const std::uint32_t id : ids) {
      const TopoDS_Edge& edge = source.edges.at(id - 1);
      double first = 0.0;
      double last = 0.0;
      const Handle(Geom_Curve) curve = BRep_Tool::Curve(edge, first, last);
      for (int k = 0; k <= 8; ++k) {
        if (std::abs(gp_Vec(drawn, curve->Value(first + (last - first) * k / 8.0)).Dot(gp_Vec(planar.normal))) > 1e-6) {
          throw std::invalid_argument("the curves of the section do not all lie in one plane: " + wire.label + source.edgeNames[id - 1] +
                                      " leaves it");
        }
      }
      const Handle(Geom_Curve) placed = Handle(Geom_Curve)::DownCast(curve->Translated(shift));
      Piece piece;
      piece.entity = wire.entity;
      piece.label = wire.label + source.edgeNames[id - 1];
      const gp_Pnt from = placed->Value(first);
      const gp_Pnt to = placed->Value(last);
      if (from.Distance(to) < samePoint) {
        piece.edge = BRepBuilderAPI_MakeEdge(placed, first, last).Edge();
        piece.closed = true;
      } else {
        piece.from = nodeAt(planar.drop(from));
        piece.to = nodeAt(planar.drop(to));
        BRepBuilderAPI_MakeEdge maker(placed, nodes[piece.from].vertex, nodes[piece.to].vertex, first, last);
        if (!maker.IsDone()) {
          throw std::runtime_error("a curve of the section could not be taken into it: " + piece.label);
        }
        piece.edge = maker.Edge();
        nodes[piece.from].edges.push_back(curves.pieces.size());
        nodes[piece.to].edges.push_back(curves.pieces.size());
      }
      curves.pieces.push_back(piece);
    }
  }
  if (curves.pieces.empty()) {
    throw std::invalid_argument("the section has no curve to sweep");
  }
  return curves;
}

struct SectionEdge {
  TopoDS_Edge edge;
  std::uint32_t entity = 0;
  // What the face swept from the edge is called after "side:".
  std::string label;
};

struct Loop {
  TopoDS_Wire wire;
  // The lowest sketch entity of the loop: what identifies it in a name.
  std::uint32_t entity = 0;
};

struct Section {
  std::vector<TopoDS_Face> faces;
  // The entity of the outer loop of each face.
  std::vector<std::uint32_t> faceEntity;
  std::vector<SectionEdge> edges;

  TopoDS_Compound compound(bool reversed) const {
    BRep_Builder builder;
    TopoDS_Compound all;
    builder.MakeCompound(all);
    for (const TopoDS_Face& face : faces) {
      builder.Add(all, reversed ? face.Reversed() : TopoDS_Shape(face));
    }
    return all;
  }

  const SectionEdge* find(const TopoDS_Shape& edge) const {
    for (const SectionEdge& known : edges) {
      if (known.edge.IsSame(edge)) {
        return &known;
      }
    }
    return nullptr;
  }
};

// Faces from loops that neither cross nor touch: a loop inside an odd number
// of others is a hole of the loop just around it. One loop is then inside
// another entirely or not at all, and any one of its points tells which.
void fillLoops(const std::vector<Loop>& loops, const Planar& planar, Section& section) {
  std::vector<TopoDS_Face> filled;
  filled.reserve(loops.size());
  for (const Loop& loop : loops) {
    filled.push_back(BRepBuilderAPI_MakeFace(planar.plane, loop.wire, true).Face());
  }
  const auto contains = [&](std::size_t outer, std::size_t inner) {
    const gp_Pnt probe = BRep_Tool::Pnt(TopoDS::Vertex(TopExp_Explorer(loops[inner].wire, TopAbs_VERTEX).Current()));
    BRepClass_FaceClassifier classifier(filled[outer], probe, samePoint);
    return classifier.State() == TopAbs_IN;
  };
  std::vector<std::vector<std::size_t>> containers(loops.size());
  for (std::size_t inner = 0; inner < loops.size(); ++inner) {
    for (std::size_t outer = 0; outer < loops.size(); ++outer) {
      if (outer != inner && contains(outer, inner)) {
        containers[inner].push_back(outer);
      }
    }
  }
  BRep_Builder builder;
  for (std::size_t outer = 0; outer < loops.size(); ++outer) {
    if (containers[outer].size() % 2 != 0) {
      continue;
    }
    TopoDS_Face face = BRepBuilderAPI_MakeFace(planar.plane, loops[outer].wire, true).Face();
    for (std::size_t inner = 0; inner < loops.size(); ++inner) {
      const bool directChild =
          containers[inner].size() == containers[outer].size() + 1 &&
          std::find(containers[inner].begin(), containers[inner].end(), outer) != containers[inner].end();
      if (directChild) {
        builder.Add(face, loops[inner].wire);
      }
    }
    ShapeFix_Face fix(face);
    fix.FixOrientation();
    section.faces.push_back(fix.Face());
    section.faceEntity.push_back(loops[outer].entity);
  }
}

// The section made of the closed loops of the curves, which may only meet at
// their ends, two at a time.
// The curve of a piece in the coordinates of the plane, over the range of its edge.
Handle(Geom2d_Curve) flatCurve(const Piece& piece, const Planar& planar) {
  double first = 0.0;
  double last = 0.0;
  const Handle(Geom_Curve) curve = BRep_Tool::Curve(piece.edge, first, last);
  return GeomAPI::To2d(new Geom_TrimmedCurve(curve, first, last), planar.plane);
}

struct CrossingCurves : std::invalid_argument {
  using std::invalid_argument::invalid_argument;
};

Section loopSection(Curves& curves, const Planar& planar) {
  auto& nodes = curves.nodes;
  auto& pieces = curves.pieces;
  for (const Node& node : nodes) {
    if (node.edges.size() != 2) {
      throw std::invalid_argument(
          std::string(node.edges.size() < 2 ? "the profile is open at (" : "the profile branches at (") +
          std::to_string(node.at[0]) + ", " + std::to_string(node.at[1]) + ")");
    }
  }

  std::optional<timing::Stage> crossings(std::in_place, "section.crossings");
  // Loops that cross or overlap would be swept into solids that overlap, and
  // their nesting would depend on which point of a loop is tested.
  std::vector<Bnd_Box> boxes(pieces.size());
  Bnd_Box whole;
  for (std::size_t k = 0; k < pieces.size(); ++k) {
    BRepBndLib::Add(pieces[k].edge, boxes[k]);
    whole.Add(boxes[k]);
  }
  // Where a line leaves an arc tangentially the two stay closer than any
  // tolerance over a short length, and their contact is found a little off
  // their common end.
  const double atNode = 1e-5 * std::max(1.0, std::sqrt(whole.SquareExtent()));
  const auto isEnd = [&](const Piece& piece, const std::array<double, 2>& where) {
    const auto near = [&](std::size_t node) {
      return std::hypot(nodes[node].at[0] - where[0], nodes[node].at[1] - where[1]) < atNode;
    };
    return !piece.closed && (near(piece.from) || near(piece.to));
  };
  const auto crossing = [](const std::array<double, 2>& where) {
    return CrossingCurves("the curves of the profile cross or overlap at (" + std::to_string(where[0]) + ", " +
                                 std::to_string(where[1]) + "): each loop must be separate from the others, or regions must be chosen");
  };
  // A free-form curve is met in the plane: the distance in space between a
  // B-spline and a curve touching it at both its ends is searched globally,
  // which takes minutes on such a contact.
  std::vector<Handle(Geom2d_Curve)> flat(pieces.size());
  for (std::size_t k = 0; k < pieces.size(); ++k) {
    const GeomAbs_CurveType type = BRepAdaptor_Curve(pieces[k].edge).GetType();
    if (type == GeomAbs_Line || type == GeomAbs_Circle) {
      continue;
    }
    flat[k] = flatCurve(pieces[k], planar);
    // A curve that crosses itself, as a figure eight, bounds no one region.
    // A closed one meets itself where it starts, which is no crossing.
    const gp_Pnt2d start = flat[k]->Value(flat[k]->FirstParameter());
    Geom2dAPI_InterCurveCurve self(flat[k], samePoint);
    for (int n = 1; n <= self.NbPoints(); ++n) {
      const gp_Pnt2d at = self.Point(n);
      if (!(pieces[k].closed && at.Distance(start) < atNode)) {
        throw crossing({at.X(), at.Y()});
      }
    }
    if (self.NbSegments() > 0) {
      throw crossing({start.X(), start.Y()});
    }
  }
  for (std::size_t i = 0; i < pieces.size(); ++i) {
    for (std::size_t j = i + 1; j < pieces.size(); ++j) {
      if (boxes[i].IsOut(boxes[j])) {
        continue;
      }
      const auto check = [&](const std::array<double, 2>& where) {
        if (!(isEnd(pieces[i], where) && isEnd(pieces[j], where))) {
          throw crossing(where);
        }
      };
      if (!flat[i].IsNull() || !flat[j].IsNull()) {
        const Handle(Geom2d_Curve) one = flat[i].IsNull() ? flatCurve(pieces[i], planar) : flat[i];
        const Handle(Geom2d_Curve) other = flat[j].IsNull() ? flatCurve(pieces[j], planar) : flat[j];
        Geom2dAPI_InterCurveCurve meeting(one, other, samePoint);
        for (int n = 1; n <= meeting.NbPoints(); ++n) {
          check({meeting.Point(n).X(), meeting.Point(n).Y()});
        }
        // An overlap is allowed only as the short contact of a tangent join.
        for (int n = 1; n <= meeting.NbSegments(); ++n) {
          Handle(Geom2d_Curve) along;
          Handle(Geom2d_Curve) unused;
          meeting.Segment(n, along, unused);
          const double from = along->FirstParameter();
          const double to = along->LastParameter();
          for (const double t : {from, (from + to) / 2.0, to}) {
            const gp_Pnt2d at = along->Value(t);
            check({at.X(), at.Y()});
          }
        }
        continue;
      }
      BRepExtrema_DistShapeShape distance(pieces[i].edge, pieces[j].edge);
      if (!distance.IsDone() || distance.Value() > samePoint) {
        continue;
      }
      for (int k = 1; k <= distance.NbSolution(); ++k) {
        check(planar.drop(distance.PointOnShape1(k)));
      }
    }
  }

  crossings.reset();
  const timing::Stage assembling("section.loops");
  Section section;
  std::vector<Loop> loops;
  for (std::size_t first = 0; first < pieces.size(); ++first) {
    if (pieces[first].used) {
      continue;
    }
    BRepBuilderAPI_MakeWire wire;
    std::uint32_t lowest = pieces[first].entity;
    std::size_t current = first;
    std::size_t node = pieces[first].to;
    while (!pieces[current].used) {
      pieces[current].used = true;
      lowest = std::min(lowest, pieces[current].entity);
      wire.Add(pieces[current].edge);
      if (pieces[current].closed) {
        break;
      }
      const auto& around = nodes[node].edges;
      current = around[0] == current ? around[1] : around[0];
      node = pieces[current].from == node ? pieces[current].to : pieces[current].from;
    }
    if (!wire.IsDone()) {
      throw std::runtime_error("a loop of the profile could not be assembled");
    }
    loops.push_back({wire.Wire(), lowest});
  }
  for (const Piece& piece : pieces) {
    section.edges.push_back({piece.edge, piece.entity, piece.label.empty() ? std::to_string(piece.entity) : piece.label});
  }
  fillLoops(loops, planar, section);
  return section;
}

using EntityByEdge = NCollection_DataMap<TopoDS_Shape, std::uint32_t, TopTools_ShapeMapHasher>;

// One of the areas the curves enclose once they are split where they meet.
struct Cell {
  TopoDS_Face face;
  std::set<std::uint32_t> curves;
};

bool isBoundary(const TopoDS_Shape& edge) {
  return edge.Orientation() == TopAbs_FORWARD || edge.Orientation() == TopAbs_REVERSED;
}

// Splits a sheet of the plane, larger than the curves, by the curves. Every
// piece of the sheet but the one around them all is a cell. Curves that end
// inside a cell without closing anything bound nothing and are left out.
std::vector<Cell> cellsOf(const Curves& curves, const Planar& planar, EntityByEdge& entityOf) {
  Bnd_Box box;
  for (const Piece& piece : curves.pieces) {
    BRepBndLib::Add(piece.edge, box);
  }
  const auto low = planar.drop(box.CornerMin());
  const auto high = planar.drop(box.CornerMax());
  const std::array<double, 2> centre{(low[0] + high[0]) / 2.0, (low[1] + high[1]) / 2.0};
  const double reach = std::sqrt(box.SquareExtent()) + 1.0;
  const TopoDS_Face sheet = BRepBuilderAPI_MakeFace(planar.plane, centre[0] - reach, centre[0] + reach,
                                                    centre[1] - reach, centre[1] + reach)
                                .Face();
  BOPAlgo_Builder builder;
  builder.AddArgument(sheet);
  for (const Piece& piece : curves.pieces) {
    builder.AddArgument(piece.edge);
  }
  builder.Perform();
  if (builder.HasErrors()) {
    throw std::runtime_error("the regions of the sketch could not be worked out");
  }
  const auto images = [&](const TopoDS_Shape& shape) {
    std::vector<TopoDS_Shape> result;
    for (const TopoDS_Shape& image : builder.Modified(shape)) {
      result.push_back(image);
    }
    if (result.empty() && !builder.IsDeleted(shape)) {
      result.push_back(shape);
    }
    return result;
  };
  // Where two curves run along each other, the common stretch belongs to the
  // one with the lower number.
  for (const Piece& piece : curves.pieces) {
    for (const TopoDS_Shape& image : images(piece.edge)) {
      if (!entityOf.IsBound(image) || entityOf.Find(image) > piece.entity) {
        entityOf.Bind(image, piece.entity);
        entityOf.ChangeFind(image) = piece.entity;
      }
    }
  }
  TopTools_MapOfShape border;
  for (TopExp_Explorer edge(sheet, TopAbs_EDGE); edge.More(); edge.Next()) {
    for (const TopoDS_Shape& image : images(edge.Current())) {
      border.Add(image);
    }
  }

  std::vector<Cell> cells;
  for (const TopoDS_Shape& piece : images(sheet)) {
    if (piece.ShapeType() != TopAbs_FACE) {
      continue;
    }
    bool outside = false;
    Cell cell;
    std::vector<TopoDS_Wire> wires;
    const TopoDS_Wire outer = BRepTools::OuterWire(TopoDS::Face(piece));
    for (TopoDS_Iterator child(piece); child.More(); child.Next()) {
      if (child.Value().ShapeType() != TopAbs_WIRE) {
        continue;
      }
      bool bounds = false;
      for (TopoDS_Iterator edge(child.Value()); edge.More(); edge.Next()) {
        if (!isBoundary(edge.Value())) {
          continue;
        }
        bounds = true;
        if (border.Contains(edge.Value())) {
          outside = true;
        } else if (entityOf.IsBound(edge.Value())) {
          cell.curves.insert(entityOf.Find(edge.Value()));
        }
      }
      if (bounds && !child.Value().IsSame(outer)) {
        wires.push_back(TopoDS::Wire(child.Value()));
      }
    }
    if (outside || outer.IsNull()) {
      continue;
    }
    TopoDS_Face face = BRepBuilderAPI_MakeFace(planar.plane, outer, true).Face();
    BRep_Builder add;
    for (const TopoDS_Wire& wire : wires) {
      add.Add(face, wire);
    }
    ShapeFix_Face fix(face);
    fix.FixOrientation();
    cell.face = fix.Face();
    cells.push_back(std::move(cell));
  }
  return cells;
}

bool inside(const TopoDS_Face& face, const gp_Pnt& point) {
  BRepClass_FaceClassifier classifier(face, point, samePoint);
  return classifier.State() == TopAbs_IN;
}

// A point strictly inside a face: its centre of mass when that is inside, or
// else a point just off the middle of one of its edges.
gp_Pnt pointInside(const TopoDS_Face& face, const Planar& planar) {
  GProp_GProps props;
  BRepGProp::SurfaceProperties(face, props);
  if (inside(face, props.CentreOfMass())) {
    return props.CentreOfMass();
  }
  const double step = 1e-3 * std::max(1.0, std::sqrt(props.Mass()));
  for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
    const BRepAdaptor_Curve curve(TopoDS::Edge(edge.Current()));
    gp_Pnt middle;
    gp_Vec tangent;
    curve.D1((curve.FirstParameter() + curve.LastParameter()) / 2.0, middle, tangent);
    if (tangent.Magnitude() < 1e-12) {
      continue;
    }
    const gp_Vec across = gp_Vec(planar.normal).Crossed(tangent).Normalized() * step;
    for (const double side : {1.0, -1.0}) {
      const gp_Pnt candidate = middle.Translated(across * side);
      if (inside(face, candidate)) {
        return candidate;
      }
    }
  }
  return props.CentreOfMass();
}

std::string listed(const std::vector<std::uint32_t>& curves) {
  std::string text;
  for (const std::uint32_t curve : curves) {
    text += (text.empty() ? "" : ", ") + std::to_string(curve);
  }
  return text;
}

// The face with its wires turned when they leave its material outside of them,
// as the validity check tells it: by where the infinity of the surface falls.
TopoDS_Face boundingItsInside(const TopoDS_Face& face) {
  const TopoDS_Face forward = TopoDS::Face(face.Oriented(TopAbs_FORWARD));
  BRepTopAdaptor_FClass2d classifier(forward, Precision::PConfusion());
  if (classifier.PerformInfinitePoint() != TopAbs_IN) {
    return face;
  }
  TopoDS_Shape turned = forward.EmptyCopied();
  BRep_Builder builder;
  for (TopoDS_Iterator wire(forward); wire.More(); wire.Next()) {
    builder.Add(turned, wire.Value().Reversed());
  }
  return TopoDS::Face(turned.Oriented(face.Orientation()));
}

// Whether a point lies in one of the areas some of the curves enclose by themselves.
bool insideCurves(const Curves& curves, const std::set<std::uint32_t>& among, const Planar& planar, const gp_Pnt& point) {
  Curves some;
  for (const Piece& piece : curves.pieces) {
    if (among.contains(piece.entity)) {
      some.pieces.push_back(piece);
    }
  }
  if (some.pieces.empty()) {
    return false;
  }
  EntityByEdge unused;
  const auto cells = cellsOf(some, planar, unused);
  return std::any_of(cells.begin(), cells.end(), [&](const Cell& cell) { return inside(cell.face, point); });
}

// A region its curves no longer bound as one: of the cells inside its outer
// curves and outside the others, the one nearest to its point.
std::optional<std::size_t> nearestPiece(const Region& region, const std::vector<Cell>& cells, const Curves& curves,
                                        const Planar& planar) {
  if (!region.point) {
    return std::nullopt;
  }
  const std::set<std::uint32_t> wanted(region.curves.begin(), region.curves.end());
  const std::set<std::uint32_t> outer(region.outer.begin(), region.outer.end());
  std::set<std::uint32_t> holes;
  std::set_difference(wanted.begin(), wanted.end(), outer.begin(), outer.end(), std::inserter(holes, holes.end()));
  const TopoDS_Vertex point = BRepBuilderAPI_MakeVertex(planar.lift(*region.point)).Vertex();
  std::optional<std::size_t> nearest;
  double least = std::numeric_limits<double>::infinity();
  for (std::size_t k = 0; k < cells.size(); ++k) {
    if (cells[k].curves.empty() || !std::includes(wanted.begin(), wanted.end(), cells[k].curves.begin(), cells[k].curves.end())) {
      continue;
    }
    const gp_Pnt within = pointInside(cells[k].face, planar);
    if (!insideCurves(curves, outer, planar, within) || insideCurves(curves, holes, planar, within)) {
      continue;
    }
    BRepExtrema_DistShapeShape distance(point, cells[k].face);
    if (distance.IsDone() && distance.Value() < least) {
      least = distance.Value();
      nearest = k;
    }
  }
  return nearest;
}

// The section made of the regions chosen among the cells of the curves.
// Regions that share a side become one face.
Section regionSection(const std::vector<Region>& regions, const Curves& curves, const Planar& planar) {
  EntityByEdge entityOf;
  const auto cells = cellsOf(curves, planar, entityOf);
  std::vector<std::size_t> chosen;
  for (const Region& region : regions) {
    const std::set<std::uint32_t> wanted(region.curves.begin(), region.curves.end());
    std::vector<std::size_t> candidates;
    for (std::size_t k = 0; k < cells.size(); ++k) {
      if (wanted.empty() ? (region.point && inside(cells[k].face, planar.lift(*region.point)))
                         : cells[k].curves == wanted) {
        candidates.push_back(k);
      }
    }
    if (candidates.size() > 1 && region.point) {
      std::erase_if(candidates,
                    [&](std::size_t k) { return !inside(cells[k].face, planar.lift(*region.point)); });
    }
    if (candidates.empty() && !wanted.empty() && region.point && !region.outer.empty()) {
      if (const auto piece = nearestPiece(region, cells, curves, planar)) {
        candidates.push_back(*piece);
      }
    }
    if (candidates.empty()) {
      throw std::runtime_error(wanted.empty()
                                   ? "no region of the sketch lies under the point given"
                                   : "the region bounded by curves " + listed(region.curves) + " no longer exists in the sketch");
    }
    if (candidates.size() > 1) {
      throw std::runtime_error("several regions of the sketch are bounded by curves " + listed(region.curves) +
                               ": a point inside the one wanted is needed");
    }
    if (std::find(chosen.begin(), chosen.end(), candidates.front()) == chosen.end()) {
      chosen.push_back(candidates.front());
    }
  }
  if (chosen.empty()) {
    throw std::invalid_argument("no region of the sketch is selected");
  }

  Section section;
  const auto addFace = [&](const TopoDS_Face& face, const auto& entityOfEdge) {
    std::uint32_t lowest = std::numeric_limits<std::uint32_t>::max();
    for (TopExp_Explorer edge(BRepTools::OuterWire(face), TopAbs_EDGE); edge.More(); edge.Next()) {
      if (const auto entity = entityOfEdge(edge.Current())) {
        lowest = std::min(lowest, *entity);
      }
    }
    for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
      const auto entity = entityOfEdge(edge.Current());
      if (entity && section.find(edge.Current()) == nullptr) {
        section.edges.push_back({TopoDS::Edge(edge.Current()), *entity, std::to_string(*entity)});
      }
    }
    section.faces.push_back(face);
    section.faceEntity.push_back(lowest);
  };
  // The regions are merged even when there is one: the edges a curve was cut
  // into where others meet it become one again wherever nothing meets it any more.
  BRep_Builder builder;
  TopoDS_Compound together;
  builder.MakeCompound(together);
  for (const std::size_t k : chosen) {
    builder.Add(together, cells[k].face);
  }
  ShapeUpgrade_UnifySameDomain unifier(together, true, true, false);
  unifier.Build();
  const auto history = unifier.History();
  EntityByEdge merged;
  for (EntityByEdge::Iterator it(entityOf); it.More(); it.Next()) {
    if (history->IsRemoved(it.Key())) {
      continue;
    }
    const auto& modified = history->Modified(it.Key());
    const TopoDS_Shape& image = modified.IsEmpty() ? it.Key() : modified.First();
    if (!merged.IsBound(image) || merged.Find(image) > it.Value()) {
      merged.Bind(image, it.Value());
      merged.ChangeFind(image) = it.Value();
    }
  }
  const auto afterMerge = [&](const TopoDS_Shape& edge) -> std::optional<std::uint32_t> {
    return merged.IsBound(edge) ? std::optional(merged.Find(edge)) : std::nullopt;
  };
  for (TopExp_Explorer face(unifier.Shape(), TopAbs_FACE); face.More(); face.Next()) {
    // A region cut out of the sheet and merged can come out inside out.
    addFace(boundingItsInside(TopoDS::Face(face.Current())), afterMerge);
  }
  return section;
}

// The boundary of each face of a section moved in its plane, away from the
// material when the distance is positive. Each edge of the result takes the
// curve of the edge it runs along.
void offsetLoops(const Section& section, double distance, const std::string& suffix, std::vector<Loop>& loops,
                 std::vector<SectionEdge>& edges) {
  const auto loopOf = [&](const TopoDS_Wire& wire, const auto& known) {
    Loop loop{wire, std::numeric_limits<std::uint32_t>::max()};
    for (TopExp_Explorer edge(wire, TopAbs_EDGE); edge.More(); edge.Next()) {
      if (const SectionEdge* source = known(edge.Current())) {
        loop.entity = std::min(loop.entity, source->entity);
        edges.push_back({TopoDS::Edge(edge.Current()), source->entity, source->label + suffix});
      }
    }
    loops.push_back(loop);
  };
  for (const TopoDS_Face& face : section.faces) {
    if (std::abs(distance) < 1e-12) {
      for (TopExp_Explorer wire(face, TopAbs_WIRE); wire.More(); wire.Next()) {
        loopOf(TopoDS::Wire(wire.Current()), [&](const TopoDS_Shape& edge) { return section.find(edge); });
      }
      continue;
    }
    BRepOffsetAPI_MakeOffset maker(face, GeomAbs_Intersection);
    maker.Perform(distance);
    if (!maker.IsDone() || maker.Shape().IsNull()) {
      throw std::runtime_error("the section could not be offset by this distance");
    }
    std::vector<SectionEdge> generated;
    for (const SectionEdge& source : section.edges) {
      for (const TopoDS_Shape& image : maker.Generated(source.edge)) {
        if (image.ShapeType() == TopAbs_EDGE) {
          generated.push_back({TopoDS::Edge(image), source.entity, source.label});
        }
      }
    }
    bool any = false;
    for (TopExp_Explorer wire(maker.Shape(), TopAbs_WIRE); wire.More(); wire.Next()) {
      any = true;
      loopOf(TopoDS::Wire(wire.Current()), [&](const TopoDS_Shape& edge) -> const SectionEdge* {
        for (const SectionEdge& candidate : generated) {
          if (candidate.edge.IsSame(edge)) {
            return &candidate;
          }
        }
        return nullptr;
      });
    }
    if (!any) {
      throw std::runtime_error("nothing is left of the section once offset by this distance");
    }
  }
}

Section offsetSection(const Section& plain, const ProfileOffset& offset, const Planar& planar) {
  Section section;
  std::vector<Loop> loops;
  if (offset.kind == ProfileOffset::Kind::SingleSided) {
    offsetLoops(plain, offset.end, "", loops, section.edges);
  } else {
    if (std::abs(offset.end - offset.start) < 1e-9) {
      throw std::invalid_argument("the two offsets of the section are equal: the wall would have no thickness");
    }
    offsetLoops(plain, offset.start, ":offsetStart", loops, section.edges);
    offsetLoops(plain, offset.end, ":offsetEnd", loops, section.edges);
  }
  fillLoops(loops, planar, section);
  if (section.faces.empty()) {
    throw std::runtime_error("nothing is left of the section once offset");
  }
  return section;
}

Section buildSection(const Profile& profile, const Planar& planar) {
  if (!profile.wires.empty() && (!profile.regions.empty() || profile.offset.kind != ProfileOffset::Kind::None)) {
    throw std::invalid_argument("regions and offsets are only available to a section taken from a sketch alone");
  }
  Curves curves = makeCurves(profile, planar);
  Section section;
  if (!profile.regions.empty()) {
    section = regionSection(profile.regions, curves, planar);
  } else {
    try {
      section = loopSection(curves, planar);
    } catch (const CrossingCurves&) {
      if (profile.fallbackRegions.empty()) {
        throw;
      }
      section = regionSection(profile.fallbackRegions, makeCurves(profile, planar), planar);
    }
  }
  if (profile.offset.kind != ProfileOffset::Kind::None) {
    return offsetSection(section, profile.offset, planar);
  }
  return section;
}

// Lines of a section that carry on one another sweep one surface: joined, they
// give one face, named after the lowest of their curves. Not for a sweep with
// caps: `faceEntity` is left as it was.
Section joinedLines(const Section& section) {
  constexpr double parallel = 1e-9;
  const TopoDS_Compound all = section.compound(false);
  TopTools_IndexedDataMapOfShapeListOfShape ends;
  TopExp::MapShapesAndUniqueAncestors(all, TopAbs_VERTEX, TopAbs_EDGE, ends);
  const auto straightOn = [&](const TopTools_ListOfShape& edges) {
    if (edges.Size() != 2) {
      return false;
    }
    const BRepAdaptor_Curve one(TopoDS::Edge(edges.First()));
    const BRepAdaptor_Curve other(TopoDS::Edge(edges.Last()));
    return one.GetType() == GeomAbs_Line && other.GetType() == GeomAbs_Line &&
           one.Line().Direction().IsParallel(other.Line().Direction(), parallel);
  };
  ShapeUpgrade_UnifySameDomain unifier(all, true, false, false);
  unifier.SetAngularTolerance(parallel);
  bool any = false;
  for (int k = 1; k <= ends.Extent(); ++k) {
    if (straightOn(ends(k))) {
      any = true;
    } else {
      unifier.KeepShape(ends.FindKey(k));
    }
  }
  if (!any) {
    return section;
  }
  unifier.Build();
  Section joined;
  joined.faceEntity = section.faceEntity;
  for (TopExp_Explorer face(unifier.Shape(), TopAbs_FACE); face.More(); face.Next()) {
    joined.faces.push_back(TopoDS::Face(face.Current()));
  }
  std::vector<TopoDS_Vertex> middles;
  for (const SectionEdge& edge : section.edges) {
    const BRepAdaptor_Curve curve(edge.edge);
    middles.push_back(BRepBuilderAPI_MakeVertex(curve.Value((curve.FirstParameter() + curve.LastParameter()) / 2.0)).Vertex());
  }
  TopTools_IndexedMapOfShape edges;
  TopExp::MapShapes(unifier.Shape(), TopAbs_EDGE, edges);
  for (int id = 1; id <= edges.Extent(); ++id) {
    const SectionEdge* lowest = nullptr;
    for (std::size_t k = 0; k < section.edges.size(); ++k) {
      BRepExtrema_DistShapeShape distance(middles[k], edges(id));
      if (distance.IsDone() && distance.Value() < samePoint && (lowest == nullptr || section.edges[k].entity < lowest->entity)) {
        lowest = &section.edges[k];
      }
    }
    if (lowest != nullptr) {
      joined.edges.push_back({TopoDS::Edge(edges(id)), lowest->entity, lowest->label});
    }
  }
  return joined;
}

// Names the faces of a sweep: each side after the curve it is swept from, each
// cap after its limit. A section of several separate faces has as many caps at
// each limit, told apart by the loop that bounds each. The caps of the loop of
// the lowest curve keep the plain name, so that a loop drawn later does not
// rename the caps that were there before it.
template <typename Sweep>
void nameSweep(Sweep& maker, const Section& section, const std::string& tag, const char* first, const char* last,
               FaceNaming& naming) {
  // A curve cut into several edges gives several faces: they are bound
  // together, so that they are told apart like the pieces of one face.
  std::map<std::string, std::vector<TopoDS_Shape>> byLabel;
  for (const SectionEdge& edge : section.edges) {
    for (const TopoDS_Shape& face : facesOf(maker.Generated(edge.edge))) {
      byLabel[edge.label].push_back(face);
    }
  }
  const std::string side = tag + "side:";
  for (const auto& [label, faces] : byLabel) {
    naming.bind(faces, side + label);
  }
  if (first == nullptr) {
    return;
  }
  const std::string firstCap = tag + first;
  const std::string lastCap = tag + last;
  const std::uint32_t lowest =
      section.faceEntity.empty() ? 0 : *std::min_element(section.faceEntity.begin(), section.faceEntity.end());
  std::map<std::string, std::array<std::vector<TopoDS_Shape>, 2>> caps;
  for (std::size_t k = 0; k < section.faces.size(); ++k) {
    const std::string loop = section.faceEntity[k] != lowest ? ":loop:" + std::to_string(section.faceEntity[k]) : "";
    caps[loop][0].push_back(maker.FirstShape(section.faces[k]));
    caps[loop][1].push_back(maker.LastShape(section.faces[k]));
  }
  for (const auto& [loop, ends] : caps) {
    naming.bind(ends[0], firstCap + loop);
    naming.bind(ends[1], lastCap + loop);
  }
}

TopoDS_Shape facesNamed(const TopoDS_Shape& shape, const std::vector<std::string>& names, const std::string& name) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(shape, TopAbs_FACE, faces);
  std::vector<TopoDS_Shape> found;
  for (int id = 1; id <= faces.Extent(); ++id) {
    const std::string& candidate = names[static_cast<std::size_t>(id) - 1];
    if (candidate == name || candidate.starts_with(name + ":") || candidate.starts_with(name + ";")) {
      found.push_back(faces(id));
    }
  }
  if (found.empty()) {
    throw std::logic_error("the tool has no face named " + name);
  }
  BRep_Builder builder;
  TopoDS_Compound compound;
  builder.MakeCompound(compound);
  for (const TopoDS_Shape& face : found) {
    builder.Add(compound, face);
  }
  return compound;
}

// Of the pieces a tool was cut into, those at the least distance from its
// anchor, which must be nil unless `nearest` allows the pieces to lie away.
std::vector<TopoDS_Shape> lumpsAtAnchor(const TopoDS_Shape& cut, const TopoDS_Shape& anchor, bool nearest) {
  const auto solids = solidsOf(cut);
  std::vector<double> distances;
  double least = std::numeric_limits<double>::max();
  for (const TopoDS_Shape& solid : solids) {
    BRepExtrema_DistShapeShape distance(solid, anchor);
    distances.push_back(distance.IsDone() ? distance.Value() : std::numeric_limits<double>::max());
    least = std::min(least, distances.back());
  }
  std::vector<TopoDS_Shape> kept;
  for (std::size_t k = 0; k < solids.size(); ++k) {
    if (distances[k] <= (nearest ? least : 0.0) + samePoint) {
      kept.push_back(solids[k]);
    }
  }
  return kept;
}

// Open CASCADE does not always say which edge a face of revolution was turned
// from. Such a face is recognised by geometry: turned back into the half-plane
// of the outline, its boundary lies on the ends of the edge that generated it,
// and a point of its inside on that edge.
void bindTurnedFaces(const TopoDS_Shape& result, const gp_Pnt& on, const gp_Vec& about, const gp_Vec& radial,
                     const std::vector<std::pair<TopoDS_Edge, std::string>>& outline, FaceNaming& naming) {
  const auto turnedBack = [&](const gp_Pnt& point) {
    const gp_Vec from(on, point);
    const double along = from.Dot(about);
    return BRepBuilderAPI_MakeVertex(on.Translated(about * along + radial * (from - about * along).Magnitude())).Vertex();
  };
  const auto away = [](const TopoDS_Vertex& probe, const TopoDS_Edge& edge) {
    BRepExtrema_DistShapeShape distance(probe, edge);
    return distance.IsDone() ? distance.Value() : std::numeric_limits<double>::max();
  };
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(result, TopAbs_FACE, faces);
  for (int id = 1; id <= faces.Extent(); ++id) {
    if (naming.names.IsBound(faces(id))) {
      continue;
    }
    const TopoDS_Face face = TopoDS::Face(faces(id));
    std::vector<TopoDS_Vertex> boundary;
    for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
      if (BRep_Tool::Degenerated(TopoDS::Edge(edge.Current()))) {
        continue;
      }
      const BRepAdaptor_Curve curve(TopoDS::Edge(edge.Current()));
      boundary.push_back(turnedBack(curve.Value((curve.FirstParameter() + curve.LastParameter()) / 2.0)));
    }
    double uLow = 0.0;
    double uHigh = 0.0;
    double vLow = 0.0;
    double vHigh = 0.0;
    BRepTools::UVBounds(face, uLow, uHigh, vLow, vHigh);
    const TopoDS_Vertex middle = turnedBack(BRepAdaptor_Surface(face).Value((uLow + uHigh) / 2.0, (vLow + vHigh) / 2.0));
    double least = std::numeric_limits<double>::max();
    const std::string* name = nullptr;
    for (const auto& [edge, label] : outline) {
      const bool bounds = std::all_of(boundary.begin(), boundary.end(),
                                      [&](const TopoDS_Vertex& probe) { return away(probe, edge) < 1e-6; });
      const double off = bounds ? away(middle, edge) : std::numeric_limits<double>::max();
      if (off < least) {
        least = off;
        name = &label;
      }
    }
    if (name != nullptr) {
      naming.bind({face}, *name);
    }
  }
}

}  // namespace

std::vector<RegionInfo> profileRegions(const Profile& profile) {
  return guarded("regions", [&] {
    const timing::Stage regioning("regions");
    const Planar planar(profile.frame, toPnt(profile.frame.origin));
    const Curves curves = makeCurves(profile, planar);
    EntityByEdge entityOf;
    std::vector<RegionInfo> regions;
    std::optional<timing::Stage> splitting(std::in_place, "regions.cells");
    const std::vector<Cell> cells = cellsOf(curves, planar, entityOf);
    splitting.reset();
    for (const Cell& cell : cells) {
      RegionInfo info;
      info.curves.assign(cell.curves.begin(), cell.curves.end());
      info.point = planar.drop(pointInside(cell.face, planar));
      GProp_GProps props;
      BRepGProp::SurfaceProperties(cell.face, props);
      info.area = props.Mass();
      std::set<std::uint32_t> outer;
      for (TopExp_Explorer edge(BRepTools::OuterWire(cell.face), TopAbs_EDGE); edge.More(); edge.Next()) {
        if (entityOf.IsBound(edge.Current())) {
          outer.insert(entityOf.Find(edge.Current()));
        }
      }
      info.outer.assign(outer.begin(), outer.end());
      regions.push_back(std::move(info));
    }
    std::sort(regions.begin(), regions.end(),
              [](const RegionInfo& a, const RegionInfo& b) { return std::pair(a.curves, a.point) < std::pair(b.curves, b.point); });
    return regions;
  });
}

Solid Solid::extrude(const Profile& profile, double start, double end, std::uint32_t featureTag) {
  return extrude(profile, start, end, "extrude:" + std::to_string(featureTag), profile.frame.normal);
}

Solid Solid::extrude(const Profile& profile, double start, double end, const std::string& prefix,
                     const std::array<double, 3>& direction, double draftAngle) {
  if (!(std::abs(end - start) > 1e-9)) {
    throw std::invalid_argument("the extrusion has no height");
  }
  if (!(std::abs(draftAngle) < 89.0)) {
    throw std::invalid_argument("a draft angle lies strictly between -89 and 89 degrees");
  }
  return guarded("extrude", [&] {
    const gp_Vec normal = toVec(profile.frame.normal);
    gp_Vec along = toVec(direction);
    if (along.Magnitude() < 1e-12) {
      throw std::invalid_argument("the extrusion has no direction");
    }
    along.Normalize();
    const double leaving = along.Dot(normal);
    if (std::abs(leaving) < 1e-6) {
      throw std::invalid_argument("the direction of the extrusion lies in the plane of its section");
    }
    // A section swept against its normal comes out inside out: the sweep
    // always leaves it on the side of its normal, from whichever limit that takes.
    const double low = std::min(start, end);
    const double high = std::max(start, end);
    const double base = leaving > 0.0 ? low : high;
    const gp_Vec sweep = along * ((leaving > 0.0 ? 1.0 : -1.0) * (high - low));
    const Planar planar(profile.frame, toPnt(profile.frame.origin).Translated(along * base));
    std::optional<timing::Stage> sectioning(std::in_place, "extrude.section");
    const Section section = buildSection(profile, planar);
    sectioning.reset();

    std::optional<timing::Stage> prism(std::in_place, "extrude.prism");
    BRepPrimAPI_MakePrism maker(section.compound(false), sweep);
    maker.Build();
    if (!maker.IsDone()) {
      throw std::runtime_error("the extrusion could not be built");
    }
    Combined built{maker.Shape(), {}};
    prism.reset();
    std::optional<timing::Stage> checking(std::in_place, "extrude.check");
    if (!BRepCheck_Analyzer(built.shape).IsValid()) {
      throw std::runtime_error("the extrusion produced an invalid solid; check that the profile does not cross itself");
    }
    checking.reset();
    const timing::Stage nameStage("extrude.naming");
    const std::string tag = prefix + ":";
    FaceNaming naming;
    const bool firstIsStart = std::abs(base - start) < std::abs(base - end);
    nameSweep(maker, section, tag, firstIsStart ? "start" : "end", firstIsStart ? "end" : "start", naming);
    built.names = naming.inOrder(built.shape, tag);

    if (std::abs(draftAngle) > 1e-9) {
      std::vector<TopoDS_Shape> sides;
      for (const SectionEdge& edge : section.edges) {
        for (const TopoDS_Shape& face : facesOf(maker.Generated(edge.edge))) {
          sides.push_back(face);
        }
      }
      const gp_Pnt atStart = toPnt(profile.frame.origin).Translated(along * start);
      built = draftedFaces(built, sides, gp_Dir(along * (end > start ? 1.0 : -1.0)), draftAngle,
                           gp_Pln(atStart, gp_Dir(normal)));
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = std::move(built.shape);
    impl->faceNames = std::move(built.names);
    return Solid(std::move(impl));
  });
}

namespace {

// The curves of a profile as wires, each one chain, open or closed: what a
// sheet is swept from. The edges are recorded for the naming of the sweep.
std::vector<TopoDS_Shape> chainsOf(Curves& curves, Section& section) {
  auto& nodes = curves.nodes;
  auto& pieces = curves.pieces;
  for (const Node& node : nodes) {
    if (node.edges.size() > 2) {
      throw std::invalid_argument("the section branches at (" + std::to_string(node.at[0]) + ", " + std::to_string(node.at[1]) +
                                  "): a sheet is swept from chains of curves");
    }
  }
  const auto atEnd = [&](const Piece& piece) {
    return !piece.closed && (nodes[piece.from].edges.size() == 1 || nodes[piece.to].edges.size() == 1);
  };
  std::vector<TopoDS_Shape> wires;
  // Open chains are walked from one of their ends, then what is left is loops.
  for (const bool open : {true, false}) {
    for (std::size_t first = 0; first < pieces.size(); ++first) {
      if (pieces[first].used || (open && !atEnd(pieces[first]))) {
        continue;
      }
      BRepBuilderAPI_MakeWire wire;
      std::size_t current = first;
      std::size_t node = !pieces[first].closed && nodes[pieces[first].to].edges.size() == 1 ? pieces[first].from : pieces[first].to;
      while (!pieces[current].used) {
        pieces[current].used = true;
        wire.Add(pieces[current].edge);
        if (pieces[current].closed) {
          break;
        }
        const auto& around = nodes[node].edges;
        if (around.size() < 2) {
          break;
        }
        current = around[0] == current ? around[1] : around[0];
        node = pieces[current].from == node ? pieces[current].to : pieces[current].from;
      }
      if (!wire.IsDone()) {
        throw std::runtime_error("a chain of the section could not be assembled");
      }
      wires.push_back(wire.Wire());
    }
  }
  for (const Piece& piece : pieces) {
    section.edges.push_back({piece.edge, piece.entity, piece.label.empty() ? std::to_string(piece.entity) : piece.label});
  }
  return wires;
}

void refuseRegions(const Profile& profile) {
  if (!profile.regions.empty() || profile.offset.kind != ProfileOffset::Kind::None) {
    throw std::invalid_argument("a sheet is swept from the curves of the section as they are: without regions and without an offset");
  }
}

}  // namespace

ProfileChains profileChains(const Profile& profile) {
  return guarded("profile", [&] {
    const Planar planar(profile.frame, toPnt(profile.frame.origin));
    Curves curves = makeCurves(profile, planar);
    ProfileChains chains;
    if (std::any_of(curves.nodes.begin(), curves.nodes.end(), [](const Node& node) { return node.edges.size() > 2; })) {
      return chains;
    }
    Section section;
    for (const TopoDS_Shape& wire : chainsOf(curves, section)) {
      TopoDS_Vertex first;
      TopoDS_Vertex last;
      TopExp::Vertices(TopoDS::Wire(wire), first, last);
      if (first.IsSame(last)) {
        ++chains.closed;
      } else {
        ++chains.open;
        chains.openEnds.push_back({planar.drop(BRep_Tool::Pnt(first)), planar.drop(BRep_Tool::Pnt(last))});
      }
    }
    return chains;
  });
}

namespace {

// Swept along its own plane, a section gives a face only where it crosses the
// direction: where a curve runs along it, inside an edge, the face has no width, and where it
// turns back the face lies on itself. Each chain must cross the direction the
// same way round all along; separate chains that overlap are not caught.
void refuseFold(const std::vector<TopoDS_Shape>& wires, const gp_Vec& along, const gp_Vec& normal) {
  constexpr int samples = 16;
  for (const TopoDS_Shape& wire : wires) {
    int sense = 0;
    for (BRepTools_WireExplorer edges(TopoDS::Wire(wire)); edges.More(); edges.Next()) {
      const BRepAdaptor_Curve curve(edges.Current());
      const bool reversed = edges.Current().Orientation() == TopAbs_REVERSED;
      for (int i = 0; i <= samples; ++i) {
        const double at = curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * i / samples;
        gp_Pnt point;
        gp_Vec tangent;
        curve.D1(at, point, tangent);
        if (tangent.Magnitude() < 1e-12) {
          continue;
        }
        tangent.Normalize();
        const double crossing = (reversed ? -tangent : tangent).Crossed(along).Dot(normal);
        if (std::abs(crossing) < 1e-6) {
          // Tangent to the direction at an end only, as a quarter arc is: the face still has width.
          if (i == 0 || i == samples) {
            continue;
          }
          throw std::invalid_argument("the direction of the extrusion is parallel to a curve of its section: it would sweep no face there");
        }
        const int here = crossing > 0.0 ? 1 : -1;
        if (sense != 0 && here != sense) {
          throw std::invalid_argument(
              "the section turns back across the direction of the extrusion, which lies in its plane: the face would lie on itself");
        }
        sense = here;
      }
    }
  }
}

}  // namespace

Solid Solid::extrudeSheet(const Profile& profile, double start, double end, const std::string& prefix,
                          const std::array<double, 3>& direction) {
  if (!(std::abs(end - start) > 1e-9)) {
    throw std::invalid_argument("the extrusion has no height");
  }
  refuseRegions(profile);
  return guarded("extrude", [&] {
    gp_Vec along = toVec(direction);
    if (along.Magnitude() < 1e-12) {
      throw std::invalid_argument("the extrusion has no direction");
    }
    along.Normalize();
    const Planar planar(profile.frame, toPnt(profile.frame.origin).Translated(along * std::min(start, end)));
    Curves curves = makeCurves(profile, planar);
    Section section;
    const auto wires = chainsOf(curves, section);
    if (std::abs(along.Dot(toVec(profile.frame.normal))) < 1e-6) {
      refuseFold(wires, along, toVec(profile.frame.normal));
    }
    BRepPrimAPI_MakePrism maker(compoundOf(wires), along * std::abs(end - start));
    maker.Build();
    if (!maker.IsDone()) {
      throw std::runtime_error("the extrusion could not be built");
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = maker.Shape();
    if (!BRepCheck_Analyzer(impl->shape).IsValid()) {
      throw std::runtime_error("the extrusion produced an invalid sheet; check that the section does not cross itself");
    }
    const std::string tag = prefix + ":";
    FaceNaming naming;
    nameSweep(maker, section, tag, nullptr, nullptr, naming);
    impl->faceNames = naming.inOrder(impl->shape, tag);
    return Solid(std::move(impl));
  });
}

Solid Solid::revolveSheet(const Profile& profile, const Axis& axis, double start, double end, const std::string& prefix) {
  const double turned = end - start;
  if (!(turned > 1e-9) || turned > 360.0 + 1e-9) {
    throw std::invalid_argument("the end angle of a revolution must be greater than its start angle, by 360 degrees at most");
  }
  refuseRegions(profile);
  return guarded("revolve", [&] {
    const Planar planar(profile.frame, toPnt(profile.frame.origin));
    Curves curves = makeCurves(profile, planar);
    Section section;
    const auto wires = chainsOf(curves, section);
    gp_Vec about = toVec(axis.direction);
    if (about.Magnitude() < 1e-12) {
      throw std::invalid_argument("the axis of the revolution has no direction");
    }
    about.Normalize();
    const gp_Pnt on = toPnt(axis.point);
    const gp_Ax1 line(on, gp_Dir(about));
    double least = 0.0;
    double most = 0.0;
    for (const SectionEdge& edge : section.edges) {
      const BRepAdaptor_Curve curve(edge.edge);
      for (int k = 0; k <= 8; ++k) {
        const gp_Pnt point = curve.Value(curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * k / 8.0);
        const double leaving = about.Crossed(gp_Vec(on, point)).Dot(gp_Vec(planar.normal));
        least = std::min(least, leaving);
        most = std::max(most, leaving);
      }
    }
    if (least < -1e-7 && most > 1e-7) {
      throw std::invalid_argument("the section crosses the axis of the revolution: it must lie on one side of it");
    }
    if (most - least < 1e-9) {
      throw std::invalid_argument("the axis of the revolution is perpendicular to the plane of the section: nothing would be swept");
    }
    const bool full = turned > 360.0 - 1e-9;
    std::optional<BRepPrimAPI_MakeRevol> revolution;
    if (full) {
      revolution.emplace(compoundOf(wires), line);
    } else {
      revolution.emplace(compoundOf(wires), line, turned * std::numbers::pi / 180.0);
    }
    BRepPrimAPI_MakeRevol& maker = *revolution;
    maker.Build();
    if (!maker.IsDone()) {
      throw std::runtime_error("the revolution could not be built");
    }
    Combined built{maker.Shape(), {}};
    if (!BRepCheck_Analyzer(built.shape).IsValid()) {
      throw std::runtime_error("the revolution produced an invalid sheet; check that the section does not cross itself or the axis");
    }
    const std::string tag = prefix + ":";
    FaceNaming naming;
    nameSweep(maker, section, tag, nullptr, nullptr, naming);
    if (std::abs(about.Dot(gp_Vec(planar.normal))) < 1e-9 && std::abs(gp_Vec(planar.origin, on).Dot(gp_Vec(planar.normal))) < 1e-7) {
      std::vector<std::pair<TopoDS_Edge, std::string>> outline;
      outline.reserve(section.edges.size());
      for (const SectionEdge& edge : section.edges) {
        outline.emplace_back(edge.edge, tag + "side:" + edge.label);
      }
      const gp_Vec radial = most > 1e-7 ? gp_Vec(planar.normal).Crossed(about) : about.Crossed(gp_Vec(planar.normal));
      bindTurnedFaces(built.shape, on, about, radial, outline, naming);
    }
    built.names = naming.inOrder(built.shape, tag);
    if (std::abs(start) > 1e-12) {
      gp_Trsf turn;
      turn.SetRotation(line, start * std::numbers::pi / 180.0);
      BRepBuilderAPI_Transform mover(built.shape, turn, true);
      built = carried(mover, built.shape, built.names, "");
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = std::move(built.shape);
    impl->faceNames = std::move(built.names);
    return Solid(std::move(impl));
  });
}

Solid Solid::boundedPlane(const Profile& profile, const std::string& prefix) {
  return guarded("boundedPlane", [&] {
    const Planar planar(profile.frame, toPnt(profile.frame.origin));
    const Section section = buildSection(profile, planar);
    const std::uint32_t lowest =
        section.faceEntity.empty() ? 0 : *std::min_element(section.faceEntity.begin(), section.faceEntity.end());
    BRep_Builder builder;
    std::vector<TopoDS_Shape> shells;
    FaceNaming naming;
    std::map<std::string, std::vector<TopoDS_Shape>> named;
    for (std::size_t k = 0; k < section.faces.size(); ++k) {
      TopoDS_Shell shell;
      builder.MakeShell(shell);
      builder.Add(shell, section.faces[k]);
      shells.push_back(shell);
      named[prefix + ":face" + (section.faceEntity[k] != lowest ? ":loop:" + std::to_string(section.faceEntity[k]) : "")].push_back(section.faces[k]);
    }
    for (const auto& [name, faces] : named) {
      naming.bind(faces, name);
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = compoundOf(shells);
    if (!BRepCheck_Analyzer(impl->shape).IsValid()) {
      throw std::runtime_error("the bounded plane is invalid; check that its boundary does not cross itself");
    }
    impl->faceNames = naming.inOrder(impl->shape, prefix + ":");
    return Solid(std::move(impl));
  });
}

Solid Solid::revolve(const Profile& profile, const Axis& axis, double start, double end, const std::string& prefix) {
  const double turned = end - start;
  if (!(turned > 1e-9) || turned > 360.0 + 1e-9) {
    throw std::invalid_argument("the end angle of a revolution must be greater than its start angle, by 360 degrees at most");
  }
  return guarded("revolve", [&] {
    const Planar planar(profile.frame, toPnt(profile.frame.origin));
    const bool full = turned > 360.0 - 1e-9;
    const Section drawn = buildSection(profile, planar);
    const Section section = full ? joinedLines(drawn) : drawn;
    gp_Vec about = toVec(axis.direction);
    if (about.Magnitude() < 1e-12) {
      throw std::invalid_argument("the axis of the revolution has no direction");
    }
    about.Normalize();
    const gp_Pnt on = toPnt(axis.point);
    const gp_Ax1 line(on, gp_Dir(about));

    // Where a point of the section goes as it starts to turn, measured along
    // the normal of the section: its sign says on which side of the axis the
    // point is. A section with points on both sides would sweep through itself.
    double least = 0.0;
    double most = 0.0;
    for (const SectionEdge& edge : section.edges) {
      const BRepAdaptor_Curve curve(edge.edge);
      for (int k = 0; k <= 8; ++k) {
        const gp_Pnt point = curve.Value(curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * k / 8.0);
        const double leaving = about.Crossed(gp_Vec(on, point)).Dot(gp_Vec(planar.normal));
        least = std::min(least, leaving);
        most = std::max(most, leaving);
      }
    }
    if (least < -1e-7 && most > 1e-7) {
      throw std::invalid_argument("the section crosses the axis of the revolution: it must lie on one side of it");
    }
    if (most - least < 1e-9) {
      throw std::invalid_argument("the axis of the revolution is perpendicular to the plane of the section: nothing would be swept");
    }

    const TopoDS_Compound swept = section.compound(most <= 1e-7);
    std::optional<BRepPrimAPI_MakeRevol> revolution;
    if (full) {
      revolution.emplace(swept, line);
    } else {
      revolution.emplace(swept, line, turned * std::numbers::pi / 180.0);
    }
    BRepPrimAPI_MakeRevol& maker = *revolution;
    maker.Build();
    if (!maker.IsDone()) {
      throw std::runtime_error("the revolution could not be built");
    }
    Combined built{maker.Shape(), {}};
    if (!BRepCheck_Analyzer(built.shape).IsValid() || !(volumeOf(built.shape) > 0.0)) {
      throw std::runtime_error("the revolution produced an invalid solid; check that the section does not cross itself or the axis");
    }
    const std::string tag = prefix + ":";
    FaceNaming naming;
    nameSweep(maker, section, tag, full ? nullptr : "start", "end", naming);
    if (std::abs(about.Dot(gp_Vec(planar.normal))) < 1e-9 && std::abs(gp_Vec(planar.origin, on).Dot(gp_Vec(planar.normal))) < 1e-7) {
      std::vector<std::pair<TopoDS_Edge, std::string>> outline;
      outline.reserve(section.edges.size());
      const std::string side = tag + "side:";
      for (const SectionEdge& edge : section.edges) {
        outline.emplace_back(edge.edge, side + edge.label);
      }
      const gp_Vec radial = most > 1e-7 ? gp_Vec(planar.normal).Crossed(about) : about.Crossed(gp_Vec(planar.normal));
      bindTurnedFaces(built.shape, on, about, radial, outline, naming);
    }
    built.names = naming.inOrder(built.shape, tag);

    if (std::abs(start) > 1e-12) {
      gp_Trsf turn;
      turn.SetRotation(line, start * std::numbers::pi / 180.0);
      BRepBuilderAPI_Transform mover(built.shape, turn, true);
      built = carried(mover, built.shape, built.names, "");
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = std::move(built.shape);
    impl->faceNames = std::move(built.names);
    return Solid(std::move(impl));
  });
}

Solid Solid::revolvedOutline(const Axis& axis, std::span<const OutlinePoint> outline, const std::string& namePrefix) {
  if (outline.size() < 3 || outline.front().radius > 1e-9 || outline.back().radius > 1e-9) {
    throw std::invalid_argument("the outline of a tool of revolution starts and ends on its axis");
  }
  return guarded("revolvedOutline", [&] {
    const gp_Vec about = toVec(axis.direction).Normalized();
    const gp_Vec across = toVec(planeFrame(axis.point, axis.direction).x);
    const gp_Pnt on = toPnt(axis.point);
    std::vector<gp_Pnt> points;
    std::vector<std::string> roles;
    for (const OutlinePoint& point : outline) {
      if (point.radius < -1e-9) {
        throw std::invalid_argument("the outline of a tool of revolution crosses its axis");
      }
      const gp_Pnt at = on.Translated(across * point.radius + about * point.along);
      if (!points.empty() && points.back().Distance(at) < samePoint) {
        roles.back() = point.role;
        continue;
      }
      points.push_back(at);
      roles.push_back(point.role);
    }
    if (points.size() < 3) {
      throw std::invalid_argument("the tool has no volume");
    }
    std::vector<TopoDS_Vertex> vertices;
    vertices.reserve(points.size());
    for (const gp_Pnt& point : points) {
      vertices.push_back(BRepBuilderAPI_MakeVertex(point).Vertex());
    }
    BRepBuilderAPI_MakeWire wire;
    std::vector<TopoDS_Edge> edges;
    for (std::size_t k = 0; k < points.size(); ++k) {
      edges.push_back(BRepBuilderAPI_MakeEdge(vertices[k], vertices[(k + 1) % points.size()]).Edge());
      wire.Add(edges.back());
    }
    if (!wire.IsDone()) {
      throw std::runtime_error("the outline of the tool could not be assembled");
    }
    const TopoDS_Face face = BRepBuilderAPI_MakeFace(wire.Wire(), true).Face();
    const gp_Ax1 line(on, gp_Dir(about));
    auto impl = std::make_unique<Impl>();
    FaceNaming naming;
    for (const bool reversed : {false, true}) {
      BRepPrimAPI_MakeRevol maker(reversed ? face.Reversed() : TopoDS_Shape(face), line);
      maker.Build();
      if (!maker.IsDone()) {
        throw std::runtime_error("the tool could not be built");
      }
      if (!reversed && volumeOf(maker.Shape()) < 0.0) {
        continue;
      }
      impl->shape = maker.Shape();
      std::vector<std::pair<TopoDS_Edge, std::string>> named;
      for (std::size_t k = 0; k + 1 < edges.size(); ++k) {
        naming.bind(facesOf(maker.Generated(edges[k])), namePrefix + ":" + roles[k]);
        named.emplace_back(edges[k], namePrefix + ":" + roles[k]);
      }
      bindTurnedFaces(impl->shape, on, about, across, named, naming);
      break;
    }
    if (!BRepCheck_Analyzer(impl->shape).IsValid() || !(volumeOf(impl->shape) > 0.0)) {
      throw std::runtime_error("the dimensions given do not make a valid tool");
    }
    impl->faceNames = naming.inOrder(impl->shape, namePrefix + ":");
    return Solid(std::move(impl));
  });
}

Solid Solid::sweep(const Profile& profile, const Curve& guide, const std::string& prefix) {
  return guarded("sweep", [&] {
    const Curve::Impl& path = guide.impl();
    const auto found = chainOf(path);
    if (!found) {
      throw std::invalid_argument("the guide must be one chain of curves: this one branches or is in several pieces");
    }
    const Planar planar(profile.frame, toPnt(profile.frame.origin));
    const Section section = buildSection(profile, planar);
    const auto alongPlane = [&](const Chain& travel) {
      const BRepAdaptor_Curve first(path.edges[travel.order[0]]);
      gp_Pnt start;
      gp_Vec leaving;
      first.D1(travel.reversed[0] ? first.LastParameter() : first.FirstParameter(), start, leaving);
      return leaving.Magnitude() < 1e-12 || std::abs(leaving.Normalized().Dot(gp_Vec(planar.normal))) < 1e-6;
    };
    // An open guide that leaves its start along the section plane is read from its other free end.
    Chain travel = *found;
    if (alongPlane(travel)) {
      if (!travel.closed) {
        std::reverse(travel.order.begin(), travel.order.end());
        std::reverse(travel.reversed.begin(), travel.reversed.end());
        travel.reversed.flip();
      }
      if (travel.closed || alongPlane(travel)) {
        throw std::invalid_argument("the guide leaves its start in the plane of the section: nothing would be swept");
      }
    }
    const Chain* const chain = &travel;
    const TopoDS_Wire spine = wireOf(path, travel);
    const std::string tag = prefix + ":";
    FaceNaming naming;
    Combined built;
    const auto sideName = [&](const SectionEdge& edge, std::size_t along) {
      return tag + "side:" + edge.label + ":along:" + path.edgeNames[chain->order[along]];
    };
    std::vector<TopoDS_Shape> starts;
    std::vector<TopoDS_Shape> ends;
    const auto capsOf = [](const TopoDS_Shape& shape, std::vector<TopoDS_Shape>& caps) {
      for (TopExp_Explorer face(shape, TopAbs_FACE); face.More(); face.Next()) {
        caps.push_back(face.Current());
      }
    };
    const bool tangent = smooth(path, *chain);
    // The pipe of the library faults where its sweep fails, which it does not check: only a closed guide
    // without corners is still swept by it.
    if (tangent && chain->closed) {
      BRepOffsetAPI_MakePipe maker(spine, section.compound(false));
      maker.Build();
      if (!maker.IsDone()) {
        throw std::runtime_error("the sweep could not be built");
      }
      built.shape = maker.Shape();
      for (const SectionEdge& edge : section.edges) {
        for (std::size_t k = 0; k < chain->order.size(); ++k) {
          const TopoDS_Shape face = maker.Generated(path.edges[chain->order[k]], edge.edge);
          if (!face.IsNull() && face.ShapeType() == TopAbs_FACE) {
            naming.bind({face}, sideName(edge, k));
          }
        }
      }
    } else {
      // Each loop is swept on its own, mitred at the corners of the guide; the holes of a face are cut
      // out of the sweep of its outer loop, which only a guide without corners allows.
      struct Swept {
        TopoDS_Shape solid;
        std::vector<std::pair<std::vector<TopoDS_Shape>, std::string>> sides;
        std::vector<TopoDS_Shape> starts;
        std::vector<TopoDS_Shape> ends;
      };
      const auto sweepLoop = [&](const TopoDS_Wire& loop) {
        for (const bool discrete : {false, true}) {
          BRepOffsetAPI_MakePipeShell maker(spine);
          if (!tangent) {
            maker.SetTransitionMode(BRepBuilderAPI_RightCorner);
          } else if (discrete) {
            maker.SetDiscreteMode();
          }
          maker.Add(loop, false, false);
          // The corrected Frenet frame fails on a guide that turns back on itself through a cubic between two
          // opposite lines; the discrete frame, which also keeps the section from twisting, does not.
          bool ok = false;
          try {
            maker.Build();
            ok = maker.IsDone() && maker.MakeSolid();
          } catch (const Standard_Failure&) {
            if (!tangent || discrete) {
              throw;
            }
          }
          if (!ok) {
            if (tangent && !discrete) {
              continue;
            }
            throw std::runtime_error(tangent ? "the sweep could not be built" : "the sweep could not be built along the corners of the guide");
          }
          Swept swept{maker.Shape(), {}, {}, {}};
          for (const SectionEdge& edge : section.edges) {
            const TopTools_ListOfShape fromEdge = maker.Generated(edge.edge);
            for (std::size_t k = 0; k < chain->order.size(); ++k) {
              std::vector<TopoDS_Shape> both;
              for (const TopoDS_Shape& made : maker.Generated(path.edges[chain->order[k]])) {
                const bool shared = std::any_of(fromEdge.begin(), fromEdge.end(), [&](const TopoDS_Shape& other) { return other.IsSame(made); });
                if (shared && made.ShapeType() == TopAbs_FACE) {
                  both.push_back(made);
                }
              }
              if (!both.empty()) {
                swept.sides.emplace_back(std::move(both), sideName(edge, k));
              }
            }
          }
          if (!chain->closed) {
            capsOf(maker.FirstShape(), swept.starts);
            capsOf(maker.LastShape(), swept.ends);
          }
          return swept;
        }
        throw std::runtime_error("the sweep could not be built");
      };
      std::vector<TopoDS_Shape> solids;
      for (const TopoDS_Face& face : section.faces) {
        const TopoDS_Wire outer = BRepTools::OuterWire(face);
        std::vector<TopoDS_Wire> holes;
        for (TopoDS_Iterator wire(face); wire.More(); wire.Next()) {
          if (wire.Value().ShapeType() == TopAbs_WIRE && !wire.Value().IsSame(outer)) {
            holes.push_back(TopoDS::Wire(wire.Value()));
          }
        }
        if (!holes.empty() && !tangent) {
          throw std::invalid_argument("a section with a hole can only be swept along a guide without corners");
        }
        Swept body = sweepLoop(outer);
        if (holes.empty()) {
          for (auto& [faces, name] : body.sides) {
            naming.bind(faces, name);
          }
          starts.insert(starts.end(), body.starts.begin(), body.starts.end());
          ends.insert(ends.end(), body.ends.begin(), body.ends.end());
          solids.push_back(body.solid);
          continue;
        }
        std::vector<Swept> bores;
        TopTools_ListOfShape arguments;
        TopTools_ListOfShape tools;
        arguments.Append(body.solid);
        for (const TopoDS_Wire& hole : holes) {
          bores.push_back(sweepLoop(hole));
          tools.Append(bores.back().solid);
        }
        BRepAlgoAPI_Cut cut;
        cut.SetArguments(arguments);
        cut.SetTools(tools);
        cut.Build();
        if (!cut.IsDone() || cut.Shape().IsNull() || solidsOf(cut.Shape()).empty()) {
          throw std::runtime_error("the sweep could not be hollowed");
        }
        const auto images = [&](const std::vector<TopoDS_Shape>& faces) {
          std::vector<TopoDS_Shape> kept;
          for (const TopoDS_Shape& face : faces) {
            if (cut.IsDeleted(face)) {
              continue;
            }
            const auto modified = facesOf(cut.Modified(face));
            if (modified.empty()) {
              kept.push_back(face);
            } else {
              kept.insert(kept.end(), modified.begin(), modified.end());
            }
          }
          return kept;
        };
        for (const auto& [faces, name] : body.sides) {
          naming.bind(images(faces), name);
        }
        // The caps of a bore lie in those of the outer sweep and leave no face; its side is the wall of the hole.
        for (const Swept& bore : bores) {
          for (const auto& [faces, name] : bore.sides) {
            naming.bind(images(faces), name);
          }
        }
        for (const TopoDS_Shape& face : images(body.starts)) {
          starts.push_back(face);
        }
        for (const TopoDS_Shape& face : images(body.ends)) {
          ends.push_back(face);
        }
        for (const auto& solid : solidsOf(cut.Shape())) {
          solids.push_back(solid);
        }
      }
      built.shape = compoundOf(solids);
    }
    naming.bind(starts, tag + "start");
    naming.bind(ends, tag + "end");
    if (volumeOf(built.shape) < 0.0) {
      built.shape.Reverse();
    }
    if (!BRepCheck_Analyzer(built.shape).IsValid() || !(volumeOf(built.shape) > 0.0) || solidCount(built.shape) < 1) {
      throw std::runtime_error("the sweep produced an invalid solid: the section may be too large for the bends of the guide, or not closed");
    }
    built.names = naming.inOrder(built.shape, tag);
    auto impl = std::make_unique<Impl>();
    impl->shape = std::move(built.shape);
    impl->faceNames = std::move(built.names);
    return Solid(std::move(impl));
  });
}

Solid Solid::tube(const Curve& path, double outerDiameter, double innerDiameter, const std::string& prefix) {
  if (!(outerDiameter > 1e-9)) {
    throw std::invalid_argument("the outer diameter of a tube must be strictly positive");
  }
  if (innerDiameter < 0.0 || !(innerDiameter < outerDiameter - 1e-9)) {
    throw std::invalid_argument("the inner diameter of a tube is null or positive, and smaller than its outer diameter");
  }
  return guarded("tube", [&] {
    const Curve::Impl& source = path.impl();
    const auto chain = chainOf(source);
    if (!chain) {
      throw std::invalid_argument("the path must be one chain of curves: this one branches or is in several pieces");
    }
    if (!smooth(source, *chain)) {
      throw std::invalid_argument("the path of a tube must be smooth: its curves must be tangent where they meet");
    }
    // A bar wider than a bend of its path is tight would pass through itself
    // there, which the library builds without complaint.
    for (const TopoDS_Edge& edge : source.edges) {
      const BRepAdaptor_Curve curve(edge);
      if (curve.GetType() == GeomAbs_Line) {
        continue;
      }
      for (int k = 0; k <= 64; ++k) {
        gp_Pnt point;
        gp_Vec velocity;
        gp_Vec bend;
        curve.D2(curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * k / 64.0, point, velocity, bend);
        const double speed = velocity.Magnitude();
        if (speed > 1e-12 && velocity.Crossed(bend).Magnitude() / (speed * speed * speed) * outerDiameter / 2.0 > 1.0 - 1e-9) {
          throw std::runtime_error("the tube folds over itself: its outer diameter is too large for the bends of its path");
        }
      }
    }
    const TopoDS_Wire spine = wireOf(source, *chain);
    const BRepAdaptor_Curve first(source.edges[chain->order[0]]);
    gp_Pnt start;
    gp_Vec leaving;
    first.D1(chain->reversed[0] ? first.LastParameter() : first.FirstParameter(), start, leaving);
    if (chain->reversed[0]) {
      leaving.Reverse();
    }
    const gp_Ax2 axes(start, gp_Dir(leaving));
    const char* folds = "the tube folds over itself: its outer diameter is too large for the bends of its path";
    const std::string tag = prefix + ":";
    // A round bar along the path, its side named after the edges of the path.
    const auto bar = [&](double diameter, const char* role, bool caps) {
      const TopoDS_Edge rim = BRepBuilderAPI_MakeEdge(gp_Circ(axes, diameter / 2.0)).Edge();
      const TopoDS_Face disc = BRepBuilderAPI_MakeFace(gp_Pln(gp_Ax3(axes)), BRepBuilderAPI_MakeWire(rim).Wire(), true).Face();
      BRepOffsetAPI_MakePipe maker(spine, disc);
      maker.Build();
      if (!maker.IsDone()) {
        throw std::runtime_error("the tube could not be built");
      }
      Combined made{maker.Shape(), {}};
      if (volumeOf(made.shape) < 0.0) {
        made.shape.Reverse();
      }
      if (!BRepCheck_Analyzer(made.shape).IsValid() || !(volumeOf(made.shape) > 0.0)) {
        throw std::runtime_error(folds);
      }
      FaceNaming naming;
      for (const std::size_t edge : chain->order) {
        naming.bind({maker.Generated(source.edges[edge], rim)}, tag + role + source.edgeNames[edge]);
      }
      if (caps) {
        naming.bind({maker.FirstShape()}, tag + "start");
        naming.bind({maker.LastShape()}, tag + "end");
      }
      made.names = naming.inOrder(made.shape, tag);
      return made;
    };
    // The bore is drilled out of the bar: a section with a hole swept in one
    // go along a closed path does not give a valid solid.
    Combined outer = bar(outerDiameter, "outer:", !chain->closed);
    auto impl = std::make_unique<Impl>();
    if (!(innerDiameter > 1e-9)) {
      impl->shape = std::move(outer.shape);
      impl->faceNames = std::move(outer.names);
      return Solid(std::move(impl));
    }
    const Combined inner = bar(innerDiameter, "inner:", !chain->closed);
    BRepAlgoAPI_Cut maker(outer.shape, inner.shape);
    maker.Build();
    if (!maker.IsDone() || maker.Shape().IsNull() || solidsOf(maker.Shape()).empty()) {
      throw std::runtime_error("the tube could not be hollowed");
    }
    impl->shape = maker.Shape();
    if (!BRepCheck_Analyzer(impl->shape).IsValid() || !(volumeOf(impl->shape) > 0.0)) {
      throw std::runtime_error("the tube could not be hollowed: the bore does not give a valid solid");
    }
    FaceNaming naming;
    inheritNames(maker, outer.shape, outer.names, naming);
    // The caps of the bore lie in those of the bar and leave no face; its side is the wall of the bore.
    TopTools_IndexedMapOfShape bore;
    TopExp::MapShapes(inner.shape, TopAbs_FACE, bore);
    for (int id = 1; id <= bore.Extent(); ++id) {
      const std::string& name = inner.names[static_cast<std::size_t>(id) - 1];
      if (maker.IsDeleted(bore(id)) || !name.starts_with(tag + "inner:")) {
        continue;
      }
      auto images = facesOf(maker.Modified(bore(id)));
      if (images.empty()) {
        images.push_back(bore(id));
      }
      naming.bind(images, name);
    }
    impl->faceNames = naming.inOrder(impl->shape, tag);
    return Solid(std::move(impl));
  });
}

Solid Solid::trimmedAtFace(const Solid& owner, std::uint32_t faceId, const std::string& anchorFace,
                           const std::string& capName) const {
  return trimmedAtFaces(owner, std::span(&faceId, 1), anchorFace, capName);
}

Solid Solid::trimmedAtFaces(const Solid& owner, std::span<const std::uint32_t> faceIds, const std::string& anchorFace,
                            const std::string& capName) const {
  const bool several = faceIds.size() > 1;
  return guarded("limit", [&] {
    const TopoDS_Shape anchor = facesNamed(impl_->shape, impl_->faceNames, anchorFace);
    TopTools_ListOfShape arguments;
    arguments.Append(impl_->shape);
    TopTools_ListOfShape tools;
    for (const std::uint32_t faceId : faceIds) {
      tools.Append(faceById(owner.impl_->shape, faceId));
    }
    BRepAlgoAPI_Splitter splitter;
    splitter.SetArguments(arguments);
    splitter.SetTools(tools);
    splitter.Build();
    if (!splitter.IsDone()) {
      throw std::runtime_error("the limit could not be applied");
    }
    const auto all = solidsOf(splitter.Shape());
    const auto kept = lumpsAtAnchor(splitter.Shape(), anchor, false);
    if (kept.empty() || kept.size() == all.size()) {
      throw std::runtime_error(several ? "the section does not meet the selected faces over its whole outline: together they must cross it"
                                       : "the section does not meet the selected face over its whole outline: it must land entirely on it");
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = compoundOf(kept);
    FaceNaming naming;
    inheritNames(splitter, impl_->shape, impl_->faceNames, naming);
    naming.keepOnly(impl->shape);
    bindRemaining(impl->shape, capName, naming);
    impl->faceNames = naming.inOrder(impl->shape, capName);
    if (!BRepCheck_Analyzer(impl->shape).IsValid()) {
      throw std::runtime_error(several ? "stopping at the selected faces produced an invalid solid" : "stopping at the selected face produced an invalid solid");
    }
    return Solid(std::move(impl));
  });
}

Solid Solid::trimmedAtPlane(const Frame& plane, const std::string& anchorFace, const std::string& capName) const {
  // The plane is given the extent of a face that the tool cannot reach the edge of.
  auto sheet = std::make_unique<Impl>();
  guarded("limit", [&] {
    Bnd_Box box;
    BRepBndLib::Add(impl_->shape, box);
    const gp_Pln surface = toPln(plane);
    const double reach = 2.0 * std::sqrt(box.SquareExtent()) + gp_Vec(toPnt(plane.origin), box.CornerMin()).Magnitude() + 1.0;
    sheet->shape = BRepBuilderAPI_MakeFace(surface, -reach, reach, -reach, reach).Face();
    sheet->faceNames = {"plane"};
  });
  const Solid owner(std::move(sheet));
  try {
    return trimmedAtFace(owner, 1, anchorFace, capName);
  } catch (const std::runtime_error&) {
    throw std::runtime_error("the section does not reach the selected plane");
  }
}

Solid Solid::stoppedAt(const Solid& obstacle, const std::string& anchorFace, const std::string& capName) const {
  return guarded("limit", [&] {
    const TopoDS_Shape anchor = facesNamed(impl_->shape, impl_->faceNames, anchorFace);
    BRepAlgoAPI_Cut maker(impl_->shape, obstacle.impl_->shape);
    maker.Build();
    if (!maker.IsDone()) {
      throw std::runtime_error("the limit could not be applied");
    }
    const auto kept = lumpsAtAnchor(maker.Shape(), anchor, false);
    if (kept.empty()) {
      throw std::runtime_error("the section starts inside the body: there is nothing to build before its next face");
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = compoundOf(kept);
    FaceNaming naming;
    inheritNames(maker, impl_->shape, impl_->faceNames, naming);
    naming.keepOnly(impl->shape);
    bindRemaining(impl->shape, capName, naming);
    impl->faceNames = naming.inOrder(impl->shape, capName);
    if (!BRepCheck_Analyzer(impl->shape).IsValid()) {
      throw std::runtime_error("stopping at the next face produced an invalid solid");
    }
    return Solid(std::move(impl));
  });
}

Solid Solid::firstLumpInside(const Solid& body, const std::string& anchorFace, const std::string& capName) const {
  return guarded("limit", [&] {
    const TopoDS_Shape anchor = facesNamed(impl_->shape, impl_->faceNames, anchorFace);
    BRepAlgoAPI_Common maker(impl_->shape, body.impl_->shape);
    maker.Build();
    if (!maker.IsDone()) {
      throw std::runtime_error("the limit could not be applied");
    }
    const auto kept = lumpsAtAnchor(maker.Shape(), anchor, true);
    if (kept.empty()) {
      throw std::runtime_error("the body is not in the way: there is no next face to stop at");
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = compoundOf(kept);
    FaceNaming naming;
    inheritNames(maker, impl_->shape, impl_->faceNames, naming);
    naming.keepOnly(impl->shape);
    bindRemaining(impl->shape, capName, naming);
    impl->faceNames = naming.inOrder(impl->shape, capName);
    if (!BRepCheck_Analyzer(impl->shape).IsValid()) {
      throw std::runtime_error("stopping at the next face produced an invalid solid");
    }
    return Solid(std::move(impl));
  });
}

}  // namespace kernel
