// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"

#include <BRepBuilderAPI_Transform.hxx>
#include <BRepTools_WireExplorer.hxx>

#include <array>
#include <numeric>
#include <ranges>

namespace kernel {

using namespace detail;

namespace {

struct NamedEdge {
  TopoDS_Edge edge;
  std::string name;
};

// The edges of a chain in the order it is travelled, each named after the edge of the curve it is.
std::vector<NamedEdge> edgesAlong(const Curve& curve, TopoDS_Wire& wire) {
  const auto chain = chainOf(curve.impl());
  if (!chain) {
    throw std::invalid_argument("each piece of the section of a rib must be one chain of curves, without a branch");
  }
  wire = wireOf(curve.impl(), *chain);
  NameByShape names;
  for (std::size_t k = 0; k < curve.impl().edges.size(); ++k) {
    names.Bind(curve.impl().edges[k], curve.impl().edgeNames[k]);
  }
  std::vector<NamedEdge> edges;
  for (BRepTools_WireExplorer along(wire); along.More(); along.Next()) {
    const TopoDS_Edge& edge = along.Current();
    edges.push_back({edge, names.IsBound(edge) ? names.Find(edge) : std::string("edge")});
  }
  return edges;
}

std::array<TopoDS_Vertex, 2> endsOf(const TopoDS_Wire& wire) {
  TopoDS_Vertex first;
  TopoDS_Vertex last;
  TopExp::Vertices(wire, first, last);
  return {first, last};
}

TopoDS_Edge joining(const TopoDS_Vertex& from, const TopoDS_Vertex& to) {
  BRepBuilderAPI_MakeEdge maker(from, to);
  if (!maker.IsDone()) {
    throw std::runtime_error("the rib is thinner than the tolerance of the modeler");
  }
  return maker.Edge();
}

// A planar face closed by the edges given, and the prism it sweeps along a
// vector, its faces named after the edges they were swept from.
TopoDS_Shape namedPrism(const gp_Pln& plane, const std::vector<NamedEdge>& outline, const gp_Vec& sweep, const std::string& first,
                        const std::string& last, FaceNaming& naming) {
  BRepBuilderAPI_MakeWire wireMaker;
  for (const NamedEdge& one : outline) {
    wireMaker.Add(one.edge);
    if (!wireMaker.IsDone()) {
      throw std::runtime_error("the section of the rib, extended at its ends, crosses itself or its offsets meet");
    }
  }
  BRepBuilderAPI_MakeFace faceMaker(plane, wireMaker.Wire(), true);
  if (!faceMaker.IsDone()) {
    throw std::runtime_error("the section of the rib, extended at its ends, crosses itself or its offsets meet");
  }
  const TopoDS_Face& face = faceMaker.Face();
  if (!BRepCheck_Analyzer(face).IsValid()) {
    throw std::runtime_error("the section of the rib, extended at its ends, crosses itself or its offsets meet");
  }
  BRepPrimAPI_MakePrism prism(face, sweep, true);
  prism.Build();
  if (!prism.IsDone()) {
    throw std::runtime_error("the wall of the rib could not be swept");
  }
  TopoDS_Shape solid = prism.Shape();
  naming.bind({prism.FirstShape()}, first);
  naming.bind({prism.LastShape()}, last);
  TopTools_IndexedMapOfShape inFace;
  TopExp::MapShapes(face, TopAbs_EDGE, inFace);
  for (const NamedEdge& one : outline) {
    for (int k = 1; k <= inFace.Extent(); ++k) {
      if (inFace(k).IsSame(one.edge)) {
        naming.bind(facesOf(prism.Generated(inFace(k))), one.name);
      }
    }
  }
  return solid;
}

Bnd_Box boxOf(const TopoDS_Shape& shape) {
  Bnd_Box box;
  BRepBndLib::Add(shape, box, false);
  return box;
}

// One piece of a wall cut by the target, its faces in one plane merged. A
// merged face is named after the section rather than an extension of its ends;
// a name qualified to tell apart the pieces of a face is plain again, the piece
// being alone now.
Combined namedPiece(const TopoDS_Shape& piece, const NameByShape& names, const std::string& tag) {
  ShapeUpgrade_UnifySameDomain unifier(piece, true, true, false);
  unifier.Build();
  const auto history = unifier.History();
  TopTools_IndexedMapOfShape before;
  TopExp::MapShapes(piece, TopAbs_FACE, before);
  TopTools_IndexedMapOfShape after;
  TopExp::MapShapes(unifier.Shape(), TopAbs_FACE, after);
  std::vector<std::vector<std::string>> candidates(static_cast<std::size_t>(after.Extent()));
  for (int id = 1; id <= before.Extent(); ++id) {
    if (history->IsRemoved(before(id))) {
      continue;
    }
    const auto& modified = history->Modified(before(id));
    const int target = after.FindIndex(modified.IsEmpty() ? before(id) : modified.First());
    if (target > 0) {
      const std::string name = names.IsBound(before(id)) ? names.Find(before(id)) : tag + ":wall";
      candidates[static_cast<std::size_t>(target) - 1].push_back(name.substr(0, name.find(';')));
    }
  }
  std::map<std::string, std::vector<TopoDS_Shape>> byName;
  for (std::size_t k = 0; k < candidates.size(); ++k) {
    auto& found = candidates[k];
    std::sort(found.begin(), found.end(), [](const std::string& a, const std::string& b) {
      return std::pair(a.find(":tip:") != std::string::npos, a) < std::pair(b.find(":tip:") != std::string::npos, b);
    });
    byName[found.empty() ? tag + ":wall" : found.front()].push_back(after(static_cast<int>(k) + 1));
  }
  FaceNaming naming;
  for (const auto& [name, faces] : byName) {
    naming.bind(faces, name);
  }
  Combined result{unifier.Shape(), {}};
  result.names = naming.inOrder(result.shape, tag + ":");
  return result;
}

}  // namespace

Solid Solid::rib(const Curve& section, const Frame& plane, const Solid& target, const RibOptions& options, const std::string& prefix) {
  if (!(options.thickness > 1e-6)) {
    throw std::invalid_argument("the thickness of a rib must be positive");
  }
  if (target.sheet()) {
    throw std::invalid_argument("a rib is added to a solid body, not to a sheet");
  }
  if (!section.liesIn(plane)) {
    throw std::invalid_argument("the section of a rib must lie in one plane");
  }
  const bool parallel = options.walls == RibOptions::Walls::Parallel;
  const double t = options.thickness;
  if (parallel && (options.cap || options.capOffset != 0.0 || options.draftAngle != 0.0)) {
    throw std::invalid_argument("a cap and a draft are options of a rib with walls perpendicular to the section plane");
  }
  if (!std::isfinite(options.capOffset)) {
    throw std::invalid_argument("the cap offset of a rib must be a number");
  }
  if (!(options.draftAngle >= 0.0 && options.draftAngle < 45.0)) {
    throw std::invalid_argument("the draft angle of a rib lies from 0 up to 45 degrees, 0 being no draft");
  }
  if (options.cap && toVec(options.cap->normal).Crossed(toVec(plane.normal)).Magnitude() > 1e-6 * toVec(options.cap->normal).Magnitude() * toVec(plane.normal).Magnitude()) {
    throw std::invalid_argument("the cap of a rib must be parallel to the section plane");
  }

  // The pieces of the section, each one chain: a network is cut where more
  // than two curves meet, each branch a wall of its own, the union joining them.
  std::vector<Curve> chains;
  std::vector<TopoDS_Wire> wires;
  guarded("rib", [&] {
    const auto& edges = section.impl().edges;
    Bnd_Box box;
    for (const auto& edge : edges) {
      BRepBndLib::Add(edge, box, false);
    }
    const double near = box.IsVoid() ? 1e-7 : 1e-7 + 1e-9 * std::sqrt(box.SquareExtent());
    std::vector<gp_Pnt> places;
    std::vector<int> degree;
    std::vector<std::array<std::size_t, 2>> endsAt(edges.size());
    const auto placeOf = [&](const gp_Pnt& point) {
      for (std::size_t k = 0; k < places.size(); ++k) {
        if (places[k].Distance(point) < near) {
          ++degree[k];
          return k;
        }
      }
      places.push_back(point);
      degree.push_back(1);
      return places.size() - 1;
    };
    for (std::size_t k = 0; k < edges.size(); ++k) {
      TopoDS_Vertex first;
      TopoDS_Vertex last;
      TopExp::Vertices(TopoDS::Edge(edges[k]), first, last);
      endsAt[k] = {placeOf(BRep_Tool::Pnt(first)), placeOf(BRep_Tool::Pnt(last))};
    }
    std::vector<std::size_t> group(edges.size());
    std::iota(group.begin(), group.end(), std::size_t{0});
    const std::function<std::size_t(std::size_t)> root = [&](std::size_t k) { return group[k] == k ? k : group[k] = root(group[k]); };
    for (std::size_t a = 0; a < edges.size(); ++a) {
      for (std::size_t b = a + 1; b < edges.size(); ++b) {
        for (const std::size_t end : endsAt[a]) {
          if (degree[end] == 2 && (endsAt[b][0] == end || endsAt[b][1] == end)) {
            group[root(b)] = root(a);
          }
        }
      }
    }
    std::vector<std::size_t> order;
    std::map<std::size_t, std::vector<std::uint32_t>> members;
    for (std::size_t k = 0; k < edges.size(); ++k) {
      const std::size_t head = root(k);
      if (!members.contains(head)) {
        order.push_back(head);
      }
      members[head].push_back(static_cast<std::uint32_t>(k) + 1);
    }
    for (const std::size_t head : order) {
      chains.push_back(section.only(members[head]));
      TopoDS_Wire wire;
      edgesAlong(chains.back(), wire);
      wires.push_back(wire);
    }
    return 0;
  });
  const auto aboutPiece = [&](std::size_t k, const std::string& what) {
    return chains.size() > 1 ? "piece " + std::to_string(k + 1) + " of the section " + what : "the section " + what;
  };

  return guarded("rib", [&] {
    const TopoDS_Shape& body = target.impl_->shape;
    const gp_Pln pln = toPln(plane);
    const gp_Vec normal = toVec(plane.normal);
    const gp_Pnt centre = toPnt(centroid(body));
    const Bnd_Box bodyBox = boxOf(body);
    // The rib grows from its cap toward the side where the centre of the target lies.
    gp_Pnt capPoint = toPnt(options.cap ? options.cap->origin : plane.origin);
    const gp_Vec grow = normal * ((gp_Vec(capPoint, centre).Dot(normal) < 0.0) != options.reverse ? -1.0 : 1.0);
    capPoint.Translate(grow * options.capOffset);
    const double capLift = gp_Vec(toPnt(plane.origin), capPoint).Dot(normal);
    std::vector<Solid> kept;
    for (std::size_t k = 0; k < chains.size(); ++k) {
      const Curve& chain = chains[k];
      const std::string tag = chains.size() > 1 ? prefix + ":" + std::to_string(k + 1) : prefix;
      Bnd_Box allowed = bodyBox;
      const TopoDS_Wire& original = wires[k];
      allowed.Add(boxOf(original));
      const double reach = 2.0 * std::sqrt(allowed.SquareExtent()) + t + 1.0;
      double depth = t + 1.0;
      {
        std::array<double, 2> x{};
        std::array<double, 2> y{};
        std::array<double, 2> z{};
        allowed.Get(x[0], y[0], z[0], x[1], y[1], z[1]);
        for (int corner = 0; corner < 8; ++corner) {
          const gp_Pnt at(x[corner & 1], y[(corner >> 1) & 1], z[(corner >> 2) & 1]);
          depth = std::max(depth, gp_Vec(capPoint, at).Dot(grow) + t + 1.0);
        }
      }

      // Open ends run on along their tangents far past the target, except an end
      // that already stands on another piece of the section, as the foot of a T.
      Curve extended = chain;
      const auto ends = chain.ends();
      bool extendedStart = false;
      bool extendedEnd = false;
      if (ends) {
        const auto onOther = [&](const std::array<double, 3>& point) {
          const TopoDS_Vertex vertex = BRepBuilderAPI_MakeVertex(toPnt(point));
          for (std::size_t other = 0; other < chains.size(); ++other) {
            if (other != k) {
              BRepExtrema_DistShapeShape distance(vertex, wires[other]);
              if (distance.IsDone() && distance.Value() < 1e-6 * std::sqrt(allowed.SquareExtent()) + 1e-7) {
                return true;
              }
            }
          }
          return false;
        };
        const Curve::Place start = chain.placeAlong(0.0);
        const Curve::Place end = chain.placeAlong(chain.length());
        const auto out = [&](const std::array<double, 3>& from, const std::array<double, 3>& tangent, double sense) {
          return std::array<double, 3>{from[0] + sense * reach * tangent[0], from[1] + sense * reach * tangent[1], from[2] + sense * reach * tangent[2]};
        };
        std::vector<Curve> parts;
        std::vector<std::string> prefixes;
        extendedStart = !onOther(start.point);
        extendedEnd = !onOther(end.point);
        if (extendedStart) {
          parts.push_back(Curve::segment(out(start.point, start.tangent, -1.0), start.point, "start"));
          prefixes.emplace_back("tip:");
        }
        parts.push_back(chain);
        prefixes.emplace_back("");
        if (extendedEnd) {
          parts.push_back(Curve::segment(end.point, out(end.point, end.tangent, 1.0), "end"));
          prefixes.emplace_back("tip:");
        }
        if (parts.size() > 1) {
          extended = Curve::joined(parts, prefixes);
        }
      } else if (parallel) {
        throw std::invalid_argument("a rib with walls parallel to the section plane is built from an open section");
      }

      FaceNaming naming;
      TopoDS_Shape slab;
      double lift = 0.0;
      if (!parallel) {
        // Symmetric about the curve, or wholly on one side of it: positive offsets lie on the right of an open chain, outside a loop.
        const double right = options.symmetric ? t / 2.0 : (options.flipSide ? 0.0 : t);
        const double left = options.symmetric ? t / 2.0 : (options.flipSide ? t : 0.0);
        // Built in the section plane, then moved to the cap.
        const gp_Vec sweep = grow * depth;
        lift = capLift;
        const auto edgesOf = [&](double distance, TopoDS_Wire& wire) {
          return edgesAlong(std::abs(distance) > 1e-9 ? extended.offset(distance, plane) : extended, wire);
        };
        TopoDS_Wire one;
        TopoDS_Wire other;
        auto first = edgesOf(right, one);
        auto second = edgesOf(-left, other);
        const auto rename = [](std::vector<NamedEdge>& edges, const std::string& head) {
          for (NamedEdge& edge : edges) {
            edge.name = head + edge.name;
          }
        };
        rename(first, tag + ":side1:");
        rename(second, tag + ":side2:");
        if (ends) {
          std::vector<NamedEdge> outline = first;
          const auto a = endsOf(one);
          const auto b = endsOf(other);
          outline.push_back({joining(a[1], b[1]), tag + (extendedEnd ? ":tip:end" : ":end")});
          outline.insert(outline.end(), second.rbegin(), second.rend());
          outline.push_back({joining(b[0], a[0]), tag + (extendedStart ? ":tip:start" : ":start")});
          slab = namedPrism(pln, outline, sweep, tag + ":cap", tag + ":far", naming);
        } else {
          // A loop, whatever its sense, has its positive offsets outward: the room between them.
          FaceNaming inner;
          const TopoDS_Shape outer = namedPrism(pln, first, sweep, tag + ":cap", tag + ":far", naming);
          const TopoDS_Shape hole = namedPrism(pln, second, sweep, tag + ":cap", tag + ":far", inner);
          auto outerImpl = std::make_unique<Impl>();
          outerImpl->shape = volumeOf(outer) < 0.0 ? outer.Reversed() : outer;
          outerImpl->faceNames = naming.inOrder(outerImpl->shape, tag + ":");
          auto holeImpl = std::make_unique<Impl>();
          holeImpl->shape = volumeOf(hole) < 0.0 ? hole.Reversed() : hole;
          holeImpl->faceNames = inner.inOrder(holeImpl->shape, tag + ":");
          const Solid ring = Solid(std::move(outerImpl)).subtracted(Solid(std::move(holeImpl)));
          naming = FaceNaming{};
          TopTools_IndexedMapOfShape faces;
          TopExp::MapShapes(ring.impl_->shape, TopAbs_FACE, faces);
          for (int f = 1; f <= faces.Extent(); ++f) {
            naming.bind({faces(f)}, ring.impl_->faceNames[static_cast<std::size_t>(f) - 1]);
          }
          slab = ring.impl_->shape;
        }
      } else {
        // The wall fills the plane on the side of the curve where the target lies, through the thickness.
        TopoDS_Wire near;
        auto curveEdges = edgesAlong(extended, near);
        const gp_Vec chord(toPnt((*ends)[0]), toPnt((*ends)[1]));
        gp_Vec across = normal.Crossed(chord.Magnitude() > 1e-9 ? chord : toVec(chain.placeAlong(0.0).tangent));
        if (across.Magnitude() < 1e-12) {
          throw std::invalid_argument("the section of the rib has no direction in its plane");
        }
        across.Normalize();
        const gp_Pnt middle = toPnt((*ends)[0]).Translated(chord * 0.5);
        if (gp_Vec(middle, centre).Dot(across) < 0.0) {
          across.Reverse();
        }
        if (options.reverse) {
          across.Reverse();
        }
        gp_Trsf shift;
        shift.SetTranslation(across * reach);
        const TopoDS_Wire far = TopoDS::Wire(BRepBuilderAPI_Transform(near, shift, true).Shape());
        std::vector<NamedEdge> outline;
        outline.reserve(curveEdges.size() + 2);
        for (NamedEdge& edge : curveEdges) {
          outline.push_back({edge.edge, tag + ":cap:" + edge.name});
        }
        const auto a = endsOf(near);
        const auto b = endsOf(far);
        outline.push_back({joining(a[1], b[1]), tag + (extendedEnd ? ":tip:end" : ":end")});
        std::vector<TopoDS_Edge> farEdges;
        for (BRepTools_WireExplorer along(far); along.More(); along.Next()) {
          farEdges.push_back(along.Current());
        }
        for (const TopoDS_Edge& edge : std::views::reverse(farEdges)) {
          outline.push_back({edge, tag + ":far"});
        }
        outline.push_back({joining(b[0], a[0]), tag + (extendedStart ? ":tip:start" : ":start")});
        lift = options.symmetric ? -t / 2.0 : (options.flipSide ? -t : 0.0);
        try {
          slab = namedPrism(pln, outline, normal * t, tag + ":side1", tag + ":side2", naming);
        } catch (const std::runtime_error&) {
          throw std::runtime_error(aboutPiece(k, "turns too far for walls parallel to its plane: the wall fills the plane from the curve "
                                            "and its ends, extended along their tangents, must run apart across the body, "
                                            "which an arc of half a turn or more does not"));
        }
      }
      if (volumeOf(slab) < 0.0) {
        slab.Reverse();
      }
      auto slabImpl = std::make_unique<Impl>();
      slabImpl->shape = slab;
      slabImpl->faceNames = naming.inOrder(slab, tag + ":");
      Solid wall(std::move(slabImpl));
      if (std::abs(lift) > 0.0) {
        wall = wall.translated({plane.normal[0] * lift, plane.normal[1] * lift, plane.normal[2] * lift}, "");
        slab = wall.impl_->shape;
      }
      if (!parallel && options.draftAngle > 0.0) {
        // A side and the sides of its extensions are one plane: drafted apart, the
        // edge between them would be the intersection of two equal planes.
        NameByShape before;
        TopTools_IndexedMapOfShape faces;
        TopExp::MapShapes(slab, TopAbs_FACE, faces);
        for (int f = 1; f <= faces.Extent(); ++f) {
          before.Bind(faces(f), wall.impl_->faceNames[static_cast<std::size_t>(f) - 1]);
        }
        const Combined merged = namedPiece(slab, before, tag);
        faces.Clear();
        TopExp::MapShapes(merged.shape, TopAbs_FACE, faces);
        std::vector<TopoDS_Shape> sides;
        for (int f = 1; f <= faces.Extent(); ++f) {
          const std::string& name = merged.names[static_cast<std::size_t>(f) - 1];
          if (name.starts_with(tag + ":side1:") || name.starts_with(tag + ":side2:")) {
            sides.push_back(faces(f));
          }
        }
        Combined drafted = draftedFaces(merged, sides, gp_Dir(grow), -options.draftAngle, gp_Pln(capPoint, gp_Dir(normal)));
        auto draftedImpl = std::make_unique<Impl>();
        draftedImpl->shape = std::move(drafted.shape);
        draftedImpl->faceNames = std::move(drafted.names);
        wall = Solid(std::move(draftedImpl));
        slab = wall.impl_->shape;
      }
      // The section moved to the cap, which every piece kept stands on.
      TopoDS_Shape onCap = original;
      if (!parallel && std::abs(capLift) > 0.0) {
        gp_Trsf shift;
        shift.SetTranslation(normal * capLift);
        onCap = BRepBuilderAPI_Transform(original, shift, true).Shape();
      }

      BRepExtrema_DistShapeShape touch(slab, body);
      if (touch.IsDone() && touch.Value() > 1e-6) {
        throw std::runtime_error(aboutPiece(k, "does not meet the body: extended along its ends, the rib never reaches the faces of the target"));
      }
      BRepAlgoAPI_Cut cut(slab, body);
      cut.Build();
      if (!cut.IsDone()) {
        throw std::runtime_error("the wall of the rib could not be trimmed by the faces of the target");
      }
      FaceNaming trimmed;
      inheritNames(cut, slab, wall.impl_->faceNames, trimmed);
      inheritNames(cut, body, target.impl_->faceNames, trimmed);
      // A piece is closed in when no face of it comes from the far ends of the
      // wall, swept or extended past the body: those lie outside it.
      const std::set<std::string> open{tag + ":far", tag + ":tip:start", tag + ":tip:end"};
      const auto closed = [&](const TopoDS_Shape& piece) {
        for (TopExp_Explorer face(piece, TopAbs_FACE); face.More(); face.Next()) {
          if (trimmed.names.IsBound(face.Current())) {
            const std::string& name = trimmed.names.Find(face.Current());
            if (open.contains(name.substr(0, name.find(';')))) {
              return false;
            }
          }
        }
        return true;
      };
      const std::size_t before = kept.size();
      for (const TopoDS_Shape& piece : solidsOf(cut.Shape())) {
        if (!closed(piece)) {
          continue;
        }
        BRepExtrema_DistShapeShape onSection(piece, onCap);
        if (onSection.IsDone() && onSection.Value() < 1e-6 && volumeOf(piece) > negligibleVolume(volumeOf(body))) {
          Combined named = namedPiece(piece, trimmed.names, tag);
          auto impl = std::make_unique<Impl>();
          impl->shape = named.shape;
          impl->faceNames = std::move(named.names);
          kept.push_back(Solid(std::move(impl)));
        }
      }
      if (kept.size() == before) {
        throw std::runtime_error(
            "the rib is not closed in by the body: " +
            aboutPiece(k, "must run, extended along its ends, into faces of the target on every side of the wall, "
                     "in the direction the rib grows (Reverse Direction turns it)"));
      }
    }
    // Walls that touch are united; walls apart, as two parallel ribs, stay
    // separate solids of one result, which the union with the target joins.
    std::vector<Solid> groups;
    for (Solid& piece : kept) {
      std::vector<std::size_t> touching;
      for (std::size_t g = 0; g < groups.size(); ++g) {
        BRepExtrema_DistShapeShape distance(groups[g].impl_->shape, piece.impl_->shape);
        if (distance.IsDone() && distance.Value() < 1e-6) {
          touching.push_back(g);
        }
      }
      if (touching.empty()) {
        groups.push_back(std::move(piece));
        continue;
      }
      Solid joined = groups[touching.front()].united(piece);
      for (auto g = touching.rbegin(); g != touching.rend(); ++g) {
        if (*g != touching.front()) {
          joined = joined.united(groups[*g]);
        }
        groups.erase(groups.begin() + static_cast<std::ptrdiff_t>(*g));
      }
      groups.push_back(std::move(joined));
    }
    if (groups.size() == 1) {
      return std::move(groups.front());
    }
    BRep_Builder builder;
    TopoDS_Compound together;
    builder.MakeCompound(together);
    FaceNaming naming;
    for (const Solid& group : groups) {
      builder.Add(together, group.impl_->shape);
      TopTools_IndexedMapOfShape faces;
      TopExp::MapShapes(group.impl_->shape, TopAbs_FACE, faces);
      for (int f = 1; f <= faces.Extent(); ++f) {
        naming.bind({faces(f)}, group.impl_->faceNames[static_cast<std::size_t>(f) - 1]);
      }
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = together;
    impl->faceNames = naming.inOrder(together, prefix + ":");
    return Solid(std::move(impl));
  });
}

}  // namespace kernel
