// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "simulation_glue.hpp"

#include <BRepBndLib.hxx>
#include <BRepClass_FaceClassifier.hxx>
#include <BRepGProp_Face.hxx>
#include <BRepTools.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <ShapeAnalysis_Surface.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopoDS.hxx>
#include <gp_Pnt2d.hxx>

#include <algorithm>
#include <atomic>
#include <cstddef>
#include <exception>
#include <mutex>
#include <system_error>
#include <thread>
#include <utility>

namespace protocol::simulation_glue {

namespace {

// Points per side of the grid a face is sampled on: enough for a face that meets another over a strip.
constexpr int grid = 9;
// Normals of touching faces are opposite within about 8 degrees.
constexpr double facing = -0.99;

struct Sampled {
  TopoDS_Face face;
  Bnd_Box box;
  Handle(ShapeAnalysis_Surface) surface;
  std::vector<std::pair<gp_Pnt, gp_Vec>> points;
};

gp_Vec normalAt(const TopoDS_Face& face, double u, double v, gp_Pnt& p) {
  BRepGProp_Face props(face);
  gp_Vec n;
  props.Normal(u, v, p, n);
  return n.Magnitude() > 0 ? n.Normalized() : n;
}

Sampled sampled(const TopoDS_Face& face, double distance) {
  Sampled s;
  s.face = face;
  BRepBndLib::Add(face, s.box);
  s.box.Enlarge(distance);
  s.surface = new ShapeAnalysis_Surface(BRep_Tool::Surface(face));
  double u0 = 0;
  double u1 = 0;
  double v0 = 0;
  double v1 = 0;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  const double tolerance = BRep_Tool::Tolerance(face);
  for (int i = 0; i < grid; ++i) {
    for (int j = 0; j < grid; ++j) {
      const double u = u0 + (u1 - u0) * (i + 0.5) / grid;
      const double v = v0 + (v1 - v0) * (j + 0.5) / grid;
      const BRepClass_FaceClassifier inside(face, gp_Pnt2d(u, v), tolerance);
      if (inside.State() != TopAbs_IN) {
        continue;
      }
      gp_Pnt p;
      const gp_Vec n = normalAt(face, u, v, p);
      s.points.emplace_back(p, n);
    }
  }
  return s;
}

bool touches(const Sampled& from, const Sampled& to, double distance) {
  if (from.box.IsOut(to.box) || to.surface.IsNull()) {
    return false;
  }
  const double tolerance = BRep_Tool::Tolerance(to.face);
  for (const auto& [p, n] : from.points) {
    if (to.box.IsOut(p)) {
      continue;
    }
    const gp_Pnt2d uv = to.surface->ValueOfUV(p, tolerance);
    if (to.surface->Gap() > distance) {
      continue;
    }
    const double u = uv.X();
    const double v = uv.Y();
    const BRepClass_FaceClassifier inside(to.face, uv, tolerance);
    if (inside.State() != TopAbs_IN && inside.State() != TopAbs_ON) {
      continue;
    }
    gp_Pnt q;
    if (normalAt(to.face, u, v, q).Dot(n) < facing) {
      return true;
    }
  }
  return false;
}

// Runs `work(i)` for i below `count` on up to `threads` threads, each taking the next i.
template <class Work>
void eachOn(std::size_t count, std::size_t threads, const Work& work) {
  std::atomic<std::size_t> next{0};
  std::exception_ptr failed;
  std::mutex guard;
  const auto run = [&]() {
    try {
      for (std::size_t i = next++; i < count; i = next++) {
        work(i);
      }
    } catch (...) {
      const std::scoped_lock lock(guard);
      failed = std::current_exception();
      next = count;
    }
  };
  std::vector<std::thread> pool;
  for (std::size_t t = 1; t < std::min(threads, count); ++t) {
    try {
      pool.emplace_back(run);
    } catch (const std::system_error&) {
      break;
    }
  }
  run();
  for (std::thread& thread : pool) {
    thread.join();
  }
  if (failed) {
    std::rethrow_exception(failed);
  }
}

}  // namespace

std::vector<FacePair> touchingFaces(const std::vector<TopoDS_Shape>& solids, const std::vector<std::vector<std::string>>& names, double distance, std::size_t threads) {
  std::vector<Bnd_Box> boxes(solids.size());
  std::vector<TopoDS_Face> shapes;
  std::vector<std::size_t> bodyOf;
  std::vector<std::size_t> start(solids.size() + 1, 0);
  for (std::size_t b = 0; b < solids.size(); ++b) {
    BRepBndLib::Add(solids[b], boxes[b]);
    boxes[b].Enlarge(distance);
    TopTools_IndexedMapOfShape map;
    TopExp::MapShapes(solids[b], TopAbs_FACE, map);
    for (int f = 1; f <= map.Extent() && static_cast<std::size_t>(f) <= names[b].size(); ++f) {
      shapes.push_back(TopoDS::Face(map(f)));
      bodyOf.push_back(b);
    }
    start[b + 1] = shapes.size();
  }
  std::vector<Sampled> faces(shapes.size());
  eachOn(shapes.size(), threads, [&](std::size_t f) { faces[f] = sampled(shapes[f], distance); });
  // Each face is projected on by one thread only: `ShapeAnalysis_Surface` keeps the state of its last
  // projection. `onto[t]` lists the faces whose points touch face t.
  std::vector<std::vector<std::size_t>> onto(faces.size());
  eachOn(faces.size(), threads, [&](std::size_t t) {
    const std::size_t b = bodyOf[t];
    for (std::size_t a = 0; a < solids.size(); ++a) {
      if (a == b || boxes[a].IsOut(boxes[b])) {
        continue;
      }
      for (std::size_t f = start[a]; f < start[a + 1]; ++f) {
        if (touches(faces[f], faces[t], distance)) {
          onto[t].push_back(f);
        }
      }
    }
  });
  std::vector<FacePair> pairs;
  for (std::size_t a = 0; a < solids.size(); ++a) {
    for (std::size_t b = a + 1; b < solids.size(); ++b) {
      if (boxes[a].IsOut(boxes[b])) {
        continue;
      }
      for (std::size_t fa = start[a]; fa < start[a + 1]; ++fa) {
        for (std::size_t fb = start[b]; fb < start[b + 1]; ++fb) {
          if (std::ranges::binary_search(onto[fb], fa) || std::ranges::binary_search(onto[fa], fb)) {
            pairs.push_back({names[a][fa - start[a]], names[b][fb - start[b]]});
          }
        }
      }
    }
  }
  return pairs;
}

}  // namespace protocol::simulation_glue
