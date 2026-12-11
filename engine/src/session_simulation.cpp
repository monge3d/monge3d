// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The simulation calls of the protocol: a study of the part resolved against its bodies and faces as
// they are, the bodies meshed, the model solved, and the results read. The meshes and the results are
// kept by the session and made again when the geometry or the study changes.
#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepBndLib.hxx>
#include <BRepClass_FaceClassifier.hxx>
#include <BRepExtrema_DistShapeShape.hxx>
#include <BRepLProp_SLProps.hxx>
#include <BRep_Builder.hxx>
#include <BRepGProp.hxx>
#include <BRepTools.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <GCPnts_UniformAbscissa.hxx>
#include <GProp_GProps.hxx>
#include <gp_Vec.hxx>
#include <Precision.hxx>
#include <ShapeAnalysis_Surface.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Compound.hxx>
#include <gp.hxx>
#include <gp_Cylinder.hxx>

#include <unistd.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <cctype>
#include <cstdint>
#include <cstdlib>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <exception>
#include <filesystem>
#include <fstream>
#include <functional>
#include <limits>
#include <map>
#include <numbers>
#include <ranges>
#include <mutex>
#include <optional>
#include <set>
#include <sstream>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include "kernel/interruption.hpp"
#include "kernel_internal.hpp"
#include "releaser.hpp"
#include "model/materials.hpp"
#include "protocol/session.hpp"
#include "protocol/wire.hpp"
#include "session_parts.hpp"
#include "simulation/simulation.hpp"
#include "simulation_study.hpp"
#include "simulation_glue.hpp"

namespace kernel {

struct SimulationAccess {
  static const TopoDS_Shape& shape(const Solid& solid) { return solid.impl_->shape; }
  static const std::vector<std::string>& faceNames(const Solid& solid) { return solid.impl_->faceNames; }
  static void prefixFaces(Solid& solid, const std::string& prefix) {
    for (std::string& name : solid.impl_->faceNames) {
      name.insert(0, prefix);
    }
  }
};

}  // namespace kernel

namespace protocol {

using model::Json;
using simulation::Vec3;

// A body's mesh made by a call that meshed only some bodies, or before the others of the study.
struct SimulationKeptMesh {
  TopoDS_Shape shape;
  Json settings;
  std::optional<simulation::TetMesh> mesh;
  Json report;
  std::vector<std::string> faceNames;
  bool transient = false;
  // The solid as written without its display triangles: a part rebuilt by an edit elsewhere gives its
  // unchanged bodies new shapes of the same text.
  std::string brep;
};

// What the progress frame of a body done carries beyond its name, made from its kept mesh.
using BodyExtra = std::function<Json(std::size_t, const SimulationKeptMesh&)>;

struct SimulationSurfacePart {
  std::string body;
  const std::optional<simulation::TetMesh>* mesh = nullptr;
  const std::vector<std::string>* faceNames = nullptr;
};

struct Session::StudyCache {
  std::map<std::string, SimulationKeptMesh> kept;
  // What the meshes were made from: each body's shape, the study's mesh settings and each body's
  // share of them, `effectiveMesh`.
  std::vector<std::string> bodies;
  std::vector<TopoDS_Shape> shapes;
  std::vector<std::string> breps;
  Json meshSettings;
  std::vector<Json> settings;
  std::vector<std::optional<simulation::TetMesh>> meshes;
  // The face names of each body, by rank: what `boundaryFace` counts in.
  std::vector<std::vector<std::string>> faceNames;
  Json meshReport = Json::array();
  // A body failed for a reason of the computer's, not of the solid's: the next call meshes again.
  bool retry = false;
  // The bodies cleared by `mesh.clear`: none takes a mesh of another study until it is meshed again.
  std::set<std::string> cleared;
  // The surface vertices of each body, as nodes of its mesh, in the order of `mesh.surface`.
  std::vector<std::vector<std::uint32_t>> surfaceNodes;
  Json surface;
  // What the results were solved from: the study and the materials.
  Json resultKey;
  std::optional<simulation::Results> results;
  std::optional<simulation::ModalResults> modal;
  std::optional<simulation::ThermalResults> heat;
  // A thermal-structural study's temperatures by body and node, K, beside its `results`.
  std::vector<std::vector<double>> temperature;
  std::vector<double> expansion;
  double referenceTemperature = 0.0;
  Json summary;
  // What `study.check` found free on the current mesh, for the study it was found for.
  Json freeKey;
  Json freeFound;
};

namespace {

using kernel::SimulationAccess;

std::string lowered(std::string text) {
  std::ranges::transform(text, text.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return text;
}

std::string trimmedName(const std::string& text) {
  const auto first = text.find_first_not_of(" \t");
  return first == std::string::npos ? std::string() : text.substr(first, text.find_last_not_of(" \t") - first + 1);
}

// A face reference designates the face of that name, or every piece of a face cut since.
bool designates(const std::string& face, const std::string& name) {
  return face == name || face.starts_with(name + ";(") || face.starts_with(name + "#");
}

Vec3 vec(const gp_XYZ& p) { return {p.X(), p.Y(), p.Z()}; }

Json pointJson(const Vec3& p) { return Json::array({p[0], p[1], p[2]}); }

// The names of the faces a study refers to: loaded, held, in contact, and those with a size control.
void collectFaces(const Json& item, std::set<std::string>& names) {
  if (item.is_object()) {
    for (const auto& [key, value] : item.items()) {
      if (key == "faces" && value.is_array()) {
        for (const Json& name : value) {
          if (name.is_string()) {
            names.insert(name.get<std::string>());
          }
        }
      } else {
        collectFaces(value, names);
      }
    }
  } else if (item.is_array()) {
    for (const Json& value : item) {
      collectFaces(value, names);
    }
  }
}

std::set<std::string> referencedFaces(const Json& study, const Json& mesh) {
  std::set<std::string> names;
  for (const char* key : {"constraints", "loads", "contacts", "regions"}) {
    if (study.contains(key)) {
      collectFaces(study[key], names);
    }
  }
  for (const Json& control : mesh.value("controls", Json::array())) {
    if (control.value("type", "") == "faceSize") {
      for (const Json& ref : control.value("refs", Json::array())) {
        names.insert(ref.get<std::string>());
      }
    }
  }
  return names;
}

// How far the mesh's area of a face the study names may be from the face's, as a fraction.
constexpr double faceAreaTolerance = 0.03;

// The area of the boundary triangles classified to the face of rank `face`, each parabolic triangle
// cut in four on its mid-nodes.
double meshFaceArea(const simulation::TetMesh& mesh, int face) {
  double area = 0;
  const auto flat = [&](std::uint32_t a, std::uint32_t b, std::uint32_t c) {
    const auto& p = mesh.nodes[a];
    const auto& q = mesh.nodes[b];
    const auto& w = mesh.nodes[c];
    const gp_Vec u(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    const gp_Vec v(w[0] - p[0], w[1] - p[1], w[2] - p[2]);
    return u.Crossed(v).Magnitude() / 2;
  };
  for (std::size_t t = 0; t < mesh.boundary.size(); ++t) {
    if (mesh.boundaryFace[t] == face) {
      const simulation::Tri& tri = mesh.boundary[t];
      area += flat(tri[0], tri[3], tri[5]) + flat(tri[3], tri[1], tri[4]) + flat(tri[5], tri[4], tri[2]) + flat(tri[3], tri[4], tri[5]);
    }
  }
  return area;
}

struct Resolved {
  Json study;
  std::vector<const model::Body*> bodies;
  // The bodies of the components of an assembly, placed, named after them, their faces "body/face".
  std::shared_ptr<std::vector<model::Body>> placed;
  Json componentSources = Json::array();
  std::vector<simulation::Material> materials;
  Json materialRecords = Json::array();
  // In words, for the user; a study with problems is not solved.
  std::vector<std::string> problems;
  // `automaticSize`, computed once.
  mutable std::optional<double> automatic;
  // `contactZones`, computed once.
  mutable std::optional<Json> zones;
};

struct ComponentBodies {
  std::vector<model::Body> bodies;
  // The document whose materials each body takes.
  std::vector<const model::Document*> owners;
  // For each body, its occurrence path and its name in its part: what a face picked on a component maps from.
  Json sources = Json::array();
};

// The solid bodies of the components of `root`, placed.
ComponentBodies componentBodies(const model::Document& root, const model::assembly::Parts& parts) {
  ComponentBodies out;
  const Json& assembly = root.assembly();
  if (!assembly.contains("components") || assembly["components"].empty()) {
    return out;
  }
  std::map<std::string, int> uses;
  std::vector<std::pair<std::string, const model::assembly::Occurrence*>> labelled;
  const std::vector<model::assembly::Occurrence> occurrences = model::assembly::walk(assembly, root, parts);
  for (const model::assembly::Occurrence& occurrence : occurrences) {
    if (occurrence.document == nullptr || occurrence.referenceSet == "empty" || occurrence.path.empty()) {
      continue;
    }
    std::string label = occurrence.document->name();
    for (const Json& component : assembly["components"]) {
      if (component.value("id", 0U) == occurrence.path.front() && !component.value("name", "").empty()) {
        label = component["name"].get<std::string>() + (occurrence.path.size() > 1 ? "/" + occurrence.document->name() : "");
      }
    }
    ++uses[label];
    labelled.emplace_back(label, &occurrence);
  }
  for (const auto& [label, occurrence] : labelled) {
    std::string name = label;
    if (uses[label] > 1) {
      for (const std::uint32_t id : occurrence->path) {
        name += "#" + std::to_string(id);
      }
    }
    std::size_t solids = 0;
    for (const model::Body& body : occurrence->document->bodies()) {
      solids += body.facet ? 0 : 1;
    }
    for (const model::Body& body : occurrence->document->bodies()) {
      if (body.facet || occurrence->promoted.contains(body.name)) {
        continue;
      }
      model::Body placed{.name = solids > 1 ? name + "/" + body.name : name, .solid = body.solid.placed(occurrence->placement), .material = body.material};
      SimulationAccess::prefixFaces(placed.solid, placed.name + "/");
      out.sources.push_back({{"occurrence", occurrence->path}, {"body", body.name}, {"name", placed.name}});
      out.bodies.push_back(std::move(placed));
      out.owners.push_back(occurrence->document);
    }
  }
  return out;
}

// What an assembly study without `gluing` glues: the faces touching within this distance, mm.
constexpr double defaultSearchDistance = 0.01;

// The study's size, the same for every body, so that a small body is not meshed finer for being small. The
// box is read from the geometry alone, not from a display triangulation, and the size rounded to three
// digits: it keys the meshes kept, which must not go stale for a tessellation or a last bit.
double automaticSize(const Resolved& r) {
  if (!r.automatic) {
    Bnd_Box box;
    for (const model::Body* body : r.bodies) {
      BRepBndLib::AddOptimal(SimulationAccess::shape(body->solid), box, false, false);
    }
    double size = 1.0;
    if (!box.IsVoid() && box.SquareExtent() > 0) {
      const double exact = model::simulation::boundingBoxFactor * std::sqrt(box.SquareExtent());
      const double step = std::pow(10.0, std::floor(std::log10(exact)) - 2);
      size = std::round(exact / step) * step;
    }
    r.automatic = size;
  }
  return *r.automatic;
}
// The automatic size of one body (decision 423), its thickness and box read from the geometry alone.
double automaticSize(const Resolved& r, const model::Body& own) {
  const TopoDS_Shape& shape = SimulationAccess::shape(own.solid);
  GProp_GProps volume;
  GProp_GProps area;
  BRepGProp::VolumeProperties(shape, volume);
  BRepGProp::SurfaceProperties(shape, area);
  Bnd_Box box;
  BRepBndLib::AddOptimal(shape, box, false, false);
  return model::simulation::bodySize(automaticSize(r), volume.Mass(), area.Mass(), box.IsVoid() ? 0.0 : std::sqrt(box.SquareExtent()));
}
void sampleFace(const TopoDS_Face& face, double size, std::vector<std::array<double, 4>>& out) {
  const BRepAdaptor_Surface surface(face);
  double u0 = 0;
  double u1 = 0;
  double v0 = 0;
  double v1 = 0;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  const auto length = [&](bool alongU) {
    double total = 0;
    gp_Pnt last = alongU ? surface.Value(u0, (v0 + v1) / 2) : surface.Value((u0 + u1) / 2, v0);
    for (int k = 1; k <= 16; ++k) {
      const double t = k / 16.0;
      const gp_Pnt p = alongU ? surface.Value(u0 + t * (u1 - u0), (v0 + v1) / 2) : surface.Value((u0 + u1) / 2, v0 + t * (v1 - v0));
      total += p.Distance(last);
      last = p;
    }
    return total;
  };
  const auto steps = [&](double l) { return std::clamp(static_cast<int>(std::ceil(2 * l / size)), 2, 200); };
  const int nu = steps(length(true));
  const int nv = steps(length(false));
  const double tolerance = BRep_Tool::Tolerance(face);
  for (int i = 0; i <= nu; ++i) {
    for (int j = 0; j <= nv; ++j) {
      const gp_Pnt2d uv(u0 + (u1 - u0) * i / nu, v0 + (v1 - v0) * j / nv);
      const BRepClass_FaceClassifier classifier(face, uv, tolerance);
      if (classifier.State() != TopAbs_OUT) {
        const gp_Pnt p = surface.Value(uv.X(), uv.Y());
        out.push_back({p.X(), p.Y(), p.Z(), size});
      }
    }
  }
}

void sampleEdge(const TopoDS_Edge& edge, double size, std::vector<std::array<double, 4>>& out) {
  if (BRep_Tool::Degenerated(edge)) {
    return;
  }
  const BRepAdaptor_Curve curve(edge);
  const GCPnts_UniformAbscissa points(curve, size / 2);
  if (points.IsDone() && points.NbPoints() > 0) {
    for (int k = 1; k <= points.NbPoints(); ++k) {
      const gp_Pnt p = curve.Value(points.Parameter(k));
      out.push_back({p.X(), p.Y(), p.Z(), size});
    }
    return;
  }
  for (const double t : {curve.FirstParameter(), curve.LastParameter()}) {
    const gp_Pnt p = curve.Value(t);
    out.push_back({p.X(), p.Y(), p.Z(), size});
  }
}

// Each boundary triangle is given the face of the solid its middle lies on: the nearest face whose
// bounds hold it.
void assignFaces(simulation::TetMesh& mesh, const TopoDS_Shape& shape, double size) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(shape, TopAbs_FACE, faces);
  struct Candidate {
    TopoDS_Face face;
    Bnd_Box box;
    Handle(ShapeAnalysis_Surface) surface;
  };
  std::vector<Candidate> candidates;
  candidates.reserve(static_cast<std::size_t>(faces.Extent()));
  for (int i = 1; i <= faces.Extent(); ++i) {
    Candidate c;
    c.face = TopoDS::Face(faces(i));
    BRepBndLib::Add(c.face, c.box);
    c.box.Enlarge(size / 2);
    c.surface = new ShapeAnalysis_Surface(BRep_Tool::Surface(c.face));
    candidates.push_back(std::move(c));
  }
  // The face of a corner already given, tried first, mostly holds the triangle with the least gap: the
  // others' classification, the costly part, is then skipped as they cannot win.
  std::vector<std::int32_t> nodeFace(mesh.nodes.size(), -1);
  for (std::size_t t = 0; t < mesh.boundary.size(); ++t) {
    const simulation::Tri& tri = mesh.boundary[t];
    const Vec3 centre = simulation::triangleCentre(mesh, tri);
    const gp_Pnt p(centre[0], centre[1], centre[2]);
    std::int32_t best = -1;
    bool bestInside = false;
    double bestGap = std::numeric_limits<double>::max();
    // Ranked by inside first, then gap, then rank: the order the faces are tried in changes nothing.
    const auto consider = [&](std::int32_t i) {
      const Candidate& candidate = candidates[static_cast<std::size_t>(i)];
      if (candidate.box.IsOut(p)) {
        return;
      }
      const gp_Pnt2d uv = candidate.surface->ValueOfUV(p, size * 1e-3);
      const double gap = candidate.surface->Gap();
      const bool ahead = best < 0 || gap < bestGap || (gap == bestGap && i < best);
      if (bestInside && !ahead) {
        return;
      }
      const BRepClass_FaceClassifier classifier(candidate.face, uv, size * 1e-2);
      const bool inside = classifier.State() != TopAbs_OUT;
      if ((inside && !bestInside) || (inside == bestInside && ahead)) {
        best = i;
        bestInside = inside;
        bestGap = gap;
      }
    };
    std::array<std::int32_t, 3> hints{};
    for (std::size_t c = 0; c < 3; ++c) {
      hints[c] = nodeFace[tri[c]];
      if (hints[c] >= 0 && std::find(hints.begin(), hints.begin() + static_cast<std::ptrdiff_t>(c), hints[c]) == hints.begin() + static_cast<std::ptrdiff_t>(c)) {
        consider(hints[c]);
      }
    }
    for (std::size_t i = 0; i < candidates.size(); ++i) {
      if (std::ranges::find(hints, static_cast<std::int32_t>(i)) == hints.end()) {
        consider(static_cast<std::int32_t>(i));
      }
    }
    mesh.boundaryFace[t] = best;
    if (best >= 0) {
      for (std::size_t c = 0; c < 3; ++c) {
        nodeFace[tri[c]] = best;
      }
    }
  }
}

struct Field {
  const char* name;
  const char* unit;
};
constexpr std::array<Field, 9> fields = {{{"displacement", "mm"},
                                          {"displacementX", "mm"},
                                          {"displacementY", "mm"},
                                          {"displacementZ", "mm"},
                                          {"vonMises", "Pa"},
                                          {"principal1", "Pa"},
                                          {"principal2", "Pa"},
                                          {"principal3", "Pa"},
                                          {"deformation", "mm"}}};
// The fields of a thermal study; heatFluxVector is not a scalar and is read apart.
constexpr std::array<Field, 6> thermalFields = {{{"temperature", "K"},
                                                 {"heatFlux", "W/m2"},
                                                 {"heatFluxX", "W/m2"},
                                                 {"heatFluxY", "W/m2"},
                                                 {"heatFluxZ", "W/m2"},
                                                 {"heatFluxVector", "W/m2"}}};

double thermalValue(const simulation::ThermalResults& results, std::size_t body, std::size_t node, const std::string& field) {
  if (field == "temperature") {
    return results.temperature[body][node];
  }
  // W/mm2 to W/m2.
  const Vec3& q = results.flux[body][node];
  if (field == "heatFlux") {
    return std::sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2]) * 1e6;
  }
  return q[static_cast<std::size_t>(field.back() - 'X')] * 1e6;
}

// The fields a thermal-structural study adds to those of statics.
constexpr std::array<Field, 2> coupledFields = {{{"temperature", "K"}, {"thermalStrain", "mm/mm"}}};

bool conducts(const Json& study) {
  return std::ranges::any_of(study["constraints"], [](const Json& c) { return c["type"] == "temperature" || c["type"] == "convection"; });
}

// The fields a study with contacts adds to those of statics; a node off the faces of every contact has
// no pressure and the state None.
constexpr std::array<Field, 2> contactFields = {{{"contactPressure", "Pa"}, {"contactStatus", ""}}};

double contactValue(const simulation::ContactResults& contact, std::size_t body, std::size_t node, const std::string& field) {
  if (field == "contactPressure") {
    return contact.pressure[body][node] * 1e6;
  }
  return static_cast<double>(contact.state[body][node]);
}

// The value of a field at a node; deformation is not a scalar and is read apart.
double fieldValue(const simulation::Results& results, std::size_t body, std::size_t node, const std::string& field) {
  const Vec3& u = results.displacement[body][node];
  const auto& s = results.stress[body][node];
  if (field == "displacement") {
    return std::sqrt(u[0] * u[0] + u[1] * u[1] + u[2] * u[2]);
  }
  if (field == "displacementX" || field == "displacementY" || field == "displacementZ") {
    return u[static_cast<std::size_t>(field.back() - 'X')];
  }
  if (field == "vonMises") {
    return simulation::vonMises(s) * 1e6;
  }
  const Vec3 p = simulation::principal(s);
  return p[static_cast<std::size_t>(field.back() - '1')] * 1e6;
}

}  // namespace

std::optional<Json> Session::callSimulation(const std::string& method, const Json& params) {
  if (method != "study.check" && method != "study.gluing" && method != "study.connections" && !method.starts_with("mesh.") && !method.starts_with("solve.") && !method.starts_with("results.")) {
    return std::nullopt;
  }
  for (auto it = studyCaches_.begin(); it != studyCaches_.end();) {
    const bool kept = documents_.contains(it->first.first) &&
                      std::ranges::any_of(document(it->first.first).studies(), [&](const Json& s) { return lowered(s["name"].get<std::string>()) == it->first.second; });
    if (!kept) {
      releaser_->release(std::move(it->second));
    }
    it = kept ? std::next(it) : studyCaches_.erase(it);
  }
  const auto doc = params.at("doc").get<std::uint32_t>();
  model::Document& part = document(doc);
  const std::string studyName = trimmedName(params.at("study").get<std::string>());

  const auto resolve = [&] {
    Resolved r;
    for (const Json& study : part.studies()) {
      if (lowered(study["name"].get<std::string>()) == lowered(studyName)) {
        r.study = study;
      }
    }
    if (r.study.is_null()) {
      throw ProtocolError("the part has no simulation study named \"" + studyName + "\"");
    }
    for (const char* list : {"constraints", "loads"}) {
      Json& items = r.study[list];
      items.erase(std::remove_if(items.begin(), items.end(), [](const Json& item) { return item.value("suppressed", false); }), items.end());
    }
    const Json& names = r.study["bodies"];
    std::vector<std::pair<const model::Body*, const model::Document*>> candidates;
    for (const model::Body& body : part.bodies()) {
      candidates.emplace_back(&body, &part);
    }
    ComponentBodies components = componentBodies(part, SessionParts(*this));
    r.placed = std::make_shared<std::vector<model::Body>>(std::move(components.bodies));
    r.componentSources = std::move(components.sources);
    for (std::size_t b = 0; b < r.placed->size(); ++b) {
      candidates.emplace_back(&(*r.placed)[b], components.owners[b]);
    }
    for (const auto& [candidate, owner] : candidates) {
      const model::Body& body = *candidate;
      const bool named = names.empty() || std::ranges::any_of(names, [&](const Json& n) { return n == body.name; });
      if (!named || body.facet) {
        continue;
      }
      TopTools_IndexedMapOfShape solids;
      TopExp::MapShapes(SimulationAccess::shape(body.solid), TopAbs_SOLID, solids);
      if (solids.Extent() == 0) {
        if (!names.empty()) {
          r.problems.push_back(body.name + " is not a solid: only solids are meshed");
        }
        continue;
      }
      r.bodies.push_back(&body);
      simulation::Material material;
      const std::string materialName = body.material.empty() ? std::string(model::simulationDefaultMaterial) : body.material;
      const Json* record = body.material.empty() ? model::libraryMaterial(materialName) : owner->findMaterial(body.material);
      if (record == nullptr) {
        r.problems.push_back(body.name + " has the material " + materialName + ", which the part does not know");
      } else {
        material.youngsModulus = record->value("youngsModulus", 0.0) / 1e6;
        material.poissonRatio = record->value("poissonRatio", 0.0);
        material.density = record->value("density", 0.0) * 1e-12;
        material.conductivity = record->value("thermalConductivity", 0.0) * 1e-3;
        material.expansion = record->value("thermalExpansion", 0.0);
        if (r.study["type"] == "modal" && !(material.density > 0)) {
          r.problems.push_back(body.name + " has the material " + materialName + ", which has no density: give it one to find the modes");
        }
        if (r.study["type"] == "thermalStructural" && !(material.expansion > 0)) {
          r.problems.push_back(body.name + " has the material " + materialName + ", which has no thermal expansion: give it one");
        }
        if ((r.study["type"] == "thermal" || (r.study["type"] == "thermalStructural" && conducts(r.study))) && !(material.conductivity > 0)) {
          r.problems.push_back(body.name + " has the material " + materialName + ", which has no thermal conductivity: give it one");
        }
      }
      r.materials.push_back(material);
      r.materialRecords.push_back(record == nullptr ? Json() : *record);
    }
    for (const Json& name : names) {
      if (std::ranges::none_of(candidates, [&](const auto& c) { return name == c.first->name; })) {
        r.problems.push_back("the study names a body the part does not have: " + name.get<std::string>());
      }
    }
    if (r.bodies.empty()) {
      r.problems.emplace_back("the study has no solid body to mesh");
    }
    const auto knownFace = [&](const std::string& face) {
      return std::ranges::any_of(r.bodies, [&](const model::Body* b) {
        return std::ranges::any_of(SimulationAccess::faceNames(b->solid), [&](const std::string& n) { return designates(n, face); });
      });
    };
    for (const char* list : {"constraints", "loads"}) {
      for (const Json& item : r.study[list]) {
        for (const Json& face : item.value("faces", Json::array())) {
          if (!knownFace(face.get<std::string>())) {
            r.problems.push_back(item["name"].get<std::string>() + " names a face that is gone: " + face.get<std::string>());
          }
        }
      }
    }
    for (const Json& contact : r.study.value("contacts", Json::array())) {
      for (const char* side : {"source", "target"}) {
        for (const Json& face : contact[side]) {
          if (!knownFace(face.get<std::string>())) {
            r.problems.push_back(contact["name"].get<std::string>() + " names a face that is gone: " + face.get<std::string>());
          }
        }
      }
    }
    for (const Json& region : r.study.contains("connections") ? r.study["connections"]["regions"] : Json::array()) {
      for (const char* side : {"contact", "target"}) {
        for (const Json& face : region.value(side, Json::array())) {
          if (!knownFace(face.get<std::string>())) {
            r.problems.push_back(region.value("name", std::string("A contact region")) + " names a face that is gone: " + face.get<std::string>());
          }
        }
      }
    }
    for (const Json& pair : r.study.contains("gluing") ? r.study["gluing"]["pairs"] : Json::array()) {
      for (const char* side : {"source", "target"}) {
        if (!knownFace(pair[side].get<std::string>())) {
          r.problems.push_back(pair["name"].get<std::string>() + " names a face that is gone: " + pair[side].get<std::string>());
        }
      }
    }
    for (const Json& item : r.study["constraints"]) {
      for (const Json& name : item.value("bodies", Json::array())) {
        if (std::ranges::none_of(r.bodies, [&](const model::Body* b) { return name == b->name; })) {
          r.problems.push_back(item["name"].get<std::string>() + " names a body the study does not mesh: " + name.get<std::string>());
        }
      }
    }
    // A modal study without constraints is solved free, its rigid modes first.
    if (r.study["type"] == "modal") {
      return r;
    }
    // A thermal study needs no load: two temperatures, or one and a convection, make a solution.
    if (r.study["type"] == "thermal") {
      for (const Json& load : r.study["loads"]) {
        for (const Json& name : load.value("bodies", Json::array())) {
          if (std::ranges::none_of(r.bodies, [&](const model::Body* b) { return name == b->name; })) {
            r.problems.push_back(load["name"].get<std::string>() + " names a body the study does not mesh: " + name.get<std::string>());
          }
        }
      }
      if (r.study["constraints"].empty()) {
        r.problems.emplace_back("the study has no constraint: give a face a Temperature or a Convection");
      }
      return r;
    }
    if (r.study["type"] == "thermalStructural") {
      for (const Json& load : r.study["loads"]) {
        for (const Json& name : load.value("bodies", Json::array())) {
          if (std::ranges::none_of(r.bodies, [&](const model::Body* b) { return name == b->name; })) {
            r.problems.push_back(load["name"].get<std::string>() + " names a body the study does not mesh: " + name.get<std::string>());
          }
        }
      }
      if (!conducts(r.study) && std::ranges::any_of(r.study["loads"], [](const Json& l) { return l["type"] == "heatFlux" || l["type"] == "heatGeneration"; })) {
        r.problems.emplace_back("the study's heat loads need a Temperature or a Convection on a face");
      }
    }
    if (std::ranges::all_of(r.study["constraints"], [](const Json& c) { return c["type"] == "temperature" || c["type"] == "convection"; })) {
      r.problems.emplace_back("the study has no constraint: hold the part with a Fixed constraint or another");
    }
    // A temperature is a load of a thermal-structural study.
    if (std::ranges::none_of(r.study["loads"], [](const Json& l) { return l["type"] != "heatFlux" && l["type"] != "heatGeneration"; }) && !conducts(r.study) &&
        std::ranges::none_of(r.study["constraints"], [](const Json& c) { return c["type"] == "enforcedDisplacement"; })) {
      r.problems.emplace_back("the study has no load");
    }
    return r;
  };

  const auto key = std::make_pair(doc, lowered(studyName));
  auto& slot = studyCaches_[key];
  if (!slot) {
    slot = std::make_shared<StudyCache>();
  }
  StudyCache& cache = *slot;

  // A body's share of the study's mesh settings: what its mesh is kept by, so that a control on one
  // body meshes that body again only.
  // Set below, once the contact regions can be read.
  std::function<const Json&(const Resolved&)> contactZones;
  const auto effectiveMesh = [&contactZones](const Resolved& r, const model::Body& body) {
    Json settings = r.study["mesh"];
    Json controls = Json::array();
    const auto& faceNames = SimulationAccess::faceNames(body.solid);
    std::optional<std::vector<std::string>> edgeNames;
    for (const Json& control : r.study["mesh"]["controls"]) {
      const bool face = control["type"] == "faceSize";
      if (!face && !edgeNames) {
        edgeNames = body.solid.edgeNames();
      }
      Json refs = Json::array();
      for (const Json& ref : control["refs"]) {
        const std::string name = ref.get<std::string>();
        if (face ? std::ranges::any_of(faceNames, [&](const std::string& f) { return designates(f, name); }) : std::ranges::find(*edgeNames, name) != edgeNames->end()) {
          refs.push_back(ref);
        }
      }
      if (!refs.empty()) {
        Json own = control;
        own["refs"] = std::move(refs);
        controls.push_back(std::move(own));
      }
    }
    settings["controls"] = std::move(controls);
    const double size = settings["size"].is_number() ? settings["size"].get<double>() : automaticSize(r, body);
    Json zones = Json::array();
    for (const Json& zone : contactZones(r)) {
      if (zone["size"].get<double>() < size && std::ranges::find(zone["bodies"], Json(body.name)) != zone["bodies"].end()) {
        zones.push_back(zone);
      }
    }
    if (!zones.empty()) {
      settings["contactZones"] = std::move(zones);
    }
    // The automatic size follows the box of every study body and the body's own: a body added or moved changes it.
    if (!settings["size"].is_number()) {
      settings["resolvedSize"] = size;
    }
    return settings;
  };

  const auto meshCurrent = [&](const Resolved& r) {
    if (cache.retry || cache.shapes.size() != r.bodies.size() || cache.settings.size() != r.bodies.size()) {
      return false;
    }
    const bool sameStudyMesh = cache.meshSettings == r.study["mesh"] && r.study["mesh"]["size"].is_number() && contactZones(r).empty();
    for (std::size_t b = 0; b < r.bodies.size(); ++b) {
      if (cache.bodies[b] != r.bodies[b]->name || (!sameStudyMesh && cache.settings[b] != effectiveMesh(r, *r.bodies[b]))) {
        return false;
      }
      const TopoDS_Shape& shape = SimulationAccess::shape(r.bodies[b]->solid);
      if (!cache.shapes[b].IsEqual(shape)) {
        // A component's body is placed anew at each call: the text tells whether it changed.
        std::ostringstream text;
        BRepTools::Write(shape, text, Standard_False, Standard_False, TopTools_FormatVersion_VERSION_1);
        if (b >= cache.breps.size() || cache.breps[b] != text.str()) {
          return false;
        }
      }
    }
    return true;
  };
  const auto coupledValue = [&](std::size_t body, std::size_t node, const std::string& field) {
    const double t = cache.temperature[body][node];
    return field == "temperature" ? t : cache.expansion[body] * (t - cache.referenceTemperature);
  };
  const auto resultKey = [&](const Resolved& r) { return Json{{"study", r.study}, {"materials", r.materialRecords}}; };

  const auto meshedFrom = [&](const Json& settings, const TopoDS_Shape& shape, const std::string& keptBrep, const std::vector<std::string>& faceNames, const Resolved& r,
                              const model::Body& body, const std::string& brep) {
    return faceNames == SimulationAccess::faceNames(body.solid) && (shape.IsEqual(SimulationAccess::shape(body.solid)) || keptBrep == brep) &&
           settings == effectiveMesh(r, body);
  };
  const auto sameMesh = [&](const SimulationKeptMesh& m, const Resolved& r, const model::Body& body, const std::string& brep) {
    return m.mesh && !m.transient && meshedFrom(m.settings, m.shape, m.brep, m.faceNames, r, body, brep);
  };
  // Another study of the part that meshed this body from the same solid and settings lends its mesh.
  const auto lentMesh = [&](const Resolved& r, const model::Body& body, const std::string& brep) {
    std::optional<SimulationKeptMesh> lent;
    for (const auto& [otherKey, other] : studyCaches_) {
      if (lent || otherKey.first != doc || !other || other.get() == &cache) {
        continue;
      }
      if (const auto it = other->kept.find(body.name); it != other->kept.end() && sameMesh(it->second, r, body, brep)) {
        lent = it->second;
      }
      for (std::size_t k = 0; !lent && !other->retry && k < other->bodies.size() && k < other->breps.size(); ++k) {
        if (other->bodies[k] == body.name) {
          if (other->meshes[k] && k < other->settings.size() && meshedFrom(other->settings[k], other->shapes[k], other->breps[k], other->faceNames[k], r, body, brep)) {
            lent = SimulationKeptMesh{other->shapes[k], other->settings[k], other->meshes[k], other->meshReport[k], other->faceNames[k], false, other->breps[k]};
          }
        }
      }
    }
    return lent;
  };
  const auto brepOf = [](const model::Body& body) {
    std::ostringstream text;
    BRepTools::Write(SimulationAccess::shape(body.solid), text, Standard_False, Standard_False, TopTools_FormatVersion_VERSION_1);
    return std::move(text).str();
  };

  // Meshes the bodies `wanted` (ranks in `r.bodies`) that have no kept mesh of the same shape and
  // settings, several mesher processes at a time, and keeps each mesh by body as it comes. Each body
  // done, kept ones included, sends one progress frame naming it, with what `extraOf` adds; it runs on
  // this thread while the meshers go on.
  const auto meshBodies = [&](const Resolved& r, const std::vector<std::size_t>& wanted, const BodyExtra& extraOf) {
    struct Job {
      std::size_t body = 0;
      int faces = 0;
      double size = 0.0;
      bool written = false;
      std::string brep;
      Json settings;
      simulation::MeshRequest request;
      simulation::MeshOutcome outcome;
    };
    static std::atomic<std::uint64_t> runs{0};
    struct Scratch {
      std::filesystem::path dir;
      Scratch(const Scratch&) = delete;
      Scratch& operator=(const Scratch&) = delete;
      Scratch(Scratch&&) = delete;
      Scratch& operator=(Scratch&&) = delete;
      // A folder of its own, made new: one left by a dead engine of the same number, or an engine of
      // another container sharing the temporary folder, is neither reused nor removed.
      Scratch() {
        const std::filesystem::path temp = std::filesystem::temp_directory_path();
        for (;;) {
          dir = temp / ("monge3d-mesh-" + std::to_string(::getpid()) + "-" + std::to_string(runs.fetch_add(1)));
          if (std::filesystem::create_directory(dir)) {
            return;
          }
        }
      }
      ~Scratch() {
        std::error_code ignored;
        std::filesystem::remove_all(dir, ignored);
      }
    } held;
    const std::filesystem::path& scratch = held.dir;
    const double elementSize = r.study["mesh"]["size"].is_number() ? r.study["mesh"]["size"].get<double>() : automaticSize(r);
    const model::simulation::MeshSizing sizing = model::simulation::sizingOf(r.study["mesh"], elementSize);
    const unsigned timeout = [] {
      const char* given = std::getenv("MONGE3D_MESH_TIMEOUT");
      return given != nullptr && std::atoi(given) > 0 ? static_cast<unsigned>(std::atoi(given)) : 300U;
    }();
    std::vector<Job> jobs;
    std::vector<std::size_t> reused;
    for (const std::size_t b : wanted) {
      const model::Body& body = *r.bodies[b];
      cache.cleared.erase(body.name);
      const TopoDS_Shape& shape = SimulationAccess::shape(body.solid);
      std::ostringstream text;
      BRepTools::Write(shape, text, Standard_False, Standard_False, TopTools_FormatVersion_VERSION_1);
      std::string brep = std::move(text).str();
      if (const auto it = cache.kept.find(body.name); it != cache.kept.end() && sameMesh(it->second, r, body, brep)) {
        it->second.shape = shape;
        reused.push_back(b);
        continue;
      }
      cache.kept.erase(body.name);
      if (std::optional<SimulationKeptMesh> lent = lentMesh(r, body, brep)) {
        lent->shape = shape;
        cache.kept[body.name] = std::move(*lent);
        continue;
      }
      const auto& faceNames = SimulationAccess::faceNames(body.solid);
      Job& job = jobs.emplace_back();
      job.body = b;
      job.brep = std::move(brep);
      job.settings = effectiveMesh(r, body);
      job.size = r.study["mesh"]["size"].is_number() ? elementSize : job.settings["resolvedSize"].get<double>();
      const model::simulation::MeshSizing own = model::simulation::sizingOf(r.study["mesh"], job.size);
      job.request.size = job.size;
      if (!r.study["mesh"]["size"].is_number()) {
        GProp_GProps volume;
        GProp_GProps area;
        BRepGProp::VolumeProperties(shape, volume);
        BRepGProp::SurfaceProperties(shape, area);
        if (volume.Mass() > 0 && area.Mass() > 0) {
          // Tried where the body's own size fails, when smaller (decision 422).
          job.request.thinSize = std::max(0.1 * elementSize, volume.Mass() / area.Mass());
        }
      }
      job.request.curvature = sizing.curvature;
      job.request.elementsPerEdge = sizing.elementsPerEdge;
      job.request.grading = sizing.grading;
      job.request.minSize = own.minSize;
      job.request.healTolerance = model::simulation::minSizeFactor * job.size;
      job.request.timeoutSeconds = timeout;
      TopTools_IndexedMapOfShape faces;
      TopExp::MapShapes(shape, TopAbs_FACE, faces);
      job.faces = faces.Extent();
      TopTools_IndexedMapOfShape edges;
      TopExp::MapShapes(shape, TopAbs_EDGE, edges);
      const std::vector<std::string> edgeNames = body.solid.edgeNames();
      for (const Json& control : job.settings["controls"]) {
        const double h = control["size"].get<double>();
        for (const Json& ref : control["refs"]) {
          const std::string name = ref.get<std::string>();
          if (control["type"] == "faceSize") {
            for (std::size_t f = 0; f < faceNames.size() && static_cast<int>(f) < faces.Extent(); ++f) {
              if (designates(faceNames[f], name)) {
                sampleFace(TopoDS::Face(faces(static_cast<int>(f) + 1)), h, job.request.restrictions);
              }
            }
          } else {
            for (std::size_t e = 0; e < edgeNames.size() && static_cast<int>(e) < edges.Extent(); ++e) {
              if (edgeNames[e] == name) {
                sampleEdge(TopoDS::Edge(edges(static_cast<int>(e) + 1)), h, job.request.restrictions);
              }
            }
          }
        }
      }
      for (const Json& zone : job.settings.value("contactZones", Json::array())) {
        model::simulation::ContactZone z{.from = zone["from"].get<std::array<double, 3>>(), .to = zone["to"].get<std::array<double, 3>>(), .radius = zone["radius"].get<double>(), .size = std::max(zone["size"].get<double>(), own.minSize)};
        const std::vector<std::array<double, 4>> points = model::simulation::zonePoints(z, 20000);
        job.request.restrictions.insert(job.request.restrictions.end(), points.begin(), points.end());
      }
      const std::set<std::string> named = referencedFaces(r.study, job.settings);
      for (std::size_t f = 0; f < faceNames.size() && static_cast<int>(f) < faces.Extent(); ++f) {
        if (std::ranges::any_of(named, [&](const std::string& name) { return designates(faceNames[f], name); })) {
          job.request.keepFaces.push_back(static_cast<int>(f) + 1);
        }
      }
      // UTF-8, which the geometry library writes to on Windows as the mesher reads it.
      const std::u8string brepPath = (scratch / ("body-" + std::to_string(b) + ".brep")).u8string();
      job.request.brepPath.assign(brepPath.begin(), brepPath.end());
      // The text already written to compare kept meshes: the mesher reads the geometry, not display triangles.
      {
        std::ofstream file(std::filesystem::path(brepPath), std::ios::binary);
        file << job.brep;
        job.written = static_cast<bool>(file.flush());
      }
      if (!job.written) {
        job.outcome.error = "the solid could not be written for the mesher in " + scratch.string();
        job.outcome.transient = true;
      }
    }
    const std::size_t total = wanted.size();
    const std::size_t before = total - jobs.size();
    std::set<std::size_t> running;
    const auto underWay = [&] {
      Json names = Json::array();
      for (const std::size_t j : running) {
        names.push_back(r.bodies[jobs[j].body]->name);
      }
      return names;
    };
    const auto bodyDone = [&](std::size_t b, const SimulationKeptMesh& kept, std::size_t done, bool taken) {
      Json extra = extraOf ? extraOf(b, kept) : Json::object();
      extra["body"] = r.bodies[b]->name;
      extra["meshing"] = underWay();
      if (taken) {
        extra["kept"] = true;
      }
      if (kept.report.contains("error")) {
        extra["error"] = kept.report["error"];
      }
      progress("meshing", done, total, extra, true);
    };
    for (std::size_t k = 0; k < reused.size(); ++k) {
      bodyDone(reused[k], cache.kept.at(r.bodies[reused[k]]->name), k + 1, true);
    }
    progress("meshing", before, total, Json{{"meshing", Json::array()}});
    // The heaviest first, so that the last to finish is a light one.
    std::vector<std::size_t> order(jobs.size());
    for (std::size_t j = 0; j < order.size(); ++j) {
      order[j] = j;
    }
    std::ranges::stable_sort(order, [&](std::size_t x, std::size_t y) { return jobs[x].faces > jobs[y].faces; });
    struct Stopped : std::exception {};
    std::atomic<bool> stop{false};
    std::mutex lock;
    std::condition_variable finished;
    std::vector<std::size_t> ready;
    std::vector<std::thread> threads;
    threads.reserve(jobs.size());
    // Declared after `threads`: it stops and joins them before they are destroyed, a throw included.
    struct Joiner {
      std::vector<std::thread>& threads;
      std::atomic<bool>& stop;
      Joiner(const Joiner&) = delete;
      Joiner& operator=(const Joiner&) = delete;
      Joiner(Joiner&&) = delete;
      Joiner& operator=(Joiner&&) = delete;
      Joiner(std::vector<std::thread>& t, std::atomic<bool>& s) : threads(t), stop(s) {}
      ~Joiner() {
        stop.store(true);
        for (std::thread& thread : threads) {
          thread.join();
        }
      }
    } joiner(threads, stop);
    const std::size_t width = std::max<std::size_t>(1, kernel::detail::workerThreads());
    std::size_t started = 0;
    std::size_t collected = 0;
    while (collected < jobs.size()) {
      const std::size_t launched = started;
      while (started < jobs.size() && started - collected < width && (started == collected || simulation::roomForMesher(started - collected))) {
        const std::size_t index = order[started++];
        running.insert(index);
        Job& job = jobs[index];
        threads.emplace_back([&job, &stop, &lock, &finished, &ready, index] {
          if (job.written) {
            try {
              job.outcome = simulation::meshSolid(job.request, [&stop] {
                if (stop.load()) {
                  throw Stopped{};
                }
              });
            } catch (const Stopped&) {
              job.outcome = simulation::MeshOutcome{};
              job.outcome.error = "meshing was stopped";
              job.outcome.transient = true;
            } catch (const std::exception& error) {
              job.outcome = simulation::MeshOutcome{};
              job.outcome.error = error.what();
              job.outcome.transient = true;
            }
          }
          {
            const std::scoped_lock done(lock);
            ready.push_back(index);
          }
          finished.notify_one();
        });
      }
      if (started != launched) {
        progress("meshing", before + collected, total, Json{{"meshing", underWay()}}, true);
      }
      std::vector<std::size_t> come;
      {
        std::unique_lock waiting(lock);
        finished.wait_for(waiting, std::chrono::milliseconds(20), [&] { return !ready.empty(); });
        come.swap(ready);
      }
      kernel::interruption::check();
      for (const std::size_t j : come) {
        Job& job = jobs[j];
        const model::Body& body = *r.bodies[job.body];
        const TopoDS_Shape& shape = SimulationAccess::shape(body.solid);
        SimulationKeptMesh kept{shape, std::move(job.settings), std::move(job.outcome.mesh), Json(), SimulationAccess::faceNames(body.solid), job.outcome.transient, std::move(job.brep)};
        GProp_GProps props;
        BRepGProp::VolumeProperties(shape, props);
        Json report = {{"body", body.name}, {"size", job.size}, {"seconds", job.outcome.seconds}};
        if (kept.mesh) {
          assignFaces(*kept.mesh, shape, job.size);
          report["nodes"] = kept.mesh->nodes.size();
          report["elements"] = kept.mesh->tets.size();
          report["volume"] = job.outcome.quality.volume;
          report["bodyVolume"] = props.Mass();
          report["quality"] = {{"aspectMax", job.outcome.quality.aspectMax}, {"aspectMean", job.outcome.quality.aspectMean}, {"poor", job.outcome.quality.poor},
                               {"jacobianMin", job.outcome.quality.jacobianMin}, {"straightened", job.outcome.quality.straightened}};
          TopTools_IndexedMapOfShape faces;
          TopExp::MapShapes(shape, TopAbs_FACE, faces);
          const bool curved = [&] {
            for (int f = 1; f <= faces.Extent(); ++f) {
              if (BRepAdaptor_Surface(TopoDS::Face(faces(f))).GetType() != GeomAbs_Plane) {
                return true;
              }
            }
            return false;
          }();
          if (curved && job.outcome.quality.straightMidNodes) {
            report["warning"] = "this mesher puts the mid-nodes on the chords: curved faces are followed by the element corners only";
          }
          if (!job.outcome.recovery.empty()) {
            report["recovery"] = job.outcome.recovery;
          }
          // Each face the study names keeps its area in the mesh, a healed or finer try included.
          Json areas = Json::array();
          std::vector<std::string> off;
          for (const int f : job.request.keepFaces) {
            GProp_GProps props;
            BRepGProp::SurfaceProperties(faces(f), props);
            const double meshed = meshFaceArea(*kept.mesh, f - 1);
            const std::string& faceName = SimulationAccess::faceNames(body.solid)[static_cast<std::size_t>(f) - 1];
            areas.push_back({{"face", faceName}, {"area", props.Mass()}, {"meshArea", meshed}});
            if (meshed <= 0 || (!job.outcome.quality.straightMidNodes && std::abs(meshed - props.Mass()) > faceAreaTolerance * props.Mass())) {
              off.push_back(faceName + " (" + std::to_string(static_cast<long long>(std::lround(100 * (meshed - props.Mass()) / props.Mass()))) + " %)");
            }
          }
          report["faceAreas"] = std::move(areas);
          std::string warning = job.outcome.recovery;
          if (!off.empty()) {
            std::string list;
            for (const std::string& o : off) {
              list += (list.empty() ? "" : ", ") + o;
            }
            warning += (warning.empty() ? "" : "; ") + std::string("the mesh does not cover the area of ") + list;
          }
          if (!warning.empty()) {
            report["warning"] = report.contains("warning") ? report["warning"].get<std::string>() + "; " + warning : warning;
          }
        } else {
          report["error"] = body.name + " could not be meshed: " + job.outcome.error;
        }
        kept.report = std::move(report);
        running.erase(j);
        ++collected;
        bodyDone(job.body, cache.kept[body.name] = std::move(kept), before + collected, false);
      }
    }
  };

  // The surface: every boundary node of each body once, and the parabolic triangles cut in four, by face.
  const auto surfaceOf = [](const std::vector<SimulationSurfacePart>& parts, std::vector<std::vector<std::uint32_t>>* surfaceNodes) {
    Json positions = Json::array();
    Json triangles = Json::array();
    Json edgesOut = Json::array();
    Json bodiesOut = Json::array();
    Json facesOut = Json::array();
    std::size_t vertexBase = 0;
    std::size_t triangleCount = 0;
    for (const SimulationSurfacePart& part : parts) {
      std::vector<std::uint32_t> nodes;
      std::map<std::uint32_t, std::uint32_t> vertexOf;
      const std::size_t firstTriangle = triangleCount;
      if (part.mesh != nullptr && *part.mesh) {
        const simulation::TetMesh& mesh = **part.mesh;
        std::vector<std::size_t> order(mesh.boundary.size());
        for (std::size_t t = 0; t < order.size(); ++t) {
          order[t] = t;
        }
        std::ranges::stable_sort(order, [&](std::size_t x, std::size_t y) { return mesh.boundaryFace[x] < mesh.boundaryFace[y]; });
        const auto vertex = [&](std::uint32_t node) {
          const auto [it, added] = vertexOf.emplace(node, static_cast<std::uint32_t>(vertexBase + nodes.size()));
          if (added) {
            nodes.push_back(node);
            for (const double c : mesh.nodes[node]) {
              positions.push_back(c);
            }
          }
          return it->second;
        };
        std::set<std::pair<std::uint32_t, std::uint32_t>> drawn;
        for (std::size_t k = 0; k < order.size();) {
          const std::int32_t face = mesh.boundaryFace[order[k]];
          const std::size_t faceFirst = triangleCount;
          for (; k < order.size() && mesh.boundaryFace[order[k]] == face; ++k) {
            const simulation::Tri& tri = mesh.boundary[order[k]];
            std::array<std::uint32_t, 6> v{};
            for (std::size_t c = 0; c < 6; ++c) {
              v[c] = vertex(tri[c]);
            }
            for (const auto& [x, y, z] : std::array<std::array<std::size_t, 3>, 4>{{{0, 3, 5}, {3, 1, 4}, {5, 4, 2}, {3, 4, 5}}}) {
              triangles.push_back(v[x]);
              triangles.push_back(v[y]);
              triangles.push_back(v[z]);
              ++triangleCount;
            }
            for (const auto& [x, y] : std::array<std::array<std::size_t, 2>, 6>{{{0, 3}, {3, 1}, {1, 4}, {4, 2}, {2, 5}, {5, 0}}}) {
              if (drawn.emplace(std::min(v[x], v[y]), std::max(v[x], v[y])).second) {
                edgesOut.push_back(v[x]);
                edgesOut.push_back(v[y]);
              }
            }
          }
          const auto rank = static_cast<std::size_t>(face);
          facesOut.push_back({{"body", part.body},
                              {"face", face >= 0 && rank < (*part.faceNames).size() ? Json((*part.faceNames)[rank]) : Json()},
                              {"firstTriangle", faceFirst},
                              {"triangleCount", triangleCount - faceFirst}});
        }
      }
      bodiesOut.push_back({{"body", part.body},
                           {"firstVertex", vertexBase},
                           {"vertexCount", nodes.size()},
                           {"firstTriangle", firstTriangle},
                           {"triangleCount", triangleCount - firstTriangle}});
      vertexBase += nodes.size();
      if (surfaceNodes != nullptr) {
        surfaceNodes->push_back(std::move(nodes));
      }
    }
    return Json{{"positions", std::move(positions)}, {"triangles", std::move(triangles)}, {"edges", std::move(edgesOut)}, {"bodies", std::move(bodiesOut)}, {"faces", std::move(facesOut)}};
  };

  // Stopped part way, the bodies already meshed stay kept and the rest is undone: the next call meshes again.
  struct Undone {
    StudyCache& cache;
    bool done = false;
    Undone(const Undone&) = delete;
    Undone& operator=(const Undone&) = delete;
    Undone(Undone&&) = delete;
    Undone& operator=(Undone&&) = delete;
    explicit Undone(StudyCache& c) : cache(c) {}
    ~Undone() {
      if (!done) {
        reset(cache);
      }
    }
    // The meshes of the study made whole go back among the kept ones, to be taken again by the bodies
    // whose shape and settings have not changed.
    static void reset(StudyCache& target) {
      auto kept = std::move(target.kept);
      for (std::size_t b = 0; b < target.meshes.size() && b < target.breps.size() && b < target.settings.size(); ++b) {
        if (target.meshes[b] && !kept.contains(target.bodies[b])) {
          kept[target.bodies[b]] = {target.shapes[b], std::move(target.settings[b]), std::move(target.meshes[b]), std::move(target.meshReport[b]),
                                    std::move(target.faceNames[b]), false, std::move(target.breps[b])};
        }
      }
      auto cleared = std::move(target.cleared);
      target = StudyCache{};
      target.kept = std::move(kept);
      target.cleared = std::move(cleared);
    }
  };

  const auto meshAll = [&](const Resolved& r, const BodyExtra& extraOf = {}) {
    if (meshCurrent(r)) {
      cache.meshSettings = r.study["mesh"];
      return;
    }
    Undone undone(cache);
    Undone::reset(cache);
    cache.meshSettings = r.study["mesh"];
    std::vector<std::size_t> all(r.bodies.size());
    for (std::size_t b = 0; b < all.size(); ++b) {
      all[b] = b;
    }
    meshBodies(r, all, extraOf);
    for (const model::Body* body : r.bodies) {
      SimulationKeptMesh& kept = cache.kept.at(body->name);
      cache.bodies.push_back(body->name);
      cache.shapes.push_back(kept.shape);
      cache.faceNames.push_back(kept.faceNames);
      cache.breps.push_back(std::move(kept.brep));
      cache.settings.push_back(std::move(kept.settings));
      cache.retry = cache.retry || (!kept.mesh && kept.transient);
      cache.meshes.push_back(std::move(kept.mesh));
      cache.meshReport.push_back(std::move(kept.report));
    }
    cache.kept.clear();
    std::vector<SimulationSurfacePart> parts;
    for (std::size_t b = 0; b < cache.bodies.size(); ++b) {
      parts.push_back({cache.bodies[b], &cache.meshes[b], &cache.faceNames[b]});
    }
    cache.surface = surfaceOf(parts, &cache.surfaceNodes);
    undone.done = true;
  };

  const auto meshState = [&] {
    Json failed = Json::array();
    for (const Json& report : cache.meshReport) {
      if (report.contains("error")) {
        failed.push_back({{"body", report["body"]}, {"message", report["error"]}});
      }
    }
    return Json{{"bodies", cache.meshReport}, {"failed", std::move(failed)}};
  };

  const auto triangles = [&](const Resolved& r, const Json& faceNames) {
    simulation::Triangles found;
    std::set<std::int32_t> ranks;
    for (std::size_t b = 0; b < r.bodies.size(); ++b) {
      const simulation::TetMesh& mesh = *cache.meshes[b];
      ranks.clear();
      for (std::size_t f = 0; f < cache.faceNames[b].size(); ++f) {
        if (std::ranges::any_of(faceNames, [&](const Json& n) { return designates(cache.faceNames[b][f], n.get<std::string>()); })) {
          ranks.insert(static_cast<std::int32_t>(f));
        }
      }
      for (std::size_t t = 0; t < mesh.boundary.size(); ++t) {
        if (ranks.contains(mesh.boundaryFace[t])) {
          found.emplace_back(static_cast<std::uint32_t>(b), static_cast<std::uint32_t>(t));
        }
      }
    }
    return found;
  };

  // Each solid of the study's bodies apart, with its face names, its body, its rank in it (0 when the body is
  // one solid), and each face's solid and area: the solids of one body touch as different bodies do.
  struct Solids {
    std::vector<TopoDS_Shape> shapes;
    std::vector<std::vector<std::string>> names;
    std::vector<std::string> body;
    std::vector<int> piece;
    std::map<std::string, std::size_t> solidOf;
    std::map<std::string, double> area;
  };
  const auto solidsOf = [](const Resolved& r) {
    Solids out;
    for (const model::Body* body : r.bodies) {
      const TopoDS_Shape& shape = SimulationAccess::shape(body->solid);
      const std::vector<std::string>& faceNames = SimulationAccess::faceNames(body->solid);
      TopTools_IndexedMapOfShape bodyFaces;
      TopExp::MapShapes(shape, TopAbs_FACE, bodyFaces);
      TopTools_IndexedMapOfShape solids;
      TopExp::MapShapes(shape, TopAbs_SOLID, solids);
      for (int k = 1; k <= solids.Extent(); ++k) {
        TopTools_IndexedMapOfShape faces;
        TopExp::MapShapes(solids(k), TopAbs_FACE, faces);
        std::vector<std::string> solidNames;
        for (int f = 1; f <= faces.Extent(); ++f) {
          const int rank = bodyFaces.FindIndex(faces(f));
          if (rank < 1 || static_cast<std::size_t>(rank) > faceNames.size()) {
            break;
          }
          const std::string& name = faceNames[static_cast<std::size_t>(rank) - 1];
          solidNames.push_back(name);
          out.solidOf.try_emplace(name, out.shapes.size());
          GProp_GProps props;
          BRepGProp::SurfaceProperties(faces(f), props);
          out.area.try_emplace(name, props.Mass());
        }
        out.shapes.push_back(solids(k));
        out.names.push_back(std::move(solidNames));
        out.body.push_back(body->name);
        out.piece.push_back(solids.Extent() > 1 ? k : 0);
      }
    }
    return out;
  };
  const auto facePairs = [](const Solids& s, double distance) {
    std::vector<std::pair<std::string, std::string>> pairs;
    for (const auto& pair : simulation_glue::touchingFaces(s.shapes, s.names, distance, kernel::detail::workerThreads())) {
      // A face shared by two solids of one compound is meshed once, already joined.
      if (pair.source != pair.target) {
        pairs.emplace_back(pair.source, pair.target);
      }
    }
    return pairs;
  };
  // The faces of different bodies touching within `distance`, as face pairs of a study.
  const auto touchingPairs = [&](const Resolved& r, double distance) {
    Json pairs = Json::array();
    for (const auto& [source, target] : facePairs(solidsOf(r), distance)) {
      pairs.push_back({{"name", "Face Pair " + std::to_string(pairs.size() + 1)}, {"source", source}, {"target", target}});
    }
    return pairs;
  };
  // The contact regions of the study: one per pair of touching solids, its face pairs found within the
  // tolerance, with the overrides of `connections`, then the regions given by faces. A study saved before
  // `connections` is read through its `gluing`, `unglued` and `contacts`.
  const auto regionsOf = [&](const Resolved& r) {
    const Solids s = solidsOf(r);
    const bool current = r.study.contains("connections");
    const Json connections = current ? r.study["connections"] : Json::object();
    const bool listed = !current && r.study.contains("gluing");
    const double distance = current ? connections.value("searchDistance", defaultSearchDistance) : listed ? r.study["gluing"]["searchDistance"].get<double>() : defaultSearchDistance;
    std::vector<std::pair<std::string, std::string>> found;
    if (listed) {
      for (const Json& pair : r.study["gluing"]["pairs"]) {
        found.emplace_back(pair["source"].get<std::string>(), pair["target"].get<std::string>());
      }
    } else {
      found = facePairs(s, distance);
    }
    const auto label = [&](std::size_t i) { return s.piece[i] > 0 ? s.body[i] + "#" + std::to_string(s.piece[i]) : s.body[i]; };
    const auto side = [&](const Json& faces) {
      Json bodies = Json::array();
      double area = 0;
      std::set<std::size_t> seen;
      for (const Json& face : faces) {
        const std::string name = face.get<std::string>();
        if (const auto at = s.area.find(name); at != s.area.end()) {
          area += at->second;
        }
        if (const auto at = s.solidOf.find(name); at != s.solidOf.end() && seen.insert(at->second).second) {
          bodies.push_back({{"body", s.body[at->second]}, {"piece", s.piece[at->second]}});
        }
      }
      return Json{{"faces", faces}, {"bodies", std::move(bodies)}, {"area", area}};
    };
    std::vector<std::pair<std::size_t, std::size_t>> keys;
    std::map<std::pair<std::size_t, std::size_t>, std::size_t> index;
    std::vector<Json> grouped;
    for (auto [a, b] : found) {
      auto ia = s.solidOf.find(a);
      auto ib = s.solidOf.find(b);
      if (ia == s.solidOf.end() || ib == s.solidOf.end() || ia->second == ib->second) {
        continue;
      }
      if (ia->second > ib->second) {
        std::swap(a, b);
        std::swap(ia, ib);
      }
      const auto [at, made] = index.try_emplace({ia->second, ib->second}, keys.size());
      if (made) {
        keys.emplace_back(ia->second, ib->second);
        grouped.push_back(Json::array());
      }
      grouped[at->second].push_back(Json::array({a, b}));
    }
    const Json entries = connections.value("regions", Json::array());
    const Json unglued = current ? Json::array() : r.study.value("unglued", Json::array());
    Json regions = Json::array();
    for (std::size_t k = 0; k < keys.size(); ++k) {
      const std::string la = label(keys[k].first);
      const std::string lb = label(keys[k].second);
      Json contact = Json::array();
      Json target = Json::array();
      for (const Json& pair : grouped[k]) {
        if (std::ranges::find(contact, pair[0]) == contact.end()) {
          contact.push_back(pair[0]);
        }
        if (std::ranges::find(target, pair[1]) == target.end()) {
          target.push_back(pair[1]);
        }
      }
      Json region = {{"id", std::string("auto:").append(la).append("|").append(lb)}, {"key", Json::array({la, lb})}, {"scope", "automatic"}, {"type", "bonded"}, {"name", ""}, {"suppressed", false}, {"flipped", false}, {"searchDistance", distance}, {"pairs", grouped[k]}};
      for (const Json& entry : entries) {
        if (entry.contains("bodies") && ((entry["bodies"][0] == la && entry["bodies"][1] == lb) || (entry["bodies"][0] == lb && entry["bodies"][1] == la))) {
          region["type"] = entry["type"];
          region["name"] = entry.value("name", "");
          region["suppressed"] = entry.value("suppressed", false);
          region["flipped"] = entry.value("flipped", false);
        }
      }
      if (std::ranges::any_of(grouped[k], [&](const Json& pair) {
            return std::ranges::any_of(unglued, [&](const Json& u) { return (u["source"] == pair[0] && u["target"] == pair[1]) || (u["source"] == pair[1] && u["target"] == pair[0]); });
          })) {
        region["suppressed"] = true;
      }
      const bool flipped = region["flipped"].get<bool>();
      region["contact"] = side(flipped ? target : contact);
      region["target"] = side(flipped ? contact : target);
      regions.push_back(std::move(region));
    }
    std::size_t manual = 0;
    const auto given = [&](const Json& name, const Json& type, bool suppressed, const Json& contact, const Json& target, const Json& radius) {
      regions.push_back({{"id", "manual:" + std::to_string(++manual)}, {"scope", "manual"}, {"type", type}, {"name", name}, {"suppressed", suppressed}, {"flipped", false}, {"searchDistance", radius}, {"contact", side(contact)}, {"target", side(target)}});
    };
    for (const Json& entry : entries) {
      if (!entry.contains("bodies")) {
        given(entry.value("name", ""), entry["type"], entry.value("suppressed", false), entry["contact"], entry["target"], entry.value("searchDistance", Json(distance)));
      }
    }
    if (!current) {
      for (const Json& contact : r.study.value("contacts", Json::array())) {
        given(contact["name"], "frictionless", false, contact["source"], contact["target"], contact["searchDistance"]);
      }
    }
    return Json{{"searchDistance", distance}, {"regions", std::move(regions)}};
  };
  // A region not renamed is named by its type and its bodies in the solver's messages.
  // A frictionless region whose faces touch at a point or along a line gets a zone round the touch,
  // sized from Hertz's patch under the sum of the applied forces (decision 449); conforming faces none.
  contactZones = [&](const Resolved& r) -> const Json& {
    if (r.zones) {
      return *r.zones;
    }
    r.zones = Json::array();
    const std::string text = r.study.value("connections", Json::object()).dump();
    if (text.find("frictionless") == std::string::npos && r.study.value("contacts", Json::array()).empty()) {
      return *r.zones;
    }
    const Solids solids = solidsOf(r);
    double force = 0;
    for (const Json& item : r.study.value("loads", Json::array())) {
      const std::string type = item.value("type", "");
      if (type == "force" && item.value("mode", "") == "components") {
        force += std::hypot(item["components"][0].get<double>(), item["components"][1].get<double>(), item["components"][2].get<double>());
      } else if (type == "force") {
        force += std::abs(item.value("magnitude", 0.0));
      } else if (type == "pressure") {
        for (const Json& face : item.value("faces", Json::array())) {
          if (const auto at = solids.area.find(face.get<std::string>()); at != solids.area.end()) {
            force += std::abs(item["pressure"].get<double>()) / 1e6 * at->second;
          }
        }
      }
    }
    if (!(force > 0)) {
      return *r.zones;
    }
    struct Side {
      TopoDS_Compound faces;
      std::vector<TopoDS_Face> list;
      const simulation::Material* material = nullptr;
      std::string body;
    };
    const auto sideOf = [&](const Json& side) {
      Side out;
      BRep_Builder builder;
      builder.MakeCompound(out.faces);
      for (std::size_t b = 0; b < r.bodies.size(); ++b) {
        const auto& faceNames = SimulationAccess::faceNames(r.bodies[b]->solid);
        TopTools_IndexedMapOfShape faces;
        TopExp::MapShapes(SimulationAccess::shape(r.bodies[b]->solid), TopAbs_FACE, faces);
        for (std::size_t f = 0; f < faceNames.size() && static_cast<int>(f) < faces.Extent(); ++f) {
          if (std::ranges::any_of(side["faces"], [&](const Json& name) { return designates(faceNames[f], name.get<std::string>()); })) {
            out.list.push_back(TopoDS::Face(faces(static_cast<int>(f) + 1)));
            builder.Add(out.faces, out.list.back());
            if (out.material == nullptr) {
              out.material = &r.materials[b];
              out.body = r.bodies[b]->name;
            }
          }
        }
      }
      return out;
    };
    // The curvature tensor of the face of `side` nearest `p`, positive where it bulges out of its body.
    const auto curvatureAt = [](const Side& side, const gp_Pnt& p, gp_Dir& normal) {
      std::array<std::array<double, 3>, 3> k{};
      double best = std::numeric_limits<double>::max();
      for (const TopoDS_Face& face : side.list) {
        ShapeAnalysis_Surface analysis(BRep_Tool::Surface(face));
        const gp_Pnt2d uv = analysis.ValueOfUV(p, Precision::Confusion());
        if (analysis.Gap() >= best) {
          continue;
        }
        const BRepAdaptor_Surface adaptor(face, false);
        BRepLProp_SLProps props(adaptor, uv.X(), uv.Y(), 2, Precision::Confusion());
        // At a pole, where a sphere touches a plane, the normal is undefined: read just beside it.
        double u0 = 0, u1 = 0, v0 = 0, v1 = 0;
        BRepTools::UVBounds(face, u0, u1, v0, v1);
        for (const double t : {1e-6, 1e-4, 1e-2}) {
          if (props.IsNormalDefined() && props.IsCurvatureDefined()) {
            break;
          }
          props.SetParameters(uv.X() + t * ((u0 + u1) / 2 - uv.X()), uv.Y() + t * ((v0 + v1) / 2 - uv.Y()));
        }
        if (!props.IsNormalDefined() || !props.IsCurvatureDefined()) {
          continue;
        }
        best = analysis.Gap();
        // The library's curvature is positive towards its normal; the face's outward normal is that one unless reversed.
        const bool reversed = face.Orientation() == TopAbs_REVERSED;
        const double sense = reversed ? 1.0 : -1.0;
        normal = reversed ? props.Normal().Reversed() : props.Normal();
        gp_Dir d1;
        gp_Dir d2;
        if (props.IsUmbilic()) {
          d1 = gp_Dir(normal.XYZ().Crossed(std::abs(normal.X()) < 0.9 ? gp::DX().XYZ() : gp::DY().XYZ()));
          d2 = normal.Crossed(d1);
        } else {
          props.CurvatureDirections(d1, d2);
        }
        k = {};
        for (const auto& [kappa, d] : {std::pair{sense * props.MaxCurvature(), d1}, std::pair{sense * props.MinCurvature(), d2}}) {
          for (int i = 0; i < 3; ++i) {
            for (int j = 0; j < 3; ++j) {
              k[i][j] += kappa * d.Coord(i + 1) * d.Coord(j + 1);
            }
          }
        }
      }
      return k;
    };
    const Json regions = regionsOf(r)["regions"];
    for (const Json& region : regions) {
      if (region["suppressed"].get<bool>() || region["type"] != "frictionless") {
        continue;
      }
      const Side a = sideOf(region["contact"]);
      const Side b = sideOf(region["target"]);
      if (a.list.empty() || b.list.empty()) {
        continue;
      }
      BRepExtrema_DistShapeShape distance(a.faces, b.faces);
      if (!distance.IsDone() || distance.NbSolution() < 1 || distance.Value() > region["searchDistance"].get<double>()) {
        continue;
      }
      const gp_Pnt p((distance.PointOnShape1(1).XYZ() + distance.PointOnShape2(1).XYZ()) / 2);
      gp_Dir normal;
      gp_Dir other;
      const auto ka = curvatureAt(a, p, normal);
      const auto kb = curvatureAt(b, p, other);
      const gp_Dir e1(normal.XYZ().Crossed(std::abs(normal.X()) < 0.9 ? gp::DX().XYZ() : gp::DY().XYZ()));
      const gp_Dir e2 = normal.Crossed(e1);
      const auto along = [&](const gp_Dir& u, const gp_Dir& v) {
        double sum = 0;
        for (int i = 0; i < 3; ++i) {
          for (int j = 0; j < 3; ++j) {
            sum += u.Coord(i + 1) * (ka[i][j] + kb[i][j]) * v.Coord(j + 1);
          }
        }
        return sum;
      };
      const double m11 = along(e1, e1);
      const double m12 = along(e1, e2);
      const double m22 = along(e2, e2);
      const double k1 = (m11 + m22) / 2 + std::hypot((m11 - m22) / 2, m12);
      const double k2 = (m11 + m22) / 2 - std::hypot((m11 - m22) / 2, m12);
      // The direction of the least relative curvature: the line two parallel cylinders touch along.
      const double angle = 0.5 * std::atan2(2 * m12, m11 - m22) + std::numbers::pi / 2;
      const gp_Vec line(std::cos(angle) * e1.XYZ() + std::sin(angle) * e2.XYZ());
      const auto extent = [&](const Side& side) {
        Bnd_Box box;
        BRepBndLib::AddOptimal(side.faces, box, false, false);
        double lo = std::numeric_limits<double>::max();
        double hi = std::numeric_limits<double>::lowest();
        std::array<double, 6> c{};
        box.Get(c[0], c[1], c[2], c[3], c[4], c[5]);
        for (int corner = 0; corner < 8; ++corner) {
          const gp_Pnt q(c[(corner & 1) != 0 ? 3 : 0], c[(corner & 2) != 0 ? 4 : 1], c[(corner & 4) != 0 ? 5 : 2]);
          const double t = gp_Vec(p, q).Dot(line);
          lo = std::min(lo, t);
          hi = std::max(hi, t);
        }
        return std::pair{lo, hi};
      };
      const bool point = k2 > model::simulation::lineRatio * k1;
      const auto [loA, hiA] = extent(a);
      const auto [loB, hiB] = extent(b);
      const double lo = point ? 0.0 : std::max(loA, loB);
      const double hi = point ? 0.0 : std::min(hiA, hiB);
      const double modulus = model::simulation::reducedModulus(a.material->youngsModulus, a.material->poissonRatio, b.material->youngsModulus, b.material->poissonRatio);
      const std::optional<double> half = model::simulation::hertzHalfWidth(force, modulus, k1, k2, hi - lo);
      if (!half) {
        continue;
      }
      const gp_Pnt from = p.Translated(line * lo);
      const gp_Pnt to = p.Translated(line * hi);
      if (const auto zone = model::simulation::contactZone({from.X(), from.Y(), from.Z()}, {to.X(), to.Y(), to.Z()}, *half)) {
        // Rounded: the zone keys the meshes kept, which must not go stale for a last bit.
        const auto rounded = [](double x) { return std::round(x * 1e6) / 1e6; };
        r.zones->push_back({{"region", region["id"]},
                            {"bodies", Json::array({a.body, b.body})},
                            {"from", {rounded(zone->from[0]), rounded(zone->from[1]), rounded(zone->from[2])}},
                            {"to", {rounded(zone->to[0]), rounded(zone->to[1]), rounded(zone->to[2])}},
                            {"radius", rounded(zone->radius)},
                            {"size", rounded(zone->size)}});
      }
    }
    return *r.zones;
  };
  const auto regionName = [](const Json& region) {
    if (!region["name"].get<std::string>().empty()) {
      return region["name"].get<std::string>();
    }
    const auto sideName = [](const Json& side) {
      if (side["bodies"].size() != 1) {
        return std::string("Multiple");
      }
      const Json& body = side["bodies"][0];
      const int piece = body["piece"].get<int>();
      return body["body"].get<std::string>() + (piece > 0 ? " piece " + std::to_string(piece) : "");
    };
    return std::string(region["type"] == "bonded" ? "Bonded" : "Frictionless") + " - " + sideName(region["contact"]) + " To " + sideName(region["target"]);
  };
  // The study's own gluing; without one, every touching pair of solids is glued, of bodies or components,
  // but the pairs of `unglued`. Pairs are named before those are left out, so that a name stays its pair's.
  const auto gluingOf = [&](const Resolved& r) {
    if (r.study.contains("gluing")) {
      return r.study["gluing"];
    }
    const Json unglued = r.study.value("unglued", Json::array());
    Json pairs = Json::array();
    for (const Json& pair : touchingPairs(r, defaultSearchDistance)) {
      const bool left = std::ranges::any_of(unglued, [&](const Json& u) {
        return (u["source"] == pair["source"] && u["target"] == pair["target"]) || (u["source"] == pair["target"] && u["target"] == pair["source"]);
      });
      if (!left) {
        pairs.push_back(pair);
      }
    }
    return Json{{"searchDistance", defaultSearchDistance}, {"pairs", std::move(pairs)}};
  };
  const auto solidCount = [](const Resolved& r) {
    std::size_t count = 0;
    for (const model::Body* body : r.bodies) {
      TopTools_IndexedMapOfShape solids;
      TopExp::MapShapes(SimulationAccess::shape(body->solid), TopAbs_SOLID, solids);
      count += static_cast<std::size_t>(solids.Extent());
    }
    return count;
  };
  // By region, the found face pairs `gluesOf` last left out for having no triangle in the mesh.
  std::map<std::string, std::size_t> skippedPairs;
  // The face pairs of a bonded region whose faces a frictionless region holds are not glued: the contact replaces the glue.
  const auto gluesOf = [&](const Resolved& r) {
    const Json regions = regionsOf(r)["regions"];
    std::vector<const Json*> sliding;
    for (const Json& region : regions) {
      if (!region["suppressed"].get<bool>() && region["type"] == "frictionless") {
        sliding.push_back(&region);
      }
    }
    const auto slides = [&](const Json& a, const Json& b) {
      return std::ranges::any_of(sliding, [&](const Json* region) {
        const auto holds = [&](const char* side, const Json& face) { return std::ranges::find((*region)[side]["faces"], face) != (*region)[side]["faces"].end(); };
        return (holds("contact", a) && holds("target", b)) || (holds("contact", b) && holds("target", a));
      });
    };
    std::vector<simulation::Glue> glues;
    // Every face named is a face of the meshed bodies.
    const auto resolves = [&](const Json& faceNames) {
      return std::ranges::all_of(faceNames, [&](const Json& n) {
        return std::ranges::any_of(std::views::iota(std::size_t{0}, r.bodies.size()), [&](std::size_t b) {
          return std::ranges::any_of(cache.faceNames[b], [&](const std::string& face) { return designates(face, n.get<std::string>()); });
        });
      });
    };
    skippedPairs.clear();
    const auto glue = [&](const std::string& name, const Json& source, const Json& target, double distance, bool detected) {
      simulation::Glue made{.name = name, .source = triangles(r, source), .target = triangles(r, target), .searchDistance = distance, .detected = detected};
      if (made.source.empty() || made.target.empty()) {
        // A found pair of faces that are there but of which the mesher kept no triangle, a sliver, holds nothing.
        if (!detected || !resolves(source) || !resolves(target)) {
          throw ProtocolError(name + " glues no face of the mesh");
        }
        ++skippedPairs[name];
        return false;
      }
      glues.push_back(std::move(made));
      return true;
    };
    for (const Json& region : regions) {
      if (region["suppressed"].get<bool>() || region["type"] != "bonded") {
        continue;
      }
      const std::string name = regionName(region);
      const double distance = region["searchDistance"].get<double>();
      // A glue per face pair found: the finer face of each is tied to the coarser one.
      bool glued = false;
      bool any = false;
      if (region.contains("pairs")) {
        for (const Json& pair : region["pairs"]) {
          if (!slides(pair[0], pair[1])) {
            any = true;
            glued = glue(name, Json::array({pair[0]}), Json::array({pair[1]}), distance, true) || glued;
          }
        }
      } else {
        any = true;
        glued = glue(name, region["contact"]["faces"], region["target"]["faces"], distance, false);
      }
      if (any && !glued) {
        throw ProtocolError(name + " glues no face of the mesh");
      }
    }
    return glues;
  };
  // `ids`, when given, receives the region id of each contact.
  const auto contactsOf = [&](const Resolved& r, std::vector<std::string>* ids = nullptr) {
    std::vector<simulation::Contact> contacts;
    const Json regions = regionsOf(r)["regions"];
    for (const Json& region : regions) {
      if (region["suppressed"].get<bool>() || region["type"] != "frictionless") {
        continue;
      }
      simulation::Contact contact{.name = regionName(region),
                                  .source = triangles(r, region["contact"]["faces"]),
                                  .target = triangles(r, region["target"]["faces"]),
                                  .searchDistance = region["searchDistance"].get<double>()};
      if (contact.source.empty() || contact.target.empty()) {
        throw ProtocolError(contact.name + " sets no face of the mesh in contact");
      }
      if (ids != nullptr) {
        ids->push_back(region["id"].get<std::string>());
      }
      contacts.push_back(std::move(contact));
    }
    return contacts;
  };

  // Each face of `names` that is a cylinder, with its axis; throws naming one that is not.
  const auto cylinders = [&](const Resolved& r, const Json& item) {
    std::vector<std::pair<std::string, gp_Ax1>> axes;
    for (const Json& name : item["faces"]) {
      for (const model::Body* body : r.bodies) {
        const auto& faceNames = SimulationAccess::faceNames(body->solid);
        TopTools_IndexedMapOfShape faces;
        TopExp::MapShapes(SimulationAccess::shape(body->solid), TopAbs_FACE, faces);
        for (std::size_t f = 0; f < faceNames.size() && static_cast<int>(f) < faces.Extent(); ++f) {
          if (!designates(faceNames[f], name.get<std::string>())) {
            continue;
          }
          const BRepAdaptor_Surface surface(TopoDS::Face(faces(static_cast<int>(f) + 1)));
          if (surface.GetType() != GeomAbs_Cylinder) {
            throw ProtocolError(item["name"].get<std::string>() + " acts on cylindrical faces, and " + name.get<std::string>() + " is not one");
          }
          axes.emplace_back(faceNames[f], surface.Cylinder().Axis());
        }
      }
    }
    return axes;
  };

  // Each face of `names` that is planar, with its normal; throws naming one that is not.
  const auto planes = [&](const Resolved& r, const Json& item) {
    std::vector<std::pair<std::string, Vec3>> normals;
    for (const Json& name : item["faces"]) {
      for (const model::Body* body : r.bodies) {
        const auto& faceNames = SimulationAccess::faceNames(body->solid);
        TopTools_IndexedMapOfShape faces;
        TopExp::MapShapes(SimulationAccess::shape(body->solid), TopAbs_FACE, faces);
        for (std::size_t f = 0; f < faceNames.size() && static_cast<int>(f) < faces.Extent(); ++f) {
          if (!designates(faceNames[f], name.get<std::string>())) {
            continue;
          }
          const BRepAdaptor_Surface surface(TopoDS::Face(faces(static_cast<int>(f) + 1)));
          if (surface.GetType() != GeomAbs_Plane) {
            throw ProtocolError(item["name"].get<std::string>() + " lies on a plane of symmetry, and " + name.get<std::string>() + " is not planar");
          }
          normals.emplace_back(faceNames[f], vec(surface.Plane().Axis().Direction().XYZ()));
        }
      }
    }
    return normals;
  };

  const auto solverOptions = [this](std::size_t threads) {
    simulation::SolveOptions options;
    options.threads = threads;
    if (const char* given = std::getenv("MONGE3D_DIRECT_LIMIT"); given != nullptr && *given != '\0') {
      options.directLimit = static_cast<std::size_t>(std::strtoull(given, nullptr, 10));
      options.staticDirectLimit = options.directLimit;
    }
    if (const char* given = std::getenv("MONGE3D_DENSE_LIMIT"); given != nullptr && *given != '\0') {
      options.denseLimit = static_cast<std::size_t>(std::strtoull(given, nullptr, 10));
    }
    // Bytes, in place of the free memory, to see a solve as a smaller machine would run it.
    if (const char* given = std::getenv("MONGE3D_MEMORY_LIMIT"); given != nullptr && *given >= '0' && *given <= '9') {
      char* end = nullptr;
      const unsigned long long bytes = std::strtoull(given, &end, 10);
      if (*end == '\0') {
        options.memoryLimit = static_cast<std::size_t>(bytes);
      }
    }
    options.progress = [this](const char* stage, std::size_t done, std::size_t total) { progress(stage, done, total); };
    options.iteration = [this](std::size_t done, std::size_t limit, double residual) { progress("solving", done, limit, Json{{"residual", residual}}); };
    options.poll = [] { kernel::interruption::check(); };
    return options;
  };

  // Constraints first, then loads, each one condition, in the units of the solver; the structural
  // items of a thermal-structural study are left out.
  const auto conduct = [&](const Resolved& r, const std::vector<simulation::Body>& bodies, std::size_t threads) {
    std::vector<simulation::ThermalCondition> conditions;
    Json flows = Json::array();
    for (const char* list : {"constraints", "loads"}) {
      for (const Json& item : r.study[list]) {
        const std::string type = item["type"].get<std::string>();
        if (type != "temperature" && type != "convection" && type != "heatFlux" && type != "heatGeneration") {
          continue;
        }
        simulation::ThermalCondition condition;
        condition.name = item["name"].get<std::string>();
        if (type == "heatGeneration") {
          condition.kind = simulation::ThermalCondition::Kind::Generation;
          // W/m3 to W/mm3.
          condition.value = item["power"].get<double>() * 1e-9;
          for (std::size_t b = 0; b < bodies.size(); ++b) {
            if (item["bodies"].empty() || std::ranges::any_of(item["bodies"], [&](const Json& n) { return n == bodies[b].name; })) {
              condition.bodies.push_back(static_cast<std::uint32_t>(b));
            }
          }
        } else {
          condition.triangles = triangles(r, item["faces"]);
          if (condition.triangles.empty()) {
            throw ProtocolError(condition.name + " acts on no face of the mesh");
          }
          if (type == "temperature") {
            condition.kind = simulation::ThermalCondition::Kind::Temperature;
            condition.value = item["temperature"].get<double>();
          } else if (type == "convection") {
            condition.kind = simulation::ThermalCondition::Kind::Convection;
            // W/(m2 K) to W/(mm2 K).
            condition.value = item["coefficient"].get<double>() * 1e-6;
            condition.ambient = item["ambient"].get<double>();
          } else {
            condition.kind = simulation::ThermalCondition::Kind::HeatFlux;
            condition.value = item["flux"].get<double>() * 1e-6;
          }
        }
        conditions.push_back(std::move(condition));
        flows.push_back({{"name", item["name"]}, {"type", type}});
      }
    }
    simulation::ThermalResults heat;
    try {
      heat = simulation::thermal(bodies, conditions, solverOptions(threads), gluesOf(r));
    } catch (const ProtocolError&) {
      throw;
    } catch (const std::runtime_error& error) {
      throw ProtocolError(error.what());
    }
    for (std::size_t c = 0; c < conditions.size(); ++c) {
      flows[c]["heat"] = heat.heat[c];
    }
    return std::make_pair(std::move(heat), std::move(flows));
  };

  const auto solveThermal = [&](const Resolved& r, const std::vector<simulation::Body>& bodies, std::size_t threads) {
    const auto start = std::chrono::steady_clock::now();
    auto [heat, flows] = conduct(r, bodies, threads);
    const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
    Json fieldSummary = Json::object();
    for (const Field& field : thermalFields) {
      const std::string name = field.name;
      if (name == "heatFluxVector") {
        continue;
      }
      double low = std::numeric_limits<double>::max();
      double high = std::numeric_limits<double>::lowest();
      Json lowAt;
      Json highAt;
      for (std::size_t b = 0; b < bodies.size(); ++b) {
        for (std::size_t n = 0; n < bodies[b].mesh->nodes.size(); ++n) {
          const double v = thermalValue(heat, b, n, name);
          if (v < low) {
            low = v;
            lowAt = {{"body", bodies[b].name}, {"point", pointJson(bodies[b].mesh->nodes[n])}};
          }
          if (v > high) {
            high = v;
            highAt = {{"body", bodies[b].name}, {"point", pointJson(bodies[b].mesh->nodes[n])}};
          }
        }
      }
      fieldSummary[name] = {{"unit", field.unit}, {"min", low}, {"max", high}, {"minAt", lowAt}, {"maxAt", highAt}};
    }
    cache.summary = {{"type", "thermal"},
                     {"fields", std::move(fieldSummary)},
                     {"heatFlows", std::move(flows)},
                     {"imbalance", heat.imbalance},
                     {"unknowns", heat.unknowns},
                     {"method", heat.method},
                     {"iterations", heat.iterations},
                     {"residual", heat.residual},
                     {"threads", threads},
                     {"seconds", seconds}};
    cache.heat = std::move(heat);
    cache.resultKey = resultKey(r);
  };

  // The study's mechanical constraints, a pinned one split face by face; `owner` gives each one's rank in the study.
  const auto constraintsOf = [&](const Resolved& r) {
    std::vector<simulation::Constraint> constraints;
    std::vector<std::size_t> owner;
    for (std::size_t c = 0; c < r.study["constraints"].size(); ++c) {
      const Json& item = r.study["constraints"][c];
      const std::string type = item["type"].get<std::string>();
      if (type == "temperature" || type == "convection") {
        continue;
      }
      simulation::Constraint constraint;
      constraint.name = item["name"].get<std::string>();
      constraint.enforced = type == "enforcedDisplacement";
      constraint.triangles = triangles(r, item["faces"]);
      for (const Json& name : item.value("bodies", Json::array())) {
        for (std::size_t b = 0; b < r.bodies.size(); ++b) {
          if (r.bodies[b]->name == name.get<std::string>()) {
            for (std::size_t t = 0; t < cache.meshes[b]->boundary.size(); ++t) {
              constraint.triangles.emplace_back(static_cast<std::uint32_t>(b), static_cast<std::uint32_t>(t));
            }
          }
        }
      }
      if (constraint.triangles.empty()) {
        throw ProtocolError(item["name"].get<std::string>() + " holds no face of the mesh");
      }
      const auto optional = [](const Json& value) { return value.is_null() ? std::optional<double>() : std::optional<double>(value.get<double>()); };
      if (type == "fixed") {
        constraint.components = {0.0, 0.0, 0.0};
      } else if (type == "userDefined") {
        constraint.components = {optional(item["dofs"][0]), optional(item["dofs"][1]), optional(item["dofs"][2])};
      } else if (type == "enforcedDisplacement" && item["mode"] == "components") {
        constraint.components = {optional(item["components"][0]), optional(item["components"][1]), optional(item["components"][2])};
      } else if (type == "enforcedDisplacement" && item["mode"] == "direction") {
        constraint.kind = simulation::Constraint::Kind::Direction;
        constraint.direction = {item["direction"][0].get<double>(), item["direction"][1].get<double>(), item["direction"][2].get<double>()};
        constraint.value = item["magnitude"].get<double>();
      } else if (type == "enforcedDisplacement") {
        constraint.kind = simulation::Constraint::Kind::Normal;
        constraint.value = item["magnitude"].get<double>();
      } else if (type == "simplySupported") {
        // A roller on solids: the displacement along the faces' normal held, the others free.
        constraint.kind = simulation::Constraint::Kind::Normal;
        constraint.value = 0.0;
      } else if (type == "symmetric") {
        // Each face along its own normal: a quarter model has two planes in one constraint.
        for (const auto& [face, normal] : planes(r, item)) {
          simulation::Constraint plane;
          plane.kind = simulation::Constraint::Kind::Direction;
          plane.name = constraint.name;
          plane.triangles = triangles(r, Json::array({face}));
          plane.direction = normal;
          constraints.push_back(std::move(plane));
          owner.push_back(c);
        }
        continue;
      } else if (type == "pinned") {
        // Each face about its own axis.
        for (const auto& [face, axis] : cylinders(r, item)) {
          simulation::Constraint pinned;
          pinned.kind = simulation::Constraint::Kind::Cylindrical;
          pinned.name = constraint.name;
          pinned.triangles = triangles(r, Json::array({face}));
          pinned.axisPoint = vec(axis.Location().XYZ());
          pinned.axisDirection = vec(axis.Direction().XYZ());
          constraints.push_back(std::move(pinned));
          owner.push_back(c);
        }
        continue;
      }
      constraints.push_back(std::move(constraint));
      owner.push_back(c);
    }
    return std::make_pair(std::move(constraints), std::move(owner));
  };
  const auto meshBodiesOf = [&](const Resolved& r) {
    std::vector<simulation::Body> bodies;
    for (std::size_t b = 0; b < r.bodies.size(); ++b) {
      bodies.push_back({r.bodies[b]->name, &*cache.meshes[b], r.materials[b], nullptr, 0.0});
    }
    return bodies;
  };
  // The pieces a structural study's constraints leave free on its current mesh, as `solve.run` refuses them.
  const auto freeOf = [&](const Resolved& r) {
    if (!cache.freeFound.is_null() && cache.freeKey == r.study) {
      return cache.freeFound;
    }
    Json found = {{"problems", Json::array()}, {"free", Json::array()}};
    for (const Json& report : cache.meshReport) {
      if (report.contains("error")) {
        found["problems"].push_back(report["error"]);
      }
    }
    if (found["problems"].empty()) {
      const std::vector<simulation::Body> bodies = meshBodiesOf(r);
      try {
        const auto held = constraintsOf(r);
        const std::vector<simulation::FreePiece> free = simulation::freePieces(bodies, held.first, gluesOf(r), contactsOf(r));
        if (!free.empty()) {
          found["problems"].push_back(simulation::freeText(bodies, free));
        }
        for (const simulation::FreePiece& piece : free) {
          Json names = Json::array();
          for (const std::uint32_t b : piece.bodies) {
            names.push_back(bodies[b].name);
          }
          found["free"].push_back({{"bodies", std::move(names)}, {"piece", piece.piece}, {"pieces", piece.pieces}, {"motions", piece.motions}, {"low", pointJson(piece.low)}, {"high", pointJson(piece.high)}});
        }
      } catch (const std::runtime_error& error) {
        found["problems"].push_back(error.what());
      }
    }
    cache.freeKey = r.study;
    cache.freeFound = found;
    return found;
  };

  const auto solveAll = [&](const Resolved& r, std::size_t threads) {
    const Json wanted = resultKey(r);
    if ((cache.results || cache.modal || cache.heat) && cache.resultKey == wanted) {
      return;
    }
    // A solve that fails or is stopped gives the results it was to replace back, out of date as they were.
    struct Earlier {
      StudyCache& cache;
      StudyCache kept;
      bool done = false;
      Earlier(const Earlier&) = delete;
      Earlier& operator=(const Earlier&) = delete;
      Earlier(Earlier&&) = delete;
      Earlier& operator=(Earlier&&) = delete;
      explicit Earlier(StudyCache& c) : cache(c) { swap(cache, kept); }
      ~Earlier() {
        if (!done) {
          swap(kept, cache);
        }
      }
      static void swap(StudyCache& from, StudyCache& to) {
        to.resultKey = std::exchange(from.resultKey, Json());
        to.results = std::exchange(from.results, std::nullopt);
        to.modal = std::exchange(from.modal, std::nullopt);
        to.heat = std::exchange(from.heat, std::nullopt);
        to.temperature = std::exchange(from.temperature, {});
        to.expansion = std::exchange(from.expansion, {});
        to.referenceTemperature = std::exchange(from.referenceTemperature, 0.0);
        to.summary = std::exchange(from.summary, Json());
      }
    } earlier(cache);
    for (const Json& report : cache.meshReport) {
      if (report.contains("error")) {
        throw ProtocolError(report["error"].get<std::string>() + "; the study cannot be solved until it is");
      }
    }
    std::vector<simulation::Body> bodies = meshBodiesOf(r);
    if (r.study["type"] == "thermal") {
      solveThermal(r, bodies, threads);
      earlier.done = true;
      return;
    }
    auto held = constraintsOf(r);
    std::vector<simulation::Constraint>& constraints = held.first;
    const std::vector<std::size_t>& owner = held.second;
    const simulation::SolveOptions options = solverOptions(threads);
    const auto start = std::chrono::steady_clock::now();

    if (r.study["type"] == "modal") {
      const Json& asked = r.study["modes"];
      simulation::ModalRequest request;
      request.count = asked["count"].get<std::size_t>();
      if (asked["low"].is_number()) {
        request.low = asked["low"].get<double>();
      }
      if (asked["high"].is_number()) {
        request.high = asked["high"].get<double>();
      }
      simulation::ModalResults modal;
      try {
        modal = simulation::modes(bodies, constraints, request, options, gluesOf(r));
      } catch (const ProtocolError&) {
        throw;
      } catch (const std::runtime_error& error) {
        throw ProtocolError(error.what());
      }
      const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
      Json list = Json::array();
      Vec3 total{};
      std::size_t rigid = 0;
      for (std::size_t i = 0; i < modal.modes.size(); ++i) {
        const simulation::Mode& mode = modal.modes[i];
        Vec3 fraction{};
        Vec3 kilograms{};
        for (std::size_t c = 0; c < 3; ++c) {
          kilograms[c] = mode.effectiveMass[c] * 1e3;
          fraction[c] = modal.mass > 0 ? mode.effectiveMass[c] / modal.mass : 0.0;
          total[c] += fraction[c];
        }
        rigid += mode.rigid ? 1 : 0;
        list.push_back({{"mode", i + 1}, {"frequency", mode.frequency}, {"rigid", mode.rigid}, {"effectiveMass", pointJson(kilograms)}, {"participation", pointJson(fraction)}});
      }
      Json freeBodies = Json::array();
      for (std::size_t b = 0; b < bodies.size(); ++b) {
        if (!modal.freeMotions[b].empty()) {
          freeBodies.push_back({{"body", bodies[b].name}, {"motions", modal.freeMotions[b]}});
        }
      }
      cache.summary = {{"type", "modal"},
                       {"modes", std::move(list)},
                       {"mass", modal.mass * 1e3},
                       {"participationTotal", pointJson(total)},
                       {"rigidModes", rigid},
                       {"freeBodies", std::move(freeBodies)},
                       {"unknowns", modal.unknowns},
                       {"method", modal.method},
                       {"iterations", modal.iterations},
                       {"residual", modal.residual},
                       {"shift", modal.shift},
                       {"threads", threads},
                       {"seconds", seconds}};
      cache.modal = std::move(modal);
      cache.resultKey = wanted;
      earlier.done = true;
      return;
    }

    std::vector<simulation::Load> loads;
    Json torqueAxes = Json::array();
    for (const Json& item : r.study["loads"]) {
      const std::string type = item["type"].get<std::string>();
      if (type == "heatFlux" || type == "heatGeneration" || type == "bodyTemperature") {
        continue;
      }
      simulation::Load load;
      if (type == "gravity") {
        load.kind = simulation::Load::Kind::Gravity;
        // m/s2 to mm/s2.
        load.vector = {item["acceleration"][0].get<double>() * 1e3, item["acceleration"][1].get<double>() * 1e3, item["acceleration"][2].get<double>() * 1e3};
        loads.push_back(load);
        continue;
      }
      load.triangles = triangles(r, item["faces"]);
      if (load.triangles.empty()) {
        throw ProtocolError(item["name"].get<std::string>() + " acts on no face of the mesh");
      }
      if (type == "force" && item["mode"] == "normal") {
        load.kind = simulation::Load::Kind::NormalForce;
        load.value = item["magnitude"].get<double>();
      } else if (type == "force") {
        load.kind = simulation::Load::Kind::Force;
        if (item["mode"] == "components") {
          load.vector = {item["components"][0].get<double>(), item["components"][1].get<double>(), item["components"][2].get<double>()};
        } else {
          Vec3 d = {item["direction"][0].get<double>(), item["direction"][1].get<double>(), item["direction"][2].get<double>()};
          const double n = std::sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
          const double m = item["magnitude"].get<double>();
          load.vector = {d[0] / n * m, d[1] / n * m, d[2] / n * m};
        }
      } else if (type == "pressure") {
        load.kind = simulation::Load::Kind::Pressure;
        load.value = item["pressure"].get<double>() / 1e6;
      } else if (type == "bearing") {
        load.kind = simulation::Load::Kind::Bearing;
        const auto axes = cylinders(r, item);
        const gp_Ax1& axis = axes.front().second;
        const double linear = 1e-6 * (1 + axis.Location().Distance(gp::Origin()));
        for (const auto& [face, other] : axes) {
          if (!other.IsCoaxial(axis, 1e-6, linear) && !other.Reversed().IsCoaxial(axis, 1e-6, linear)) {
            throw ProtocolError(item["name"].get<std::string>() + " pushes on one bore, and its faces are not coaxial");
          }
        }
        // Only the part of the direction across the axis bears.
        const gp_Vec given(item["direction"][0].get<double>(), item["direction"][1].get<double>(), item["direction"][2].get<double>());
        const gp_Vec axial(axis.Direction());
        const gp_Vec across = given - axial * given.Dot(axial);
        if (across.Magnitude() <= 1e-9 * given.Magnitude()) {
          throw ProtocolError(item["name"].get<std::string>() + " pushes along the axis of its faces: give a direction across it");
        }
        const gp_Vec force = across.Normalized() * item["force"].get<double>();
        load.vector = {force.X(), force.Y(), force.Z()};
        load.axisPoint = vec(axis.Location().XYZ());
        load.axisDirection = vec(axis.Direction().XYZ());
      } else {
        load.kind = simulation::Load::Kind::Torque;
        // N m to N mm.
        load.value = item["torque"].get<double>() * 1e3;
        const auto axes = cylinders(r, item);
        // The axis a cylinder carries depends on how it was modelled: the sense is taken from the
        // direction instead, its first component that is not null among z, y and x positive.
        gp_Ax1 axis = axes.front().second;
        const gp_Dir& d = axis.Direction();
        if ((std::abs(d.Z()) > 1e-12 ? d.Z() : std::abs(d.Y()) > 1e-12 ? d.Y() : d.X()) < 0) {
          axis.Reverse();
        }
        const double linear = 1e-6 * (1 + axis.Location().Distance(gp::Origin()));
        for (const auto& [face, other] : axes) {
          if (!other.IsCoaxial(axis, 1e-6, linear) && !other.Reversed().IsCoaxial(axis, 1e-6, linear)) {
            throw ProtocolError(item["name"].get<std::string>() + " turns about one axis, and its faces are not coaxial");
          }
        }
        if (item.value("reverse", false)) {
          axis.Reverse();
        }
        load.axisPoint = vec(axis.Location().XYZ());
        load.axisDirection = vec(axis.Direction().XYZ());
        torqueAxes.push_back({{"load", item["name"]}, {"point", pointJson(load.axisPoint)}, {"direction", pointJson(load.axisDirection)}});
      }
      loads.push_back(std::move(load));
    }
    const bool coupled = r.study["type"] == "thermalStructural";
    Json heatFlows;
    if (coupled) {
      const double reference = r.study["referenceTemperature"].get<double>();
      cache.referenceTemperature = reference;
      cache.expansion.clear();
      if (conducts(r.study)) {
        auto [heat, flows] = conduct(r, bodies, threads);
        cache.temperature = std::move(heat.temperature);
        heatFlows = std::move(flows);
      } else {
        for (const simulation::Body& body : bodies) {
          double t = reference;
          for (const Json& item : r.study["loads"]) {
            if (item["type"] == "bodyTemperature" && (item["bodies"].empty() || std::ranges::any_of(item["bodies"], [&](const Json& n) { return n == body.name; }))) {
              t = item["temperature"].get<double>();
            }
          }
          cache.temperature.emplace_back(body.mesh->nodes.size(), t);
        }
      }
      for (std::size_t b = 0; b < bodies.size(); ++b) {
        bodies[b].temperature = &cache.temperature[b];
        bodies[b].referenceTemperature = reference;
        cache.expansion.push_back(bodies[b].material.expansion);
      }
    }
    simulation::Results results;
    std::vector<std::string> contactIds;
    const std::vector<simulation::Contact> contacts = contactsOf(r, &contactIds);
    std::vector<std::string> contactNames;
    contactNames.reserve(contacts.size());
    for (const simulation::Contact& contact : contacts) {
      contactNames.push_back(contact.name);
    }
    try {
      results = simulation::solve(bodies, constraints, loads, options, gluesOf(r), contacts);
    } catch (const ProtocolError&) {
      throw;
    } catch (const std::runtime_error& error) {
      throw ProtocolError(error.what());
    }
    const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();

    Json fieldSummary = Json::object();
    for (const Field& field : fields) {
      const std::string name = field.name;
      if (name == "deformation") {
        continue;
      }
      double low = std::numeric_limits<double>::max();
      double high = std::numeric_limits<double>::lowest();
      Json lowAt;
      Json highAt;
      for (std::size_t b = 0; b < bodies.size(); ++b) {
        for (std::size_t n = 0; n < bodies[b].mesh->nodes.size(); ++n) {
          const double v = fieldValue(results, b, n, name);
          if (v < low) {
            low = v;
            lowAt = {{"body", bodies[b].name}, {"point", pointJson(bodies[b].mesh->nodes[n])}};
          }
          if (v > high) {
            high = v;
            highAt = {{"body", bodies[b].name}, {"point", pointJson(bodies[b].mesh->nodes[n])}};
          }
        }
      }
      fieldSummary[name] = {{"unit", field.unit}, {"min", low}, {"max", high}, {"minAt", lowAt}, {"maxAt", highAt}};
    }
    for (const Field& field : coupledFields) {
      if (!coupled) {
        break;
      }
      const std::string name = field.name;
      double low = std::numeric_limits<double>::max();
      double high = std::numeric_limits<double>::lowest();
      Json lowAt;
      Json highAt;
      for (std::size_t b = 0; b < bodies.size(); ++b) {
        for (std::size_t n = 0; n < bodies[b].mesh->nodes.size(); ++n) {
          const double v = coupledValue(b, n, name);
          if (v < low) {
            low = v;
            lowAt = {{"body", bodies[b].name}, {"point", pointJson(bodies[b].mesh->nodes[n])}};
          }
          if (v > high) {
            high = v;
            highAt = {{"body", bodies[b].name}, {"point", pointJson(bodies[b].mesh->nodes[n])}};
          }
        }
      }
      fieldSummary[name] = {{"unit", field.unit}, {"min", low}, {"max", high}, {"minAt", lowAt}, {"maxAt", highAt}};
    }
    Json contactReport;
    if (!results.contact.steps.empty()) {
      for (const Field& field : contactFields) {
        const std::string name = field.name;
        double low = std::numeric_limits<double>::max();
        double high = std::numeric_limits<double>::lowest();
        Json lowAt;
        Json highAt;
        for (std::size_t b = 0; b < bodies.size(); ++b) {
          for (std::size_t n = 0; n < bodies[b].mesh->nodes.size(); ++n) {
            if (results.contact.state[b][n] == simulation::ContactState::None) {
              continue;
            }
            const double v = contactValue(results.contact, b, n, name);
            if (v < low) {
              low = v;
              lowAt = {{"body", bodies[b].name}, {"point", pointJson(bodies[b].mesh->nodes[n])}};
            }
            if (v > high) {
              high = v;
              highAt = {{"body", bodies[b].name}, {"point", pointJson(bodies[b].mesh->nodes[n])}};
            }
          }
        }
        fieldSummary[name] = {{"unit", field.unit}, {"min", low}, {"max", high}, {"minAt", lowAt}, {"maxAt", highAt}};
      }
      Json steps = Json::array();
      for (const simulation::ContactStep& step : results.contact.steps) {
        steps.push_back({{"penetration", step.penetration}, {"forceChange", step.forceChange}, {"closed", step.closed}, {"changed", step.changed}});
      }
      Json pairs = Json::array();
      for (std::size_t c = 0; c < results.contact.normalForce.size(); ++c) {
        pairs.push_back({{"name", contactNames[c]}, {"id", contactIds[c]}, {"normalForce", pointJson(results.contact.normalForce[c])}});
      }
      contactReport = {{"iterations", steps.size()}, {"steps", std::move(steps)}, {"contacts", std::move(pairs)}};
    }
    std::vector<Vec3> reactions(r.study["constraints"].size(), Vec3{});
    Vec3 total{};
    for (std::size_t k = 0; k < constraints.size(); ++k) {
      for (std::size_t c = 0; c < 3; ++c) {
        reactions[owner[k]][c] += results.reactions[k][c];
        total[c] += results.reactions[k][c];
      }
    }
    Json reactionsOut = Json::array();
    for (std::size_t c = 0; c < reactions.size(); ++c) {
      const Json& type = r.study["constraints"][c]["type"];
      if (type == "temperature" || type == "convection") {
        continue;
      }
      reactionsOut.push_back({{"constraint", r.study["constraints"][c]["name"]}, {"force", pointJson(reactions[c])}});
    }
    cache.summary = {{"type", coupled ? "thermalStructural" : "linearStatics"},
                     {"fields", std::move(fieldSummary)},
                     {"reactions", std::move(reactionsOut)},
                     {"reactionTotal", pointJson(total)},
                     {"applied", pointJson(results.applied)},
                     {"torqueAxes", std::move(torqueAxes)},
                     {"unknowns", results.unknowns},
                     {"method", results.method},
                     {"iterations", results.iterations},
                     {"residual", results.residual},
                     {"threads", threads},
                     {"seconds", seconds}};
    // The legend marks the yield of each body's material: there is no factor of safety plot.
    Json materials = Json::array();
    for (std::size_t b = 0; b < r.bodies.size(); ++b) {
      const Json& record = r.materialRecords[b];
      Json entry = {{"body", r.bodies[b]->name}, {"material", record.value("name", std::string())}};
      if (record.contains("yieldStrength")) {
        entry["yieldStrength"] = record["yieldStrength"];
      }
      materials.push_back(std::move(entry));
    }
    cache.summary["materials"] = std::move(materials);
    if (results.tiedNodes + results.penaltyNodes > 0) {
      cache.summary["glue"] = {{"tied", results.tiedNodes}, {"penalty", results.penaltyNodes}};
    }
    if (!results.widenedGlues.empty()) {
      std::vector<std::string> names = results.widenedGlues;
      std::ranges::sort(names);
      names.erase(std::unique(names.begin(), names.end()), names.end());
      cache.summary["glue"]["widened"] = names;
    }
    if (!skippedPairs.empty()) {
      cache.summary["glue"]["skippedPairs"] = skippedPairs;
    }
    if (!contactReport.is_null()) {
      cache.summary["contact"] = std::move(contactReport);
    }
    if (coupled) {
      cache.summary["referenceTemperature"] = cache.referenceTemperature;
      if (!heatFlows.is_null()) {
        cache.summary["heatFlows"] = std::move(heatFlows);
      }
    }
    cache.results = std::move(results);
    cache.resultKey = wanted;
    earlier.done = true;
  };

  const auto threadsOf = [&] {
    // The CPUs the process may use (decision 131): a container's quota of 1 CPU runs one element thread.
    const std::size_t asked = params.value("threads", kernel::detail::workerThreads());
    return std::clamp<std::size_t>(asked, 1, 64);
  };

  // A mode shape divided by its largest displacement, so that the largest is 1: a shape has no size.
  const auto modeField = [&](const std::string& field, bool current) {
    if (field != "displacement" && field != "displacementX" && field != "displacementY" && field != "displacementZ" && field != "deformation") {
      throw ProtocolError("a modal study has mode shapes only, no " + field);
    }
    const simulation::ModalResults& modal = *cache.modal;
    const auto rank = params.value("mode", std::int64_t{1});
    if (rank < 1 || rank > static_cast<std::int64_t>(modal.modes.size())) {
      throw ProtocolError("the study " + studyName + " has " + std::to_string(modal.modes.size()) + " modes, and no mode " + std::to_string(rank));
    }
    const simulation::Mode& mode = modal.modes[static_cast<std::size_t>(rank - 1)];
    const double scale = mode.largest > 0 ? 1.0 / mode.largest : 0.0;
    const auto valueAt = [&](std::size_t b, std::size_t node) {
      const Vec3& u = mode.shape[b][node];
      if (field == "displacement") {
        return scale * std::sqrt(u[0] * u[0] + u[1] * u[1] + u[2] * u[2]);
      }
      return scale * u[static_cast<std::size_t>(field.back() - 'X')];
    };
    Json values = Json::array();
    for (std::size_t b = 0; b < cache.surfaceNodes.size(); ++b) {
      for (const std::uint32_t node : cache.surfaceNodes[b]) {
        if (field == "deformation") {
          for (const double c : mode.shape[b][node]) {
            values.push_back(scale * c);
          }
        } else {
          values.push_back(valueAt(b, node));
        }
      }
    }
    Json out = {{"field", field}, {"unit", ""}, {"mode", rank}, {"frequency", mode.frequency}, {"values", std::move(values)}, {"current", current}};
    if (field != "deformation") {
      double low = std::numeric_limits<double>::max();
      double high = std::numeric_limits<double>::lowest();
      for (std::size_t b = 0; b < mode.shape.size(); ++b) {
        const simulation::TetMesh& mesh = *cache.meshes[b];
        for (std::size_t node = 0; node < mesh.nodes.size(); ++node) {
          const double v = valueAt(b, node);
          if (v < low) {
            low = v;
            out["minAt"] = {{"body", cache.bodies[b]}, {"point", pointJson(mesh.nodes[node])}};
          }
          if (v > high) {
            high = v;
            out["maxAt"] = {{"body", cache.bodies[b]}, {"point", pointJson(mesh.nodes[node])}};
          }
        }
      }
      out["min"] = low;
      out["max"] = high;
    }
    return out;
  };

  if (method == "study.check") {
    const Resolved r = resolve();
    Json out = {{"problems", r.problems}, {"free", Json::array()}};
    // A modal study is solved free; a thermal one has no rigid motions.
    if (!r.problems.empty() || r.study["type"] == "modal" || r.study["type"] == "thermal") {
      return out;
    }
    if (params.value("mesh", false)) {
      const kernel::interruption::Armed armed;
      meshAll(r);
    }
    if (!cache.meshReport.empty() && meshCurrent(r)) {
      const Json found = freeOf(r);
      for (const Json& problem : found["problems"]) {
        out["problems"].push_back(problem);
      }
      out["free"] = found["free"];
    }
    return out;
  }
  if (method == "study.connections") {
    const Resolved r = resolve();
    Json out = regionsOf(r);
    out["assembly"] = r.placed != nullptr && !r.placed->empty();
    out["components"] = r.componentSources;
    out["solids"] = solidCount(r);
    return out;
  }
  if (method == "study.gluing") {
    const Resolved r = resolve();
    if (!params.contains("searchDistance")) {
      Json gluing = gluingOf(r);
      gluing["automatic"] = !r.study.contains("gluing");
      gluing["assembly"] = r.placed != nullptr && !r.placed->empty();
      gluing["components"] = r.componentSources;
      gluing["solids"] = solidCount(r);
      return gluing;
    }
    const double distance = params["searchDistance"].get<double>();
    if (!(distance > 0)) {
      throw ProtocolError("the search distance is above 0");
    }
    return Json{{"searchDistance", distance}, {"pairs", touchingPairs(r, distance)}, {"automatic", true}, {"assembly", r.placed != nullptr && !r.placed->empty()}, {"components", r.componentSources}, {"solids", solidCount(r)}};
  }
  const auto ranksOf = [&](const Resolved& r) {
    std::vector<std::size_t> ranks;
    for (const Json& name : params.at("bodies")) {
      const auto at = std::ranges::find_if(r.bodies, [&](const model::Body* body) { return body->name == name.get<std::string>(); });
      if (at == r.bodies.end()) {
        throw ProtocolError("the study " + studyName + " has no body " + name.get<std::string>());
      }
      ranks.push_back(static_cast<std::size_t>(at - r.bodies.begin()));
    }
    return ranks;
  };
  // Each study body that has a mesh, whole or kept, in the study's order, with whether it is current.
  const auto bodyMeshes = [&](const Resolved& r) {
    Json reports = Json::array();
    for (const model::Body* body : r.bodies) {
      const auto brep = [&](const TopoDS_Shape& shape) { return shape.IsEqual(SimulationAccess::shape(body->solid)) ? std::string() : brepOf(*body); };
      const auto at = std::ranges::find(cache.bodies, body->name);
      if (const auto b = static_cast<std::size_t>(at - cache.bodies.begin()); at != cache.bodies.end() && b < cache.meshReport.size()) {
        Json report = cache.meshReport[b];
        report["current"] = !cache.retry && cache.meshes[b].has_value() && meshedFrom(cache.settings[b], cache.shapes[b], cache.breps[b], cache.faceNames[b], r, *body, brep(cache.shapes[b]));
        reports.push_back(std::move(report));
      } else if (const auto it = cache.kept.find(body->name); it != cache.kept.end()) {
        Json report = it->second.report;
        report["current"] = sameMesh(it->second, r, *body, brep(it->second.shape));
        reports.push_back(std::move(report));
      }
    }
    return reports;
  };
  if (method == "mesh.clear") {
    const Resolved r = resolve();
    Json cleared = Json::array();
    if (params.contains("bodies")) {
      const std::vector<std::size_t> ranks = ranksOf(r);
      Undone::reset(cache);
      for (const std::size_t b : ranks) {
        cache.kept.erase(r.bodies[b]->name);
        cache.cleared.insert(r.bodies[b]->name);
        cleared.push_back(r.bodies[b]->name);
      }
    } else {
      cache = StudyCache{};
      for (const model::Body* body : r.bodies) {
        cache.cleared.insert(body->name);
        cleared.push_back(body->name);
      }
    }
    return Json{{"bodies", std::move(cleared)}};
  }
  if (method == "mesh.generate") {
    const Resolved r = resolve();
    if (r.bodies.empty()) {
      throw ProtocolError(r.problems.front());
    }
    const kernel::interruption::Armed armed;
    BodyExtra extraOf;
    if (params.value("stream", false)) {
      extraOf = [&](std::size_t b, const SimulationKeptMesh& kept) {
        return Json{{"surface", surfaceOf(std::vector<SimulationSurfacePart>{SimulationSurfacePart{r.bodies[b]->name, &kept.mesh, &kept.faceNames}}, nullptr)}};
      };
    }
    if (!params.contains("bodies")) {
      meshAll(r, extraOf);
      return meshState();
    }
    const std::vector<std::size_t> wanted = ranksOf(r);
    Json reports = Json::array();
    Json failed = Json::array();
    std::vector<SimulationSurfacePart> parts;
    if (meshCurrent(r)) {
      for (const std::size_t b : wanted) {
        reports.push_back(cache.meshReport[b]);
        parts.push_back({cache.bodies[b], &cache.meshes[b], &cache.faceNames[b]});
      }
    } else {
      Undone::reset(cache);
      meshBodies(r, wanted, extraOf);
      for (const std::size_t b : wanted) {
        const SimulationKeptMesh& kept = cache.kept.at(r.bodies[b]->name);
        reports.push_back(kept.report);
        parts.push_back({r.bodies[b]->name, &kept.mesh, &kept.faceNames});
      }
    }
    for (const Json& report : reports) {
      if (report.contains("error")) {
        failed.push_back({{"body", report["body"]}, {"message", report["error"]}});
      }
    }
    return Json{{"bodies", std::move(reports)}, {"failed", std::move(failed)}, {"surface", surfaceOf(parts, nullptr)}};
  }
  if (method == "mesh.state") {
    const Resolved r = resolve();
    // A study whose every body is meshed alike, by bodies of its own or by another study, takes those meshes at once.
    if (cache.meshReport.empty() && !r.bodies.empty() && std::ranges::all_of(r.bodies, [&](const model::Body* body) {
          const std::string brep = brepOf(*body);
          const auto it = cache.kept.find(body->name);
          return (it != cache.kept.end() && sameMesh(it->second, r, *body, brep)) || (!cache.cleared.contains(body->name) && lentMesh(r, *body, brep).has_value());
        })) {
      meshAll(r);
    }
    Json state = meshState();
    state["bodies"] = bodyMeshes(r);
    state["failed"] = Json::array();
    for (const Json& report : state["bodies"]) {
      if (report.contains("error")) {
        state["failed"].push_back({{"body", report["body"]}, {"message", report["error"]}});
      }
    }
    state["threads"] = kernel::detail::workerThreads();
    state["studyBodies"] = Json::array();
    for (const model::Body* body : r.bodies) {
      state["studyBodies"].push_back(body->name);
    }
    state["defaultSize"] = automaticSize(r);
    state["defaultSizes"] = Json::array();
    for (const model::Body* body : r.bodies) {
      state["defaultSizes"].push_back(automaticSize(r, *body));
    }
    state["contactZones"] = contactZones(r);
    state["meshed"] = !cache.meshReport.empty();
    state["current"] = !cache.meshReport.empty() && meshCurrent(r);
    return state;
  }
  if (method == "mesh.surface") {
    if (!cache.meshReport.empty()) {
      return cache.surface;
    }
    // Some bodies meshed only: their meshes, for display.
    const Resolved r = resolve();
    std::vector<SimulationSurfacePart> parts;
    for (const model::Body* body : r.bodies) {
      if (const auto it = cache.kept.find(body->name); it != cache.kept.end() && it->second.mesh) {
        parts.push_back({body->name, &it->second.mesh, &it->second.faceNames});
      }
    }
    if (parts.empty()) {
      throw ProtocolError("the study " + studyName + " is not meshed");
    }
    return surfaceOf(parts, nullptr);
  }
  if (method == "solve.run") {
    const Resolved r = resolve();
    if (!r.problems.empty()) {
      std::string text;
      for (const std::string& problem : r.problems) {
        text += (text.empty() ? "" : "; ") + problem;
      }
      throw ProtocolError("the study cannot be solved: " + text);
    }
    const kernel::interruption::Armed armed;
    meshAll(r);
    solveAll(r, threadsOf());
    Json out = cache.summary;
    out["mesh"] = meshState();
    return out;
  }
  if (method == "results.section") {
    if (!cache.results && !cache.modal && !cache.heat) {
      throw ProtocolError("the study " + studyName + " has no results: solve it");
    }
    const std::string field = params.at("field").get<std::string>();
    const Vec3 origin = params.at("origin").get<Vec3>();
    Vec3 normal = params.at("normal").get<Vec3>();
    const double length = std::sqrt(normal[0] * normal[0] + normal[1] * normal[1] + normal[2] * normal[2]);
    if (!(length > 0)) {
      throw ProtocolError("a section plane needs a normal");
    }
    for (double& c : normal) {
      c /= length;
    }
    const simulation::Mode* mode = nullptr;
    if (cache.modal) {
      const auto rank = params.value("mode", std::int64_t{1});
      if (rank < 1 || rank > static_cast<std::int64_t>(cache.modal->modes.size())) {
        throw ProtocolError("the study " + studyName + " has no mode " + std::to_string(rank));
      }
      mode = &cache.modal->modes[static_cast<std::size_t>(rank - 1)];
    }
    const bool coupled = cache.results && !cache.temperature.empty() && std::ranges::any_of(coupledFields, [&](const Field& f) { return field == f.name; });
    const auto named = [&](const auto& list) { return std::ranges::any_of(list, [&](const Field& f) { return field == f.name; }); };
    const bool known = cache.heat ? named(thermalFields) && field != "heatFluxVector" : mode != nullptr ? field.starts_with("displacement") : coupled || (named(fields) && field != "deformation");
    if (!known) {
      throw ProtocolError("a section shows a scalar field of the study, not " + field);
    }
    const auto valueAt = [&](std::size_t b, std::size_t node) {
      if (cache.heat) {
        return thermalValue(*cache.heat, b, node, field);
      }
      if (coupled) {
        return coupledValue(b, node, field);
      }
      if (mode != nullptr) {
        const Vec3& u = mode->shape[b][node];
        const double scale = mode->largest > 0 ? 1.0 / mode->largest : 0.0;
        return field == "displacement" ? scale * std::sqrt(u[0] * u[0] + u[1] * u[1] + u[2] * u[2]) : scale * u[static_cast<std::size_t>(field.back() - 'X')];
      }
      return fieldValue(*cache.results, b, node, field);
    };
    const auto movedAt = [&](std::size_t b, std::size_t node) -> Vec3 {
      if (mode != nullptr) {
        const double scale = mode->largest > 0 ? 1.0 / mode->largest : 0.0;
        const Vec3& u = mode->shape[b][node];
        return {scale * u[0], scale * u[1], scale * u[2]};
      }
      return cache.results ? cache.results->displacement[b][node] : Vec3{};
    };
    Json positions = Json::array();
    Json triangles = Json::array();
    Json values = Json::array();
    Json deformation = Json::array();
    std::uint32_t first = 0;
    for (std::size_t b = 0; b < cache.meshes.size(); ++b) {
      if (!cache.meshes[b]) {
        continue;
      }
      const simulation::Section cut = simulation::section(*cache.meshes[b], origin, normal);
      for (const simulation::SectionPoint& p : cut.points) {
        for (const double c : p.at) {
          positions.push_back(c);
        }
        values.push_back((1 - p.t) * valueAt(b, p.from) + p.t * valueAt(b, p.to));
        const Vec3 u = movedAt(b, p.from);
        const Vec3 w = movedAt(b, p.to);
        for (std::size_t k = 0; k < 3; ++k) {
          deformation.push_back((1 - p.t) * u[k] + p.t * w[k]);
        }
      }
      for (const auto& tri : cut.triangles) {
        for (const std::uint32_t k : tri) {
          triangles.push_back(first + k);
        }
      }
      first += static_cast<std::uint32_t>(cut.points.size());
    }
    return Json{{"field", field}, {"positions", std::move(positions)}, {"triangles", std::move(triangles)}, {"values", std::move(values)}, {"deformation", std::move(deformation)}};
  }
  if (method == "results.summary" || method == "results.field") {
    if (!cache.results && !cache.modal && !cache.heat) {
      throw ProtocolError("the study " + studyName + " has no results: solve it");
    }
    const Resolved r = resolve();
    const bool current = meshCurrent(r) && cache.resultKey == resultKey(r);
    if (method == "results.summary") {
      Json out = cache.summary;
      out["current"] = current;
      return out;
    }
    const std::string field = params.at("field").get<std::string>();
    if (cache.heat) {
      const simulation::ThermalResults& heat = *cache.heat;
      const auto known = std::ranges::find_if(thermalFields, [&](const Field& f) { return field == f.name; });
      if (known == thermalFields.end()) {
        throw ProtocolError("a thermal study has temperatures and heat fluxes only, no " + field);
      }
      Json values = Json::array();
      for (std::size_t b = 0; b < cache.surfaceNodes.size(); ++b) {
        for (const std::uint32_t node : cache.surfaceNodes[b]) {
          if (field == "heatFluxVector") {
            for (const double c : heat.flux[b][node]) {
              values.push_back(c * 1e6);
            }
          } else {
            values.push_back(thermalValue(heat, b, node, field));
          }
        }
      }
      Json out = {{"field", field}, {"unit", known->unit}, {"values", std::move(values)}, {"current", current}};
      if (field != "heatFluxVector") {
        for (const char* k : {"min", "max", "minAt", "maxAt"}) {
          out[k] = cache.summary["fields"][field][k];
        }
      }
      return out;
    }
    const auto coupledKnown = std::ranges::find_if(coupledFields, [&](const Field& f) { return field == f.name; });
    if (coupledKnown != coupledFields.end() && cache.results && !cache.temperature.empty()) {
      Json values = Json::array();
      for (std::size_t b = 0; b < cache.surfaceNodes.size(); ++b) {
        for (const std::uint32_t node : cache.surfaceNodes[b]) {
          values.push_back(coupledValue(b, node, field));
        }
      }
      Json out = {{"field", field}, {"unit", coupledKnown->unit}, {"values", std::move(values)}, {"current", current}};
      for (const char* k : {"min", "max", "minAt", "maxAt"}) {
        out[k] = cache.summary["fields"][field][k];
      }
      return out;
    }
    const auto contactKnown = std::ranges::find_if(contactFields, [&](const Field& f) { return field == f.name; });
    if (contactKnown != contactFields.end() && cache.results && !cache.results->contact.steps.empty()) {
      Json values = Json::array();
      for (std::size_t b = 0; b < cache.surfaceNodes.size(); ++b) {
        for (const std::uint32_t node : cache.surfaceNodes[b]) {
          values.push_back(contactValue(cache.results->contact, b, node, field));
        }
      }
      Json out = {{"field", field}, {"unit", contactKnown->unit}, {"values", std::move(values)}, {"current", current}};
      for (const char* k : {"min", "max", "minAt", "maxAt"}) {
        out[k] = cache.summary["fields"][field][k];
      }
      return out;
    }
    const auto known = std::ranges::find_if(fields, [&](const Field& f) { return field == f.name; });
    if (known == fields.end()) {
      throw ProtocolError("there is no result field named " + field);
    }
    if (cache.modal) {
      return modeField(field, current);
    }
    if (!cache.results) {
      throw ProtocolError("the study " + studyName + " has no results: solve it");
    }
    const simulation::Results& results = *cache.results;
    Json values = Json::array();
    for (std::size_t b = 0; b < cache.surfaceNodes.size(); ++b) {
      for (const std::uint32_t node : cache.surfaceNodes[b]) {
        if (field == "deformation") {
          for (const double c : results.displacement[b][node]) {
            values.push_back(c);
          }
        } else {
          values.push_back(fieldValue(results, b, node, field));
        }
      }
    }
    Json out = {{"field", field}, {"unit", known->unit}, {"values", std::move(values)}, {"current", current}};
    if (field != "deformation") {
      for (const char* k : {"min", "max", "minAt", "maxAt"}) {
        out[k] = cache.summary["fields"][field][k];
      }
    }
    return out;
  }
  throw ProtocolError("unknown method " + method);
}

}  // namespace protocol
