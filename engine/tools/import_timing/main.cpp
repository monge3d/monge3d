// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Usage: import-timing <file.step | synthetic>...
// For each file: the import as the engine serves it (`doc.importStep`), with the per-stage timings of
// `MONGE3D_TIMINGS` on stderr and the peak resident memory after it, and the states of every
// part asked after it; then the parts of its assembly
// meshed at the tolerance an assembly draws them with, the triangles of each part and of the heaviest
// bodies. The peak memory is that of the process so far: the files are best timed one per run.
// Usage: import-timing --measures <file.step | synthetic>...
// For each solid of each file, or of the parts of the synthetic assembly the tests import, the time of
// its volume and area by the library's fixed points and as `Solid::stats` measures them (subdivided to
// `refinedTolerance` where `refined` says), the sums over the file, and the largest change the
// subdivision makes on a solid.
// Usage: import-timing --solve <file.step>...
// Each part of each file meshed (as `--mesh`), then solved as a static study (every body held on its
// first face, pushed on its last), a thermal study (the same faces at two temperatures) and a free
// modal study, on one solver thread then on all; each stage with its wall time and the cores it kept
// busy (process CPU time over wall time), the method, iterations and the size of the field answers.
// `--solve [--only <study>]... [--iterative <setup>]... [--env NAME=VALUE]... <file>`: only the studies named,
// each static solve on all threads once for each iterative setup (as `MONGE3D_ITERATIVE` takes it), with
// the environment given.
// Usage: import-timing --glued <blocks> <cells> [--ties] [--iterative <setup>]...
// A column of glued cubes of unequal structured meshes, held at its foot and pushed sideways at its
// head, solved iteratively once for each setup (ties, then penalty), then factored with ties where the
// memory free allows: iterations, time, peak memory and the largest displacement.
// Usage: import-timing --thread
// A detailed M10x30 thread cut round a shaft and in a through hole, both hands, with the stages of the
// cut from `MONGE3D_TIMINGS`.
// Usage: import-timing --stats <file.step | synthetic | synthetic-nurbs>...
// The volume and area of each solid as `Solid::stats` measures them, against the choice made before
// rational spline faces had their own integration; `synthetic-nurbs` is the synthetic parts with every
// surface converted to a spline, as some exporters write cylinders.
// Usage: import-timing --faces <file.step>...
// Each solid of each part meshed at the tolerance an assembly draws it with: the faces left without
// a triangulation, what is wrong with each and which repair lets the mesher triangulate it.
// Usage: import-timing --step-transfer [--profile <count>]... <count>...
// The library's STEP reader on assemblies of distinct parts, switch by switch (see `step_transfer.cpp`).
// Usage: import-timing --stl <cells>...
// A closed cube of `cells` unit cells a side, 12 cells^2 triangles, imported as a facet body, drawn,
// measured on its triangles and exported, each timed, with the peak memory.
#include <sys/resource.h>

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <cstdio>
#include <fstream>
#include <iostream>
#include <functional>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

#include <BRepBuilderAPI_Copy.hxx>
#include <BRepBuilderAPI_NurbsConvert.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRepTools.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <BRepBndLib.hxx>
#include <GeomAdaptor_Surface.hxx>
#include <Geom_BSplineSurface.hxx>
#include <ShapeAnalysis_Wire.hxx>
#include <ShapeFix_Face.hxx>
#include <ShapeFix_Wire.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopoDS.hxx>
#include <BRepGProp.hxx>
#include <GProp_GProps.hxx>
#include <STEPControl_Reader.hxx>
#include <TopExp_Explorer.hxx>

#include "../../tests/synth_step.hpp"
#include "kernel_internal.hpp"
#include "kernel/mesh.hpp"
#include "kernel/solid.hpp"
#include "model/document.hpp"
#include "protocol/session.hpp"
#include "protocol/wire.hpp"
#include "simulation/simulation.hpp"
#include "stage_timing.hpp"

int stepTransfer(int argc, char** argv);

namespace kernel {
struct MeasureAccess {
  static const TopoDS_Shape& shape(const Solid& solid) { return solid.impl_->shape; }
};
}  // namespace kernel

namespace {

using model::Json;

Json call(protocol::Session& session, const std::string& method, Json params) {
  protocol::Writer out;
  out.u32(1);
  out.u16(static_cast<std::uint16_t>(protocol::Opcode::Call));
  out.u16(0);
  out.string(Json{{"method", method}, {"params", std::move(params)}}.dump());
  const auto bytes = out.take();
  const auto response = session.handle(bytes);
  protocol::Reader reader(response);
  reader.u32();
  const std::uint16_t status = reader.u16();
  reader.u16();
  const std::string text = reader.string();
  return status == 0 ? Json::parse(text) : Json{{"error", text}};
}

double secondsSince(std::chrono::steady_clock::time_point start) {
  return std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
}

long peakMegabytes() {
  rusage usage{};
  getrusage(RUSAGE_SELF, &usage);
  return usage.ru_maxrss / 1024;
}

int measures(int argc, char** argv) {
  for (int k = 2; k < argc; ++k) {
    std::vector<TopoDS_Shape> solids;
    if (std::string(argv[k]) == "synthetic") {
      // The parts of `storedAssembly` in the tests, read back from STEP as an import reads them.
      for (int part = 0; part < 3; ++part) {
        const std::string text = kernel::detail::stepText(synth::partBodies(part, 40, 3));
        const auto file = std::filesystem::temp_directory_path() / "import-timing-synthetic.step";
        std::ofstream(file, std::ios::binary) << text;
        STEPControl_Reader reader;
        reader.ReadFile(file.string().c_str());
        reader.TransferRoots();
        for (TopExp_Explorer solid(reader.OneShape(), TopAbs_SOLID); solid.More(); solid.Next()) {
          solids.push_back(solid.Current());
        }
        std::filesystem::remove(file);
      }
    } else {
      STEPControl_Reader reader;
      if (reader.ReadFile(argv[k]) != IFSelect_RetDone) {
        std::printf("%s: not read\n", argv[k]);
        continue;
      }
      reader.TransferRoots();
      for (TopExp_Explorer solid(reader.OneShape(), TopAbs_SOLID); solid.More(); solid.Next()) {
        solids.push_back(solid.Current());
      }
    }
    double chosen = 0;
    double fixedTotal = 0;
    std::size_t refinedCount = 0;
    double largestGain = 0;
    for (const TopoDS_Shape& solid : solids) {
      if (!kernel::detail::analytic(solid)) {
        continue;
      }
      auto start = std::chrono::steady_clock::now();
      GProp_GProps fixedVolume;
      GProp_GProps fixedArea;
      BRepGProp::VolumeProperties(solid, fixedVolume);
      BRepGProp::SurfaceProperties(solid, fixedArea);
      const double fixed = secondsSince(start);
      fixedTotal += fixed;
      if (!kernel::detail::refined(solid)) {
        chosen += fixed;
        continue;
      }
      ++refinedCount;
      start = std::chrono::steady_clock::now();
      GProp_GProps fineVolume;
      GProp_GProps fineArea;
      BRepGProp::VolumeProperties(solid, fineVolume, kernel::detail::refinedTolerance);
      BRepGProp::SurfaceProperties(solid, fineArea, kernel::detail::refinedTolerance);
      chosen += secondsSince(start);
      // What the subdivision changes on this solid over the fixed points.
      largestGain = std::max({largestGain, std::abs(fixedVolume.Mass() - fineVolume.Mass()) / std::max(std::abs(fineVolume.Mass()), 1e-12),
                              std::abs(fixedArea.Mass() - fineArea.Mass()) / std::max(fineArea.Mass(), 1e-12)});
    }
    std::printf("measures %s: %zu solids, %zu refined; volume and area %.3f s as measured, %.3f s by the fixed points alone; "
                "largest relative change the subdivision makes %.2e\n",
                argv[k], solids.size(), refinedCount, chosen, fixedTotal, largestGain);
  }
  return 0;
}

std::vector<TopoDS_Shape> solidsOf(const std::string& source) {
  std::vector<TopoDS_Shape> solids;
  if (source == "synthetic" || source == "synthetic-nurbs") {
    for (int part = 0; part < 3; ++part) {
      const std::string text = kernel::detail::stepText(synth::partBodies(part, 40, 3));
      const auto file = std::filesystem::temp_directory_path() / "import-timing-synthetic.step";
      std::ofstream(file, std::ios::binary) << text;
      STEPControl_Reader reader;
      reader.ReadFile(file.string().c_str());
      reader.TransferRoots();
      TopoDS_Shape shape = reader.OneShape();
      if (source == "synthetic-nurbs") {
        shape = BRepBuilderAPI_NurbsConvert(shape, true).Shape();
      }
      for (TopExp_Explorer solid(shape, TopAbs_SOLID); solid.More(); solid.Next()) {
        solids.push_back(solid.Current());
      }
      std::filesystem::remove(file);
    }
    return solids;
  }
  STEPControl_Reader reader;
  if (reader.ReadFile(source.c_str()) != IFSelect_RetDone) {
    return solids;
  }
  reader.TransferRoots();
  for (TopExp_Explorer solid(reader.OneShape(), TopAbs_SOLID); solid.More(); solid.Next()) {
    solids.push_back(solid.Current());
  }
  return solids;
}

// `analytic` as it was before rational spline faces were told apart.
bool formerAnalytic(const TopoDS_Shape& shape) {
  for (TopExp_Explorer face(shape, TopAbs_FACE); face.More(); face.Next()) {
    const BRepAdaptor_Surface surface(TopoDS::Face(face.Current()), false);
    if (surface.GetType() == GeomAbs_BSplineSurface) {
      const Handle(Geom_BSplineSurface) spline = surface.BSpline();
      if (spline->Continuity() == GeomAbs_C0) {
        return false;
      }
      continue;
    }
    if (surface.GetType() != GeomAbs_SurfaceOfExtrusion) {
      continue;
    }
    switch (surface.BasisCurve()->GetType()) {
      case GeomAbs_Line:
      case GeomAbs_Circle:
      case GeomAbs_Ellipse:
      case GeomAbs_Hyperbola:
      case GeomAbs_Parabola:
        break;
      default:
        return false;
    }
  }
  return true;
}

std::pair<double, double> formerMeasures(const TopoDS_Shape& solid) {
  using namespace kernel::detail;
  GProp_GProps volume;
  GProp_GProps area;
  if (!formerAnalytic(solid)) {
    BRepGProp::VolumePropertiesGK(solid, volume, integrationTolerance, false, true, false, false);
    BRepGProp::SurfaceProperties(solid, area, integrationTolerance);
  } else if (refined(solid)) {
    BRepGProp::VolumeProperties(solid, volume, refinedTolerance);
    BRepGProp::SurfaceProperties(solid, area, refinedTolerance);
  } else {
    BRepGProp::VolumeProperties(solid, volume);
    BRepGProp::SurfaceProperties(solid, area);
  }
  return {volume.Mass(), area.Mass()};
}

int stats(int argc, char** argv) {
  for (int k = 2; k < argc; ++k) {
    const std::vector<TopoDS_Shape> solids = solidsOf(argv[k]);
    // The converted parts against the same parts on their exact surfaces.
    const std::vector<TopoDS_Shape> exact = std::string(argv[k]) == "synthetic-nurbs" ? solidsOf("synthetic") : std::vector<TopoDS_Shape>();
    double formerError = 0;
    double error = 0;
    double former = 0;
    double now = 0;
    double slowest = 0;
    double volumeChange = 0;
    double areaChange = 0;
    std::size_t rational = 0;
    for (const TopoDS_Shape& solid : solids) {
      for (TopExp_Explorer face(solid, TopAbs_FACE); face.More(); face.Next()) {
        if (kernel::detail::rationalFace(TopoDS::Face(face.Current()))) {
          ++rational;
        }
      }
      auto start = std::chrono::steady_clock::now();
      const auto [formerVolume, formerArea] = formerMeasures(solid);
      former += secondsSince(start);
      start = std::chrono::steady_clock::now();
      const double volume = kernel::detail::volumeOf(solid);
      GProp_GProps skin;
      kernel::detail::surfaceProperties(solid, skin);
      const double one = secondsSince(start);
      now += one;
      slowest = std::max(slowest, one);
      volumeChange = std::max(volumeChange, std::abs(volume - formerVolume) / std::max(std::abs(volume), 1e-12));
      areaChange = std::max(areaChange, std::abs(skin.Mass() - formerArea) / std::max(skin.Mass(), 1e-12));
      if (exact.size() == solids.size()) {
        const auto [exactVolume, exactArea] = formerMeasures(exact[static_cast<std::size_t>(&solid - solids.data())]);
        formerError = std::max({formerError, std::abs(formerVolume - exactVolume) / exactVolume, std::abs(formerArea - exactArea) / exactArea});
        error = std::max({error, std::abs(volume - exactVolume) / exactVolume, std::abs(skin.Mass() - exactArea) / exactArea});
      }
    }
    if (!exact.empty()) {
      std::printf("against the exact surfaces: largest relative error now %.2e, before %.2e\n", error, formerError);
    }
    std::printf("stats %s: %zu solids, %zu rational faces; volume and area %.3f s now (slowest solid %.3f s), %.3f s "
                "before; largest relative change volume %.2e area %.2e\n",
                argv[k], solids.size(), rational, now, slowest, former, volumeChange, areaChange);
  }
  return 0;
}

}  // namespace

// ISO 724: M10 coarse, pitch 1.5; the minor diameters of ISO 68-1, d - 1.226869 P and D - 1.082532 P.
int threads() {
  int status = 0;
  const kernel::Solid shaft = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 5.0, 30.0, "c");
  const kernel::Solid block = kernel::Solid::box({-10.0, -10.0, 0.0}, 20.0, 20.0, 30.0, "b")
                                  .subtracted(kernel::Solid::cylinder({0.0, 0.0, -1.0}, {0.0, 0.0, 1.0}, 4.25, 32.0, "h"));
  for (const bool internal : {false, true}) {
    for (const bool left : {false, true}) {
      kernel::Solid::HelicalThread thread;
      thread.axis = {{0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}};
      thread.from = -1.5;
      thread.to = 31.5;
      thread.pitch = 1.5;
      thread.majorDiameter = 10.0;
      thread.minorDiameter = 10.0 - (internal ? 1.082532 : 1.226869) * 1.5;
      thread.faceRadius = internal ? 4.25 : 5.0;
      thread.internal = internal;
      thread.leftHand = left;
      thread.seconds = 300.0;
      const kernel::Solid& body = internal ? block : shaft;
      const auto start = std::chrono::steady_clock::now();
      try {
        const kernel::Solid cut = [&] {
          timing::Request request;
          request.label(std::string(internal ? "hole" : "shaft") + (left ? " left" : " right"));
          return body.threadCut(thread, "t");
        }();
        const kernel::ShapeStats stats = cut.stats();
        std::printf("M10x30 %s %s: %.2f s, removed %.4f mm3, %d faces, valid %d\n", internal ? "hole" : "shaft", left ? "left" : "right",
                    secondsSince(start), body.volume() - cut.volume(), static_cast<int>(stats.faces), stats.valid ? 1 : 0);
      } catch (const std::exception& e) {
        std::printf("M10x30 %s %s: %.2f s, refused: %s\n", internal ? "hole" : "shaft", left ? "left" : "right", secondsSince(start), e.what());
        status = 1;
      }
    }
  }
  return status;
}

// `--mesh <files>`: each file imported, then every part with a body meshed for a simulation with the
// default settings, timed, with what failed and why.
int meshes(int argc, char** argv) {
  int status = 0;
  for (int k = 2; k < argc; ++k) {
    std::ostringstream read;
    read << std::ifstream(argv[k], std::ios::binary).rdbuf();
    protocol::Session session("timing");
    const Json doc = call(session, "doc.create", {{"name", "model1"}});
    const Json done = call(session, "doc.importStep", {{"doc", doc.at("doc")}, {"content", read.str()}});
    if (done.contains("error")) {
      std::printf("%s: %s\n", argv[k], done["error"].dump().c_str());
      status = 1;
      continue;
    }
    Json parts = done.value("documents", Json::array());
    if (parts.empty()) {
      parts.push_back(doc.at("doc"));
    }
    for (const Json& part : parts) {
      const Json study = {{"name", "Mesh"}, {"bodies", Json::array()}, {"mesh", {{"size", nullptr}, {"controls", Json::array()}}}};
      if (call(session, "study.save", {{"doc", part}, {"study", study}}).contains("error")) {
        continue;
      }
      // The default, then other sizes and span angles, to see the count follow them.
      const double size = call(session, "mesh.state", {{"doc", part}, {"study", "Mesh"}}).value("defaultSize", 1.0);
      std::vector<std::pair<Json, std::string>> variants = {{Json(nullptr), "coarse"}, {Json(nullptr), "medium"}, {Json(nullptr), "fine"}};
      for (const double factor : {0.15, 0.2, 0.3, 0.5, 1.0}) {
        variants.emplace_back(factor * size, "coarse");
      }
      for (const auto& [given, span] : variants) {
        Json varied = study;
        varied["mesh"]["size"] = given;
        varied["mesh"]["spanAngle"] = span;
        call(session, "study.save", {{"doc", part}, {"study", varied}});
        const auto start = std::chrono::steady_clock::now();
        const Json meshed = call(session, "mesh.generate", {{"doc", part}, {"study", "Mesh"}});
        const double seconds = secondsSince(start);
        if (meshed.contains("error")) {
          std::printf("part %s: %s\n", part.dump().c_str(), meshed["error"].dump().c_str());
          status = 1;
          continue;
        }
        double sum = 0;
        double volume = 0;
        double bodyVolume = 0;
        double aspectMax = 0;
        double jacobianMin = 1;
        std::size_t elements = 0;
        std::size_t poor = 0;
        for (const Json& body : meshed["bodies"]) {
          sum += body.value("seconds", 0.0);
          elements += body.value("elements", std::size_t{0});
          volume += body.value("volume", 0.0);
          bodyVolume += body.value("bodyVolume", 0.0);
          const Json quality = body.value("quality", Json::object());
          aspectMax = std::max(aspectMax, quality.value("aspectMax", 0.0));
          jacobianMin = std::min(jacobianMin, quality.value("jacobianMin", 1.0));
          poor += quality.value("poor", std::size_t{0});
        }
        std::printf("part %s: size %.3f (%s), span %s: %zu bodies, %zu failed, %zu elements, %.2f s (%.2f s of meshers), volume / B-rep %.5f, aspect max %.1f, "
                    "%zu above %.0f, jacobian min %.3f, %zu threads, peak %ld MB\n",
                    part.dump().c_str(), given.is_number() ? given.get<double>() : size, given.is_number() ? "given" : "default", span.c_str(), meshed["bodies"].size(),
                    meshed["failed"].size(), elements, seconds, sum, bodyVolume > 0 ? volume / bodyVolume : 0.0, aspectMax, poor, simulation::poorAspect, jacobianMin,
                    kernel::detail::workerThreads(), peakMegabytes());
        for (const Json& failed : meshed["failed"]) {
          std::printf("  failed: %s\n", failed["message"].get<std::string>().c_str());
          status = 1;
        }
      }
    }
  }
  return status;
}

// The peak resident memory since the last `resetPeak`, MB.
long peakSinceReset() {
  std::ifstream status("/proc/self/status");
  std::string line;
  while (std::getline(status, line)) {
    if (line.starts_with("VmHWM:")) {
      return std::strtol(line.c_str() + 6, nullptr, 10) / 1024;
    }
  }
  return 0;
}
void resetPeak() { std::ofstream("/proc/self/clear_refs") << "5"; }

long residentMegabytes() {
  std::ifstream status("/proc/self/status");
  std::string line;
  while (std::getline(status, line)) {
    if (line.starts_with("VmRSS:")) {
      return std::strtol(line.c_str() + 6, nullptr, 10) / 1024;
    }
  }
  return 0;
}

double cpuSeconds() {
  rusage usage{};
  getrusage(RUSAGE_SELF, &usage);
  return static_cast<double>(usage.ru_utime.tv_sec + usage.ru_stime.tv_sec) + 1e-6 * static_cast<double>(usage.ru_utime.tv_usec + usage.ru_stime.tv_usec);
}

// Wall and CPU time of each progress stage of the request under way, printed when it ends.
struct StageClock {
  std::string stage;
  std::chrono::steady_clock::time_point wall;
  double cpu = 0.0;

  void enter(const std::string& next) {
    const auto now = std::chrono::steady_clock::now();
    const double cpuNow = cpuSeconds();
    if (!stage.empty()) {
      const double seconds = std::chrono::duration<double>(now - wall).count();
      std::printf("    %-12s %8.2f s  cores %5.2f  resident %ld MB\n", stage.c_str(), seconds, seconds > 0 ? (cpuNow - cpu) / seconds : 0.0, residentMegabytes());
    }
    stage = next;
    wall = now;
    cpu = cpuNow;
  }
  void flush() { enter(""); }
};

int solves(int argc, char** argv) {
  std::setvbuf(stdout, nullptr, _IOLBF, 0);
  const char* omp = std::getenv("OMP_NUM_THREADS");
  const char* blas = std::getenv("OPENBLAS_NUM_THREADS");
  std::printf("hardware threads %u, worker threads %zu, OMP_NUM_THREADS %s, OPENBLAS_NUM_THREADS %s\n", std::thread::hardware_concurrency(),
              kernel::detail::workerThreads(), omp != nullptr ? omp : "unset", blas != nullptr ? blas : "unset");
  int status = 0;
  std::vector<std::string> only;
  std::vector<std::string> setups;
  int k = 2;
  // The factor's estimate against the free memory, on stderr.
  ::setenv("MONGE3D_SOLVER_REPORT", "1", 1);
  for (; k + 1 < argc && (std::string(argv[k]) == "--only" || std::string(argv[k]) == "--iterative" || std::string(argv[k]) == "--env"); k += 2) {
    if (std::string(argv[k]) == "--env") {
      ::putenv(argv[k + 1]);
      continue;
    }
    (std::string(argv[k]) == "--only" ? only : setups).emplace_back(argv[k + 1]);
  }
  for (; k < argc; ++k) {
    std::ostringstream read;
    read << std::ifstream(argv[k], std::ios::binary).rdbuf();
    protocol::Session session("timing");
    StageClock clock;
    session.onProgress(
        [&clock](const std::vector<std::byte>& frame) {
          protocol::Reader reader(frame);
          reader.u32();
          reader.u16();
          reader.u16();
          const std::string stage = Json::parse(reader.string()).value("stage", "");
          if (stage != clock.stage) {
            clock.enter(stage);
          }
        },
        std::chrono::milliseconds(0));
    const Json doc = call(session, "doc.create", {{"name", "model1"}});
    const Json done = call(session, "doc.importStep", {{"doc", doc.at("doc")}, {"content", read.str()}});
    if (done.contains("error")) {
      std::printf("%s: %s\n", argv[k], done["error"].dump().c_str());
      status = 1;
      continue;
    }
    Json parts = done.value("documents", Json::array());
    if (parts.empty()) {
      parts.push_back(doc.at("doc"));
    }
    std::printf("%s: %zu documents\n", argv[k], parts.size());
    for (const Json& part : parts) {
      Json bodies = Json::array();
      const Json state = call(session, "doc.state", {{"doc", part}});
      for (const Json& body : state.value("bodies", Json::array())) {
        bodies.push_back(body["name"]);
      }
      if (bodies.empty()) {
        std::printf("part %s: no body (%s)\n", part.dump().c_str(), state.dump().substr(0, 200).c_str());
        continue;
      }
      // Values of no particular steel: any consistent ones time the same work.
      const Json steel = {{"name", "Timing steel"}, {"category", "Steel"}, {"density", 7850.0}, {"youngsModulus", 210.0e9}, {"poissonRatio", 0.3},
                          {"thermalExpansion", 12e-6}, {"thermalConductivity", 50.0}, {"specificHeat", 460.0}, {"color", {0.5, 0.5, 0.5}}};
      call(session, "material.save", {{"doc", part}, {"material", steel}});
      call(session, "material.assign", {{"doc", part}, {"bodies", bodies}, {"material", "Timing steel"}});
      const Json mesh = {{"size", nullptr}, {"controls", Json::array()}};
      call(session, "study.save", {{"doc", part}, {"study", {{"name", "Static"}, {"mesh", mesh}}}});
      auto start = std::chrono::steady_clock::now();
      const Json meshed = call(session, "mesh.generate", {{"doc", part}, {"study", "Static"}});
      clock.flush();
      std::size_t nodes = 0;
      std::size_t elements = 0;
      for (const Json& body : meshed.value("bodies", Json::array())) {
        nodes += body.value("nodes", std::size_t{0});
        elements += body.value("elements", std::size_t{0});
      }
      std::printf("part %s: %zu bodies, %zu nodes, %zu elements, meshed in %.2f s, peak %ld MB\n", part.dump().c_str(), bodies.size(), nodes, elements,
                  secondsSince(start), peakMegabytes());
      if (meshed.contains("error") || !meshed["failed"].empty()) {
        std::printf("  meshing failed: %s\n", meshed.dump().substr(0, 400).c_str());
        status = 1;
        continue;
      }
      start = std::chrono::steady_clock::now();
      const Json surface = call(session, "mesh.surface", {{"doc", part}, {"study", "Static"}});
      std::printf("  mesh.surface %.2f s, %.1f MB of JSON\n", secondsSince(start), static_cast<double>(surface.dump().size()) / 1e6);
      std::map<std::string, std::pair<std::string, std::string>> ends;
      for (const Json& face : surface["faces"]) {
        if (!face["face"].is_string()) {
          continue;
        }
        auto& [first, last] = ends[face["body"].get<std::string>()];
        if (first.empty()) {
          first = face["face"].get<std::string>();
        }
        last = face["face"].get<std::string>();
      }
      Json held = Json::array();
      Json pushed = Json::array();
      Json hot = Json::array();
      Json cold = Json::array();
      for (const auto& [body, faces] : ends) {
        held.push_back({{"name", "Held " + body}, {"type", "userDefined"}, {"faces", {faces.first}}, {"dofs", {0.0, 0.0, 0.0}}});
        pushed.push_back({{"name", "Push " + body}, {"type", "force"}, {"faces", {faces.second}}, {"mode", "components"}, {"components", {0.0, 0.0, 100.0}}});
        hot.push_back({{"name", "Hot " + body}, {"type", "temperature"}, {"faces", {faces.first}}, {"temperature", 373.15}});
        cold.push_back({{"name", "Cold " + body}, {"type", "temperature"}, {"faces", {faces.second}}, {"temperature", 293.15}});
      }
      for (const Json& c : cold) {
        hot.push_back(c);
      }
      // Twice the automatic size.
      std::vector<double> sizes;
      for (const Json& body : meshed["bodies"]) {
        sizes.push_back(body.value("size", 1.0));
      }
      std::ranges::sort(sizes);
      Json coarse = mesh;
      coarse["size"] = 2.0 * sizes.back();
      const std::vector<std::pair<std::string, Json>> studies = {
          {"Thermal", {{"name", "Thermal"}, {"type", "thermal"}, {"mesh", mesh}, {"constraints", hot}, {"loads", Json::array()}}},
          {"Static coarse", {{"name", "Static coarse"}, {"mesh", coarse}, {"constraints", held}, {"loads", pushed}}},
          {"Modes coarse", {{"name", "Modes coarse"}, {"type", "modal"}, {"mesh", coarse}, {"constraints", Json::array()}, {"modes", {{"count", 10}}}}},
          {"Static", {{"name", "Static"}, {"mesh", mesh}, {"constraints", held}, {"loads", pushed}}}};
      for (const auto& [name, study] : studies) {
        if (!only.empty() && std::ranges::find(only, name) == only.end()) {
          continue;
        }
        if (const Json saved = call(session, "study.save", {{"doc", part}, {"study", study}}); saved.contains("error")) {
          std::printf("  %s refused: %s\n", name.c_str(), saved["error"].dump().c_str());
          status = 1;
          continue;
        }
        std::size_t studyNodes = 0;
        for (const Json& body : call(session, "mesh.generate", {{"doc", part}, {"study", name}}).value("bodies", Json::array())) {
          studyNodes += body.value("nodes", std::size_t{0});
        }
        clock.flush();
        std::printf("  %s: %zu nodes\n", name.c_str(), studyNodes);
        const bool bySetup = !setups.empty() && name.starts_with("Static");
        std::vector<std::size_t> runs = {1, 0};
        if (bySetup) {
          runs.assign(setups.size(), 0);
        }
        for (std::size_t run = 0; run < runs.size(); ++run) {
          const std::size_t threads = runs[run];
          if (bySetup) {
            ::setenv("MONGE3D_ITERATIVE", setups[run].c_str(), 1);
            std::printf("  setup %s\n", setups[run].c_str());
          }
          Json params = {{"doc", part}, {"study", name}};
          if (threads > 0) {
            params["threads"] = threads;
          } else {
            // Changed in a name, or by one mode more, so that the results kept by the first run are not taken.
            Json again = study;
            if (again["constraints"].empty()) {
              again["modes"]["count"] = 11;
            } else {
              again["constraints"][0]["name"] = again["constraints"][0]["name"].get<std::string>() + " again " + std::to_string(run);
            }
            call(session, "study.save", {{"doc", part}, {"study", again}});
          }
          // The coarse static study factored on one thread, so that the iterative solve after it is checked on the same mesh.
          const bool direct = threads > 0 && name == "Static coarse" && !bySetup;
          if (direct) {
            ::setenv("MONGE3D_DIRECT_LIMIT", "100000000", 1);
          }
          resetPeak();
          start = std::chrono::steady_clock::now();
          const double cpu = cpuSeconds();
          const Json solved = call(session, "solve.run", params);
          clock.flush();
          const double seconds = secondsSince(start);
          if (direct) {
            ::unsetenv("MONGE3D_DIRECT_LIMIT");
          }
          if (solved.contains("error")) {
            std::printf("  %s: %s\n", name.c_str(), solved["error"].dump().substr(0, 300).c_str());
            status = 1;
            break;
          }
          const Json& summary = solved.contains("summary") ? solved["summary"] : solved;
          std::printf("  %s threads %s: %.2f s, cores %.2f, method %s, %s iterations, residual %s, peak %ld MB, peak of this solve %ld MB\n", name.c_str(),
                      threads > 0 ? std::to_string(threads).c_str() : "all", seconds, (cpuSeconds() - cpu) / seconds, summary.value("method", Json()).dump().c_str(),
                      summary.value("iterations", Json()).dump().c_str(), summary.value("residual", Json()).dump().c_str(), peakMegabytes(), peakSinceReset());
          if (summary.contains("glue")) {
            std::printf("    glue %s\n", summary["glue"].dump().c_str());
          }
          if (summary.contains("fields")) {
            for (const char* f : {"displacement", "vonMises"}) {
              std::printf("    %s max %s\n", f, summary["fields"].value(f, Json::object()).value("max", Json()).dump().c_str());
            }
          }
        }
        const std::string field = name == "Thermal" ? "temperature" : name.starts_with("Modes") ? "displacement" : "vonMises";
        start = std::chrono::steady_clock::now();
        const Json values = call(session, "results.field", {{"doc", part}, {"study", name}, {"field", field}});
        std::printf("  results.field %s %.2f s, %.1f MB of JSON, max %s\n", field.c_str(), secondsSince(start), static_cast<double>(values.dump().size()) / 1e6,
                    values.value("max", Json()).dump().c_str());
        if (field == "vonMises") {
          const Json moved = call(session, "results.field", {{"doc", part}, {"study", name}, {"field", "displacement"}});
          std::printf("  results.field displacement max %s\n", moved.value("max", Json()).dump().c_str());
        }
      }
    }
  }
  return status;
}

// Each square cell of a cube face as two triangles, counterclockwise seen from outside.
std::string cubeStl(int cells) {
  std::string bytes(80, ' ');
  const auto count = static_cast<std::uint32_t>(12 * cells * cells);
  bytes.append(reinterpret_cast<const char*>(&count), 4);
  const auto put = [&](const std::array<std::array<float, 3>, 3>& corners) {
    bytes.append(12, '\0');
    for (const auto& corner : corners) {
      bytes.append(reinterpret_cast<const char*>(corner.data()), 12);
    }
    bytes.append(2, '\0');
  };
  const auto n = static_cast<float>(cells);
  for (int axis = 0; axis < 3; ++axis) {
    const int u = (axis + 1) % 3;
    const int v = (axis + 2) % 3;
    for (const float side : {0.0F, n}) {
      for (int i = 0; i < cells; ++i) {
        for (int j = 0; j < cells; ++j) {
          const auto at = [&](int du, int dv) {
            std::array<float, 3> point{};
            point[static_cast<std::size_t>(axis)] = side;
            point[static_cast<std::size_t>(u)] = static_cast<float>(i + du);
            point[static_cast<std::size_t>(v)] = static_cast<float>(j + dv);
            return point;
          };
          if (side > 0.0F) {
            put({at(0, 0), at(1, 0), at(1, 1)});
            put({at(0, 0), at(1, 1), at(0, 1)});
          } else {
            put({at(0, 0), at(1, 1), at(1, 0)});
            put({at(0, 0), at(0, 1), at(1, 1)});
          }
        }
      }
    }
  }
  return bytes;
}

int stl(int argc, char** argv) {
  // Line by line: a run killed for memory still shows the stages it went through.
  std::setvbuf(stdout, nullptr, _IOLBF, 0);
  int status = 0;
  for (int k = 2; k < argc; ++k) {
    const int cells = std::stoi(argv[k]);
    const std::string file = cubeStl(cells);
    std::printf("== cube of %d cells: %d triangles, %.1f MB\n", cells, 12 * cells * cells, static_cast<double>(file.size()) / 1e6);
    auto start = std::chrono::steady_clock::now();
    model::Document document;
    document.add("importedBody", {{"format", "stl"}, {"content", kernel::base64Of(file)}, {"units", "mm"}, {"convert", false}});
    const kernel::Solid& solid = document.bodies().front().solid;
    std::printf("import %.2f s, peak %ld MB, %zu faces, display simplified %d\n", secondsSince(start), peakMegabytes(), solid.faceNames().size(),
                solid.simplifiedDisplay() ? 1 : 0);
    start = std::chrono::steady_clock::now();
    const kernel::Mesh mesh = model::meshOf(document.bodies(), 0.1);
    std::printf("display %.2f s, %zu triangles, %zu edges drawn, peak %ld MB\n", secondsSince(start), mesh.indices.size() / 3, mesh.edgeRanges.size() / 3,
                peakMegabytes());
    start = std::chrono::steady_clock::now();
    const kernel::FacetMeasures measures = kernel::facetMeasures(solid.facetMesh());
    const double exact = static_cast<double>(cells) * cells * cells;
    std::printf("measure %.2f s, %zu triangles, closed %d, volume %.6f (exact %.0f), peak %ld MB\n", secondsSince(start), measures.triangles,
                measures.closed ? 1 : 0, measures.volume, exact, peakMegabytes());
    start = std::chrono::steady_clock::now();
    const std::array<const kernel::Solid*, 1> solids{&solid};
    const std::vector<std::byte> exported = kernel::exportStl(solids, 0.1, true);
    std::uint32_t written = 0;
    std::memcpy(&written, exported.data() + 80, 4);
    std::printf("export %.2f s, %u triangles, peak %ld MB\n", secondsSince(start), written, peakMegabytes());
    if (measures.triangles != 12 * static_cast<std::size_t>(cells) * static_cast<std::size_t>(cells) || written != measures.triangles || std::abs(measures.volume - exact) > 1e-6 * exact) {
      status = 1;
    }
  }
  return status;
}

// A closed STL of about `triangles` triangles: `torus`, a ring whose surface ripples (an organic print),
// or `studs`, a block of small separate cubes (a part of many small features). Each corner is computed
// once, so that equal corners are equal numbers.
std::string shapeStl(const std::string& shape, std::size_t triangles, bool ascii) {
  using Corner = std::array<float, 3>;
  std::vector<std::array<Corner, 3>> facets;
  facets.reserve(triangles + 64);
  if (shape == "torus") {
    const auto minor = static_cast<std::size_t>(std::max(8.0, std::sqrt(static_cast<double>(triangles) / 4.0)));
    const std::size_t major = std::max<std::size_t>(8, triangles / (2 * minor));
    std::vector<Corner> grid(major * minor);
    const double pi = std::acos(-1.0);
    for (std::size_t i = 0; i < major; ++i) {
      for (std::size_t j = 0; j < minor; ++j) {
        const double u = 2 * pi * static_cast<double>(i) / static_cast<double>(major);
        const double v = 2 * pi * static_cast<double>(j) / static_cast<double>(minor);
        const double r = 12.0 * (1.0 + 0.08 * std::sin(std::floor(static_cast<double>(major) / 10.0) * u) * std::sin(std::floor(static_cast<double>(minor) / 10.0) * v));
        grid[i * minor + j] = {static_cast<float>((40.0 + r * std::cos(v)) * std::cos(u)), static_cast<float>((40.0 + r * std::cos(v)) * std::sin(u)),
                               static_cast<float>(r * std::sin(v))};
      }
    }
    for (std::size_t i = 0; i < major; ++i) {
      for (std::size_t j = 0; j < minor; ++j) {
        const Corner& a = grid[i * minor + j];
        const Corner& b = grid[((i + 1) % major) * minor + j];
        const Corner& c = grid[((i + 1) % major) * minor + (j + 1) % minor];
        const Corner& d = grid[i * minor + (j + 1) % minor];
        facets.push_back({a, b, c});
        facets.push_back({a, c, d});
      }
    }
  } else {
    const auto side = static_cast<std::size_t>(std::max(1.0, std::cbrt(static_cast<double>(triangles) / 12.0)));
    for (std::size_t n = 0; n < side * side * side; ++n) {
      const std::size_t row = n / side % side;
      const std::size_t layer = n / side / side;
      const Corner low{static_cast<float>(3 * (n % side)), static_cast<float>(3 * row), static_cast<float>(3 * layer)};
      const auto at = [&](int x, int y, int z) {
        return Corner{low[0] + 2.0F * static_cast<float>(x), low[1] + 2.0F * static_cast<float>(y), low[2] + 2.0F * static_cast<float>(z)};
      };
      const std::array<Corner, 8> p{at(0, 0, 0), at(1, 0, 0), at(1, 1, 0), at(0, 1, 0), at(0, 0, 1), at(1, 0, 1), at(1, 1, 1), at(0, 1, 1)};
      for (const auto& q : std::array<std::array<std::size_t, 4>, 6>{{{0, 3, 2, 1}, {4, 5, 6, 7}, {0, 1, 5, 4}, {1, 2, 6, 5}, {2, 3, 7, 6}, {3, 0, 4, 7}}}) {
        facets.push_back({p[q[0]], p[q[1]], p[q[2]]});
        facets.push_back({p[q[0]], p[q[2]], p[q[3]]});
      }
    }
  }
  std::string bytes;
  if (ascii) {
    bytes = "solid " + shape + "\n";
    std::array<char, 160> line{};
    for (const auto& facet : facets) {
      bytes += "facet normal 0 0 0\n outer loop\n";
      for (const Corner& corner : facet) {
        std::snprintf(line.data(), line.size(), "  vertex %.9g %.9g %.9g\n", static_cast<double>(corner[0]), static_cast<double>(corner[1]),
                      static_cast<double>(corner[2]));
        bytes += line.data();
      }
      bytes += " endloop\nendfacet\n";
    }
    bytes += "endsolid " + shape + "\n";
    return bytes;
  }
  bytes.assign(80, ' ');
  const auto count = static_cast<std::uint32_t>(facets.size());
  bytes.append(reinterpret_cast<const char*>(&count), 4);
  for (const auto& facet : facets) {
    bytes.append(12, '\0');
    for (const Corner& corner : facet) {
      bytes.append(reinterpret_cast<const char*>(corner.data()), 12);
    }
    bytes.append(2, '\0');
  }
  return bytes;
}

// Usage: import-timing --stl-session <torus|studs>:<triangles>[:ascii]...
// The import of each STL as the page makes it, request by request with the size of each answer, then the
// kernel stages of the same file one by one, and the measures a change must keep.
int stlSession(int argc, char** argv) {
  std::setvbuf(stdout, nullptr, _IOLBF, 0);
  for (int k = 2; k < argc; ++k) {
    const std::string spec = argv[k];
    const std::size_t colon = spec.find(':');
    const std::string shape = spec.substr(0, colon);
    const std::size_t wanted = std::stoul(spec.substr(colon + 1));
    const bool ascii = spec.ends_with(":ascii");
    auto start = std::chrono::steady_clock::now();
    const std::string file = shapeStl(shape, wanted, ascii);
    std::printf("== %s: %.1f MB, generated in %.2f s\n", spec.c_str(), static_cast<double>(file.size()) / 1e6, secondsSince(start));
    protocol::Session session("timing");
    const auto send = [&](const char* label, const std::vector<std::byte>& request) {
      const auto begin = std::chrono::steady_clock::now();
      auto response = session.handle(request);
      std::printf("  %-24s %8.2f s %9.1f MB answered, peak %ld MB\n", label, secondsSince(begin), static_cast<double>(response.size()) / 1e6, peakMegabytes());
      return response;
    };
    const auto callOf = [&](const char* label, const std::string& method, const Json& params) {
      protocol::Writer out;
      out.u32(1);
      out.u16(static_cast<std::uint16_t>(protocol::Opcode::Call));
      out.u16(0);
      const auto begin = std::chrono::steady_clock::now();
      const std::string text = Json{{"method", method}, {"params", params}}.dump();
      if (method == "feature.add") {
        std::printf("  %-24s %8.2f s %9.1f MB asked\n", "request written", secondsSince(begin), static_cast<double>(text.size()) / 1e6);
      }
      out.string(text);
      const auto response = send(label, out.take());
      protocol::Reader reader(response);
      reader.u32();
      const std::uint16_t status = reader.u16();
      reader.u16();
      const std::string answer = reader.string();
      if (status != 0) {
        std::printf("  %s failed: %s\n", label, answer.c_str());
        return Json();
      }
      return Json::parse(answer);
    };
    const auto binary = [&](const char* label, protocol::Opcode opcode, std::uint32_t doc, bool wireframe) {
      protocol::Writer out;
      out.u32(2);
      out.u16(static_cast<std::uint16_t>(opcode));
      out.u16(0);
      out.u32(doc);
      out.u32(0);
      if (wireframe) {
        out.u32(0);
      }
      out.f64(0.08);
      return send(label, out.take());
    };
    start = std::chrono::steady_clock::now();
    const auto doc = callOf("doc.create", "doc.create", {{"name", "model1"}}).at("doc").get<std::uint32_t>();
    callOf("feature.add (import)", "feature.add",
           {{"doc", doc}, {"type", "importedBody"}, {"params", {{"format", "stl"}, {"content", kernel::base64Of(file)}, {"units", "mm"}, {"convert", false}}}});
    const Json state = callOf("doc.state", "doc.state", {{"doc", doc}});
    for (const Json& feature : state.value("features", Json::array())) {
      std::printf("  info %s\n", feature.value("info", Json::object()).dump().c_str());
    }
    const auto drawn = binary("Tessellate", protocol::Opcode::Tessellate, doc, false);
    callOf("doc.names", "doc.names", {{"doc", doc}});
    binary("TessellateWireframe", protocol::Opcode::TessellateWireframe, doc, true);
    callOf("session.save (history)", "session.save", {{"history", true}, {"kept", true}, {"knownContents", Json::array()}});
    std::printf("  %-24s %8.2f s\n", "import as the page asks", secondsSince(start));
    const Json measured = callOf("measure.body", "measure.body", {{"doc", doc}});
    callOf("doc.undo", "doc.undo", {{"doc", doc}});
    callOf("doc.redo", "doc.redo", {{"doc", doc}});
    callOf("doc.save", "doc.save", {{"doc", doc}});

    const auto stage = [&](const char* label, auto&& run) {
      const auto begin = std::chrono::steady_clock::now();
      auto value = run();
      std::printf("  kernel %-17s %8.2f s, peak %ld MB\n", label, secondsSince(begin), peakMegabytes());
      return value;
    };
    const std::string encoded = kernel::base64Of(file);
    stage("base64 decode", [&] { return kernel::bytesOfBase64(encoded)->size(); });
    const kernel::FacetMesh mesh = stage("read and weld", [&] { return kernel::readStl(file, 1.0); });
    const kernel::FacetMeasures measures = stage("measures", [&] { return kernel::facetMeasures(mesh); });
    stage("decimate", [&] { return kernel::decimated(mesh, kernel::facetLimits().display).triangles.size(); });
    const kernel::Solid solid = stage("facet body", [&] { return kernel::Solid::facets(mesh, "facet:t"); });
    stage("tessellate", [&] { return solid.tessellate(0.08).indices.size(); });
    const std::vector<bool> folds = stage("fold edges", [&] { return solid.foldEdges(kernel::facetFeatureAngle); });
    stage("face names", [&] { return solid.faceNames().size(); });
    const std::size_t edges = stage("edge names", [&] { return solid.edgeNames().size(); });
    stage("vertex names", [&] { return solid.vertexNames().size(); });
    stage("facet mesh back", [&] { return solid.facetMesh().triangles.size(); });
    // The counts a faster import must keep, read from the Tessellate answer as `writeMesh` orders it.
    protocol::Reader reader(drawn);
    reader.u32();
    reader.u16();
    reader.u16();
    reader.array<std::uint32_t>();
    const std::size_t drawnEdges = reader.array<std::uint32_t>().size() / 3;
    reader.array<float>();
    reader.array<float>();
    const std::size_t drawnTriangles = reader.array<std::uint32_t>().size() / 3;
    std::printf("  keep: %zu triangles, %zu degenerate, closed %d, volume %.6f, area %.6f, %zu edges, %zu fold, drawn %zu triangles %zu edges, measure %s\n",
                measures.triangles, mesh.degenerate, measures.closed ? 1 : 0, measures.volume, measures.area, edges,
                static_cast<std::size_t>(std::count(folds.begin() + 1, folds.end(), true)), drawnTriangles, drawnEdges, measured.dump().substr(0, 300).c_str());
    const kernel::ShapeStats given = solid.stats();
    const kernel::ShapeStats integrated = stage("faces integrated", [&] { return solid.detached().stats(); });
    std::printf("  stats given: volume %.6f area %.6f valid %d; by the faces: volume %.6f area %.6f valid %d\n", given.volume, given.area,
                given.valid ? 1 : 0, integrated.volume, integrated.area, integrated.valid ? 1 : 0);
  }
  return 0;
}

// A box of n x n x n cubes, each split into six tetrahedra about its diagonal; the mesher numbers nodes from 1.
simulation::TetMesh cubeMesh(simulation::Vec3 low, double side, std::size_t n) {
  const auto at = [&](std::size_t i, std::size_t j, std::size_t k) { return static_cast<std::uint32_t>(1 + i + (2 * n + 1) * (j + (2 * n + 1) * k)); };
  simulation::TetMesh mesh;
  for (std::size_t k = 0; k <= 2 * n; ++k) {
    for (std::size_t j = 0; j <= 2 * n; ++j) {
      for (std::size_t i = 0; i <= 2 * n; ++i) {
        const double step = side / static_cast<double>(2 * n);
        mesh.nodes.push_back({low[0] + step * static_cast<double>(i), low[1] + step * static_cast<double>(j), low[2] + step * static_cast<double>(k)});
      }
    }
  }
  constexpr std::array<std::array<std::size_t, 3>, 6> orders = {{{0, 1, 2}, {0, 2, 1}, {1, 0, 2}, {1, 2, 0}, {2, 0, 1}, {2, 1, 0}}};
  constexpr std::array<std::array<std::size_t, 2>, 6> edges = {{{0, 1}, {0, 2}, {0, 3}, {1, 2}, {1, 3}, {2, 3}}};
  std::vector<std::array<std::uint32_t, 10>> raw;
  for (std::size_t k = 0; k < n; ++k) {
    for (std::size_t j = 0; j < n; ++j) {
      for (std::size_t i = 0; i < n; ++i) {
        for (const auto& order : orders) {
          std::array<std::array<std::size_t, 3>, 4> corner{};
          corner[0] = {2 * i, 2 * j, 2 * k};
          for (std::size_t v = 1; v < 4; ++v) {
            corner[v] = corner[v - 1];
            corner[v][order[v - 1]] += 2;
          }
          std::array<std::uint32_t, 10> tet{};
          for (std::size_t v = 0; v < 4; ++v) {
            tet[v] = at(corner[v][0], corner[v][1], corner[v][2]);
          }
          for (std::size_t e = 0; e < 6; ++e) {
            const auto& a = corner[edges[e][0]];
            const auto& b = corner[edges[e][1]];
            tet[4 + e] = at((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
          }
          raw.push_back(tet);
        }
      }
    }
  }
  simulation::finishMesh(mesh, raw);
  return mesh;
}

simulation::Triangles onLevel(const simulation::TetMesh& mesh, std::uint32_t body, double z) {
  simulation::Triangles found;
  for (std::size_t t = 0; t < mesh.boundary.size(); ++t) {
    const auto& tri = mesh.boundary[t];
    if (std::all_of(tri.begin(), tri.begin() + 3, [&](std::uint32_t node) { return std::abs(mesh.nodes[node][2] - z) < 1e-9; })) {
      found.emplace_back(body, static_cast<std::uint32_t>(t));
    }
  }
  return found;
}

int glued(int argc, char** argv) {
  std::setvbuf(stdout, nullptr, _IOLBF, 0);
  if (argc < 4) {
    std::printf("usage: import-timing --glued <blocks> <cells> [--ties] [--iterative <setup>]...\n");
    return 2;
  }
  const auto blocks = static_cast<std::size_t>(std::max(1L, std::strtol(argv[2], nullptr, 10)));
  const auto cells = static_cast<std::size_t>(std::max(1L, std::strtol(argv[3], nullptr, 10)));
  std::vector<std::string> setups;
  bool tiesOnly = false;
  for (int k = 4; k < argc; ++k) {
    if (std::string(argv[k]) == "--ties") {
      tiesOnly = true;
    } else if (k + 1 < argc) {
      setups.emplace_back(argv[++k]);
    }
  }
  if (setups.empty()) {
    setups.emplace_back("");
  }
  std::vector<simulation::TetMesh> meshes;
  meshes.reserve(blocks);
  std::size_t nodes = 0;
  for (std::size_t b = 0; b < blocks; ++b) {
    meshes.push_back(cubeMesh({0, 0, 10.0 * static_cast<double>(b)}, 10.0, cells + b % 2));
    nodes += meshes.back().nodes.size();
  }
  const simulation::Material steel{.youngsModulus = 210000.0, .poissonRatio = 0.3, .density = 7.85e-9};
  std::vector<simulation::Body> bodies;
  std::vector<simulation::Glue> glues;
  for (std::size_t b = 0; b < blocks; ++b) {
    bodies.push_back({.name = "Block " + std::to_string(b + 1), .mesh = &meshes[b], .material = steel});
    if (b > 0) {
      const auto z = 10.0 * static_cast<double>(b);
      glues.push_back({.name = "Glue " + std::to_string(b), .source = onLevel(meshes[b - 1], static_cast<std::uint32_t>(b - 1), z),
                       .target = onLevel(meshes[b], static_cast<std::uint32_t>(b), z), .searchDistance = 0.01});
    }
  }
  simulation::Constraint foot;
  foot.name = "Foot";
  foot.triangles = onLevel(meshes[0], 0, 0.0);
  foot.components = {0.0, 0.0, 0.0};
  simulation::Load push;
  push.kind = simulation::Load::Kind::Force;
  push.triangles = onLevel(meshes.back(), static_cast<std::uint32_t>(blocks - 1), 10.0 * static_cast<double>(blocks));
  push.vector = {100.0, 0.0, 100.0};
  std::printf("%zu glued blocks of %zu and %zu cells a side, %zu nodes\n", blocks, cells, cells + 1, nodes);
  simulation::SolveOptions options;
  options.threads = kernel::detail::workerThreads();
  options.directLimit = 0;
  // No room to factor: a setup that does not converge says so instead of being factored.
  options.memoryBudget = 1;
  StageClock clock;
  options.progress = [&clock](const char* stage, std::size_t, std::size_t) {
    if (stage != clock.stage) {
      clock.enter(stage);
    }
  };
  std::printf("threads %zu\n", options.threads);
  for (const std::string& setup : setups) {
    for (const char* glueMode : {"ties", "penalty"}) {
      if (tiesOnly && std::string_view(glueMode) == "penalty") {
        continue;
      }
      ::setenv("MONGE3D_ITERATIVE", setup.c_str(), 1);
      ::setenv("MONGE3D_GLUE", glueMode, 1);
      resetPeak();
      const auto start = std::chrono::steady_clock::now();
      const double cpu = cpuSeconds();
      try {
        const simulation::Results results = simulation::solve(bodies, {foot}, {push}, options, glues);
        clock.flush();
        double largest = 0.0;
        for (const auto& field : results.displacement) {
          for (const simulation::Vec3& d : field) {
            largest = std::max(largest, std::sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]));
          }
        }
        const double seconds = secondsSince(start);
        std::printf("  setup '%s', glue %s: %s, %zu iterations, residual %.2e, %.2f s, cores %.2f, peak %ld MB, max displacement %.9g\n", setup.c_str(), glueMode,
                    results.method.c_str(), results.iterations, results.residual, seconds, (cpuSeconds() - cpu) / seconds, peakSinceReset(), largest);
      } catch (const std::exception& error) {
        std::printf("  setup '%s', glue %s: %s (%.2f s)\n", setup.c_str(), glueMode, error.what(), secondsSince(start));
      }
    }
  }
  // Then factored, where the memory free allows.
  {
    ::unsetenv("MONGE3D_ITERATIVE");
    ::setenv("MONGE3D_GLUE", "ties", 1);
    options.memoryBudget = 0;
    options.staticDirectLimit = static_cast<std::size_t>(-1);
    resetPeak();
    const auto start = std::chrono::steady_clock::now();
    try {
      const simulation::Results results = simulation::solve(bodies, {foot}, {push}, options, glues);
      clock.flush();
      std::printf("  factored, glue ties: %s, %.2f s, peak %ld MB\n", results.method.c_str(), secondsSince(start), peakSinceReset());
    } catch (const std::exception& error) {
      std::printf("  factored, glue ties: %s (%.2f s)\n", error.what(), secondsSince(start));
    }
  }
  return 0;
}

// `--convergence <label> <size mm | auto> <span angle> <file> [K=V...]`: the timing study meshed at one
// size and span angle and solved; its surface (body, position, von Mises, displacement, and whether the
// vertex lies on a held, loaded or glued face) is written to `<label>.txt` in the current directory.
int convergence(int argc, char** argv) {
  std::setvbuf(stdout, nullptr, _IOLBF, 0);
  if (argc < 6) {
    std::printf("usage: --convergence <label> <size|auto> <span> <file> [K=V...]\n");
    return 2;
  }
  const std::string label = argv[2];
  const std::string size = argv[3];
  for (int k = 6; k < argc; ++k) {
    ::putenv(argv[k]);
  }
  std::ostringstream read;
  read << std::ifstream(argv[5], std::ios::binary).rdbuf();
  protocol::Session session("timing");
  const Json doc = call(session, "doc.create", {{"name", "model1"}});
  const Json done = call(session, "doc.importStep", {{"doc", doc.at("doc")}, {"content", read.str()}});
  if (done.contains("error")) {
    std::printf("%s: %s\n", argv[5], done["error"].dump().c_str());
    return 1;
  }
  const Json part = done.value("documents", Json::array()).empty() ? doc.at("doc") : done["documents"][0];
  Json bodies = Json::array();
  for (const Json& body : call(session, "doc.state", {{"doc", part}}).value("bodies", Json::array())) {
    bodies.push_back(body["name"]);
  }
  const Json steel = {{"name", "Timing steel"}, {"category", "Steel"}, {"density", 7850.0}, {"youngsModulus", 210.0e9}, {"poissonRatio", 0.3},
                      {"thermalExpansion", 12e-6}, {"thermalConductivity", 50.0}, {"specificHeat", 460.0}, {"color", {0.5, 0.5, 0.5}}};
  call(session, "material.save", {{"doc", part}, {"material", steel}});
  call(session, "material.assign", {{"doc", part}, {"bodies", bodies}, {"material", "Timing steel"}});
  const Json mesh = {{"size", size == "auto" ? Json() : Json(std::stod(size))}, {"spanAngle", argv[4]}, {"controls", Json::array()}};
  call(session, "study.save", {{"doc", part}, {"study", {{"name", "Static"}, {"mesh", mesh}}}});
  auto start = std::chrono::steady_clock::now();
  const Json meshed = call(session, "mesh.generate", {{"doc", part}, {"study", "Static"}});
  const double meshSeconds = secondsSince(start);
  if (meshed.contains("error") || !meshed["failed"].empty()) {
    std::printf("%s: meshing failed: %s\n", label.c_str(), meshed.dump().substr(0, 400).c_str());
    return 1;
  }
  std::size_t elements = 0;
  for (const Json& body : meshed["bodies"]) {
    elements += body.value("elements", std::size_t{0});
  }
  // Each body held on its first face and pushed on its last, as `solves` does: faces in B-rep order.
  std::map<std::string, std::pair<std::string, std::string>> ends;
  const Json meshedSurface = call(session, "mesh.surface", {{"doc", part}, {"study", "Static"}});
  for (const Json& face : meshedSurface["faces"]) {
    if (face["face"].is_string()) {
      auto& [firstFace, lastFace] = ends[face["body"].get<std::string>()];
      if (firstFace.empty()) {
        firstFace = face["face"].get<std::string>();
      }
      lastFace = face["face"].get<std::string>();
    }
  }
  Json held = Json::array();
  Json pushed = Json::array();
  std::set<std::string> excluded;
  for (const auto& [body, faces] : ends) {
    held.push_back({{"name", "Held " + body}, {"type", "userDefined"}, {"faces", {faces.first}}, {"dofs", {0.0, 0.0, 0.0}}});
    pushed.push_back({{"name", "Push " + body}, {"type", "force"}, {"faces", {faces.second}}, {"mode", "components"}, {"components", {0.0, 0.0, 100.0}}});
    excluded.insert(faces.first);
    excluded.insert(faces.second);
  }
  const Json study = {{"name", "Static"}, {"mesh", mesh}, {"constraints", held}, {"loads", pushed}};
  if (const Json saved = call(session, "study.save", {{"doc", part}, {"study", study}}); saved.contains("error")) {
    std::printf("%s refused: %s\n", label.c_str(), saved["error"].dump().c_str());
    return 1;
  }
  for (const Json& pair : call(session, "study.gluing", {{"doc", part}, {"study", "Static"}}).value("pairs", Json::array())) {
    excluded.insert(pair["source"].get<std::string>());
    excluded.insert(pair["target"].get<std::string>());
  }
  resetPeak();
  start = std::chrono::steady_clock::now();
  const Json solved = call(session, "solve.run", {{"doc", part}, {"study", "Static"}});
  const double solveSeconds = secondsSince(start);
  const long peak = peakSinceReset();
  if (solved.contains("error")) {
    std::printf("%s: %s\n", label.c_str(), solved["error"].dump().substr(0, 300).c_str());
    return 1;
  }
  const Json surface = call(session, "mesh.surface", {{"doc", part}, {"study", "Static"}});
  const Json stress = call(session, "results.field", {{"doc", part}, {"study", "Static"}, {"field", "vonMises"}});
  const Json moved = call(session, "results.field", {{"doc", part}, {"study", "Static"}, {"field", "displacement"}});
  const Json& positions = surface["positions"];
  const std::size_t vertices = positions.size() / 3;
  std::vector<std::size_t> bodyOf(vertices, 0);
  std::vector<int> onExcluded(vertices, 0);
  for (std::size_t b = 0; b < surface["bodies"].size(); ++b) {
    const auto from = surface["bodies"][b]["firstVertex"].get<std::size_t>();
    std::fill_n(bodyOf.begin() + static_cast<std::ptrdiff_t>(from), surface["bodies"][b]["vertexCount"].get<std::size_t>(), b);
  }
  for (const Json& face : surface["faces"]) {
    if (!face["face"].is_string() || !excluded.contains(face["face"].get<std::string>())) {
      continue;
    }
    const auto from = face["firstTriangle"].get<std::size_t>();
    for (std::size_t t = from; t < from + face["triangleCount"].get<std::size_t>(); ++t) {
      for (std::size_t c = 0; c < 3; ++c) {
        onExcluded[surface["triangles"][3 * t + c].get<std::size_t>()] = 1;
      }
    }
  }
  const Json& summary = solved.contains("summary") ? solved["summary"] : solved;
  const Json head = {{"label", label},
                     {"size", meshed["bodies"][0].value("size", 0.0)},
                     {"span", argv[4]},
                     {"elements", elements},
                     {"unknowns", summary.value("unknowns", Json())},
                     {"meshSeconds", meshSeconds},
                     {"solveSeconds", solveSeconds},
                     {"peakMB", peak},
                     {"method", summary.value("method", Json())},
                     {"iterations", summary.value("iterations", Json())},
                     {"glue", summary.value("glue", Json())},
                     {"displacementMax", summary["fields"]["displacement"].value("max", 0.0)},
                     {"vonMisesMax", summary["fields"]["vonMises"].value("max", 0.0)}};
  std::ofstream out(label + ".txt");
  out << head.dump() << "\n";
  out.precision(9);
  for (std::size_t v = 0; v < vertices; ++v) {
    out << bodyOf[v] << ' ' << positions[3 * v].get<double>() << ' ' << positions[3 * v + 1].get<double>() << ' ' << positions[3 * v + 2].get<double>() << ' '
        << stress["values"][v].get<double>() << ' ' << moved["values"][v].get<double>() << ' ' << onExcluded[v] << '\n';
  }
  out << "triangles";
  for (const Json& index : surface["triangles"]) {
    out << ' ' << index.get<std::size_t>();
  }
  out << '\n';
  std::printf("%s\n", head.dump().c_str());
  return 0;
}

struct Surface {
  Json head;
  std::vector<std::size_t> body;
  std::vector<std::array<double, 3>> at;
  std::vector<double> stress;
  std::vector<double> moved;
  std::vector<int> excluded;
  std::vector<std::array<std::size_t, 3>> triangles;
};

Surface surfaceFile(const std::string& path) {
  Surface s;
  std::ifstream in(path);
  std::string line;
  std::getline(in, line);
  s.head = Json::parse(line);
  while (std::getline(in, line) && !line.starts_with("triangles")) {
    std::istringstream row(line);
    std::size_t body = 0;
    std::array<double, 3> p{};
    double vm = 0;
    double u = 0;
    int ex = 0;
    row >> body >> p[0] >> p[1] >> p[2] >> vm >> u >> ex;
    s.body.push_back(body);
    s.at.push_back(p);
    s.stress.push_back(vm);
    s.moved.push_back(u);
    s.excluded.push_back(ex);
  }
  std::istringstream row(line.size() > 9 ? line.substr(9) : std::string());
  std::array<std::size_t, 3> t{};
  while (row >> t[0] >> t[1] >> t[2]) {
    s.triangles.push_back(t);
  }
  return s;
}

using Point = std::array<double, 3>;

double distance(const Point& a, const Point& b) { return std::hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }

// A field at a point: linear on the closest surface triangle of the body, at its closest point.
double fieldAt(const Surface& s, std::size_t body, const Point& p, const std::vector<double>& values) {
  const auto sub = [](const Point& a, const Point& b) { return Point{a[0] - b[0], a[1] - b[1], a[2] - b[2]}; };
  const auto dot = [](const Point& a, const Point& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; };
  double best = 1e300;
  double value = 0;
  for (const auto& t : s.triangles) {
    if (s.body[t[0]] != body) {
      continue;
    }
    const Point& a = s.at[t[0]];
    const Point e1 = sub(s.at[t[1]], a);
    const Point e2 = sub(s.at[t[2]], a);
    const Point w = sub(p, a);
    const double d11 = dot(e1, e1);
    const double d12 = dot(e1, e2);
    const double d22 = dot(e2, e2);
    const double det = d11 * d22 - d12 * d12;
    if (!(det > 0)) {
      continue;
    }
    const double u = std::clamp((d22 * dot(w, e1) - d12 * dot(w, e2)) / det, 0.0, 1.0);
    const double v = std::clamp((d11 * dot(w, e2) - d12 * dot(w, e1)) / det, 0.0, 1.0 - u);
    const Point q{a[0] + u * e1[0] + v * e2[0], a[1] + u * e1[1] + v * e2[1], a[2] + u * e1[2] + v * e2[2]};
    if (const double d = distance(p, q); d < best) {
      best = d;
      value = (1 - u - v) * values[t[0]] + u * values[t[1]] + v * values[t[2]];
    }
  }
  return value;
}

// `--probes <reference.txt> <run.txt...>`: probe points chosen on the reference at least 2 % of the
// part's diagonal from any held, loaded or glued face, then read on every run.
int probes(int argc, char** argv) {
  const Surface ref = surfaceFile(argv[2]);
  Point lo{1e300, 1e300, 1e300};
  Point hi{-1e300, -1e300, -1e300};
  for (const Point& p : ref.at) {
    for (std::size_t c = 0; c < 3; ++c) {
      lo[c] = std::min(lo[c], p[c]);
      hi[c] = std::max(hi[c], p[c]);
    }
  }
  const double clearance = 0.02 * distance(lo, hi);
  using Cell = std::array<long, 3>;
  const auto cellOf = [&](const Point& p) {
    return Cell{std::lround(std::floor(p[0] / clearance)), std::lround(std::floor(p[1] / clearance)), std::lround(std::floor(p[2] / clearance))};
  };
  std::map<Cell, std::vector<std::size_t>> grid;
  for (std::size_t v = 0; v < ref.at.size(); ++v) {
    if (ref.excluded[v] != 0) {
      grid[cellOf(ref.at[v])].push_back(v);
    }
  }
  const auto nearExcluded = [&](std::size_t v) {
    const Cell c = cellOf(ref.at[v]);
    for (long i = -1; i <= 1; ++i) {
      for (long j = -1; j <= 1; ++j) {
        for (long k = -1; k <= 1; ++k) {
          const auto it = grid.find(Cell{c[0] + i, c[1] + j, c[2] + k});
          if (it != grid.end() && std::ranges::any_of(it->second, [&](std::size_t w) { return distance(ref.at[w], ref.at[v]) < clearance; })) {
            return true;
          }
        }
      }
    }
    return false;
  };
  // A point at a sharp edge or a corner does not converge: within a quarter of the clearance its
  // body's stress must stay within 20 % of the point's.
  const double around = clearance / 4;
  std::map<Cell, std::vector<std::size_t>> fine;
  for (std::size_t v = 0; v < ref.at.size(); ++v) {
    const Point& p = ref.at[v];
    fine[Cell{std::lround(std::floor(p[0] / around)), std::lround(std::floor(p[1] / around)), std::lround(std::floor(p[2] / around))}].push_back(v);
  }
  const auto smooth = [&](std::size_t v) {
    const Point& p = ref.at[v];
    const Cell c{std::lround(std::floor(p[0] / around)), std::lround(std::floor(p[1] / around)), std::lround(std::floor(p[2] / around))};
    for (long i = -1; i <= 1; ++i) {
      for (long j = -1; j <= 1; ++j) {
        for (long k = -1; k <= 1; ++k) {
          const auto it = fine.find(Cell{c[0] + i, c[1] + j, c[2] + k});
          if (it != fine.end() && std::ranges::any_of(it->second, [&](std::size_t w) {
                return ref.body[w] == ref.body[v] && distance(ref.at[w], p) < around && std::abs(ref.stress[w] - ref.stress[v]) > 0.2 * ref.stress[v];
              })) {
            return false;
          }
        }
      }
    }
    return true;
  };
  std::vector<std::size_t> clear;
  for (std::size_t v = 0; v < ref.at.size(); ++v) {
    if (ref.excluded[v] == 0 && !nearExcluded(v) && smooth(v)) {
      clear.push_back(v);
    }
  }
  if (clear.empty()) {
    std::printf("no point clear of the held, loaded and glued faces\n");
    return 1;
  }
  // The most stressed clear point, then the 90th percentile of the clear points of the two next bodies.
  std::ranges::sort(clear, [&](std::size_t x, std::size_t y) { return ref.stress[x] > ref.stress[y]; });
  std::vector<std::size_t> chosen = {clear.front()};
  std::map<std::size_t, std::vector<std::size_t>> byBody;
  for (const std::size_t v : clear) {
    byBody[ref.body[v]].push_back(v);
  }
  std::vector<std::pair<double, std::size_t>> peaks;
  for (const auto& [body, list] : byBody) {
    if (body != ref.body[clear.front()] && list.size() >= 20) {
      peaks.emplace_back(ref.stress[list.front()], body);
    }
  }
  std::ranges::sort(peaks, std::greater<>());
  for (std::size_t b = 0; b < std::min<std::size_t>(2, peaks.size()); ++b) {
    const auto& list = byBody[peaks[b].second];
    chosen.push_back(list[list.size() / 10]);
  }
  std::printf("clearance %.2f mm, %zu clear points of %zu\n", clearance, clear.size(), ref.at.size());
  for (const std::size_t v : chosen) {
    std::printf("probe body %zu at (%.2f, %.2f, %.2f), reference %.4g\n", ref.body[v], ref.at[v][0], ref.at[v][1], ref.at[v][2], ref.stress[v]);
  }
  std::printf("label | size | span | elements | unknowns | mesh s | solve s | peak MB | method | u max | vM max | u probes | vM probes\n");
  for (int k = 2; k < argc; ++k) {
    const Surface run = k == 2 ? Surface{} : surfaceFile(argv[k]);
    const Surface& s = k == 2 ? ref : run;
    const Json& h = s.head;
    std::printf("%s | %.2f | %s | %s | %s | %.1f | %.1f | %s | %s %s | %.5g | %.5g |", h["label"].get<std::string>().c_str(), h["size"].get<double>(),
                h["span"].get<std::string>().c_str(), h["elements"].dump().c_str(), h["unknowns"].dump().c_str(), h["meshSeconds"].get<double>(),
                h["solveSeconds"].get<double>(), h["peakMB"].dump().c_str(), h["method"].dump().c_str(), h["iterations"].dump().c_str(),
                h["displacementMax"].get<double>(), h["vonMisesMax"].get<double>());
    for (const std::size_t v : chosen) {
      std::printf(" %.5g", fieldAt(s, ref.body[v], ref.at[v], s.moved));
    }
    std::printf(" |");
    for (const std::size_t v : chosen) {
      std::printf(" %.5g", fieldAt(s, ref.body[v], ref.at[v], s.stress));
    }
    std::printf("\n");
  }
  return 0;
}


bool meshedAlone(const TopoDS_Face& face, double chord) {
  const TopoDS_Shape copy = BRepBuilderAPI_Copy(face, true, false).Shape();
  const BRepMesh_IncrementalMesh mesher(copy, chord, false, 0.5, false);
  TopLoc_Location location;
  return !BRep_Tool::Triangulation(TopoDS::Face(copy), location).IsNull();
}

// The faces the mesher leaves bare, file by file: counts by symptom and by repair, and the first ones.
int faces(int argc, char** argv) {
  for (int k = 2; k < argc; ++k) {
    std::ostringstream read;
    read << std::ifstream(argv[k], std::ios::binary).rdbuf();
    std::string why;
    const auto assembly = kernel::readStepAssembly(read.str(), why);
    std::printf("== %s\n", argv[k]);
    if (!assembly) {
      std::printf("not an assembly: %s\n", why.c_str());
      continue;
    }
    std::map<std::string, int> counts;
    int shown = 0;
    std::size_t bodies = 0;
    std::size_t faceCount = 0;
    for (const kernel::StepProduct& product : assembly->products) {
      if (product.assembly) {
        continue;
      }
      const kernel::StepImport imported = kernel::importStep(product.content, "p");
      for (const kernel::Solid& solid : imported.solids) {
        ++bodies;
        const TopoDS_Shape shape = BRepBuilderAPI_Copy(kernel::MeasureAccess::shape(solid), true, false).Shape();
        Bnd_Box box;
        BRepBndLib::Add(shape, box, false);
        const double chord = std::max(0.08, 0.0005 * std::sqrt(box.SquareExtent()));
        BRepMesh_IncrementalMesh mesher(shape, chord, false, 0.5, false);
        TopTools_IndexedMapOfShape all;
        TopExp::MapShapes(shape, TopAbs_FACE, all);
        faceCount += static_cast<std::size_t>(all.Extent());
        bool bare = false;
        for (int id = 1; id <= all.Extent(); ++id) {
          const TopoDS_Face face = TopoDS::Face(all(id));
          TopLoc_Location location;
          if (!BRep_Tool::Triangulation(face, location).IsNull()) {
            continue;
          }
          bare = true;
          ++counts["face bare"];
          std::string notes;
          const auto note = [&](const std::string& what) {
            ++counts[what];
            notes += " " + what;
          };
          const auto surface = BRep_Tool::Surface(face);
          if (surface.IsNull()) {
            note("no-surface");
          } else {
            note("type" + std::to_string(static_cast<int>(GeomAdaptor_Surface(surface).GetType())));
          }
          GProp_GProps props;
          BRepGProp::SurfaceProperties(face, props);
          Bnd_Box faceBox;
          BRepBndLib::Add(face, faceBox, false);
          const double size = faceBox.IsVoid() ? 0.0 : std::sqrt(faceBox.SquareExtent());
          if (size < chord) {
            note("smaller-than-chord");
          }
          int wires = 0;
          int edges = 0;
          int noPcurve = 0;
          int degenerated = 0;
          double tolerance = BRep_Tool::Tolerance(face);
          for (TopExp_Explorer w(face, TopAbs_WIRE); w.More(); w.Next()) {
            ++wires;
            ShapeAnalysis_Wire wire(TopoDS::Wire(w.Current()), face, 1e-7);
            if (wire.CheckSmall(1e-7)) note("small-edge");
            if (wire.CheckSelfIntersection()) note("self-intersecting");
            if (wire.CheckConnected()) note("disconnected");
            if (wire.CheckGaps2d()) note("gap2d");
            if (wire.CheckGaps3d()) note("gap3d");
            if (wire.CheckOrder()) note("order");
            if (wire.CheckLacking()) note("lacking");
            if (wire.CheckDegenerated()) note("degenerated-missing");
          }
          for (TopExp_Explorer e(face, TopAbs_EDGE); e.More(); e.Next()) {
            const TopoDS_Edge edge = TopoDS::Edge(e.Current());
            ++edges;
            double first = 0.0;
            double last = 0.0;
            if (BRep_Tool::CurveOnSurface(edge, face, first, last).IsNull()) ++noPcurve;
            if (BRep_Tool::Degenerated(edge)) ++degenerated;
            if (!BRep_Tool::SameParameter(edge)) note("not-same-parameter");
            tolerance = std::max(tolerance, BRep_Tool::Tolerance(edge));
          }
          if (wires == 0) note("no-wire");
          if (noPcurve > 0) note("no-pcurve");
          if (tolerance > 0.1 * chord) note("tolerance-gt-chord/10");
          if (!BRepCheck_Analyzer(face, false).IsValid()) note("invalid");
          if (meshedAlone(face, chord)) note("ok-alone");
          if (meshedAlone(face, chord / 10.0)) note("ok-alone-fine");
          {
            ShapeFix_Face fix(TopoDS::Face(BRepBuilderAPI_Copy(face, true, false).Shape()));
            fix.SetPrecision(1e-7);
            fix.Perform();
            const TopoDS_Face fixed = fix.Face();
            if (meshedAlone(fixed, chord)) note("ok-after-shapefix");
            const TopoDS_Face clean = TopoDS::Face(BRepBuilderAPI_Copy(face, true, false).Shape());
            BRepTools::Clean(clean);
            if (meshedAlone(clean, chord)) note("ok-after-clean");
          }
          if (shown < 40) {
            ++shown;
            std::printf("  %s face %d: size %.4g area %.4g tol %.3g wires %d edges %d degen %d noPcurve %d:%s\n", product.name.c_str(), id, size,
                        props.Mass(), tolerance, wires, edges, degenerated, noPcurve, notes.c_str());
          }
        }
        if (bare) {
          ++counts["body bare"];
        }
      }
      std::vector<const kernel::Solid*> solids;
      solids.reserve(imported.solids.size());
      for (const kernel::Solid& solid : imported.solids) {
        solids.push_back(&solid);
      }
      for (const kernel::Mesh& mesh : kernel::tessellateAll(solids, {0.08, 0.0005, 0.5})) {
        bool left = false;
        for (std::size_t r = 2; r < mesh.faceRanges.size(); r += 3) {
          if (mesh.faceRanges[r] == 0) {
            ++counts["engine: face still bare"];
            left = true;
          }
        }
        if (left) {
          ++counts["engine: body with a bare face"];
        }
      }
    }
    std::printf("%zu bodies, %zu faces\n", bodies, faceCount);
    for (const auto& [what, count] : counts) {
      std::printf("  %-28s %d\n", what.c_str(), count);
    }
    std::fflush(stdout);
  }
  return 0;
}

int run(int argc, char** argv) {
  if (argc > 1 && std::string(argv[1]) == "--faces") {
    return faces(argc, argv);
  }
  if (argc > 5 && std::string(argv[1]) == "--convergence") {
    return convergence(argc, argv);
  }
  if (argc > 2 && std::string(argv[1]) == "--probes") {
    return probes(argc, argv);
  }
  if (argc > 1 && std::string(argv[1]) == "--glued") {
    return glued(argc, argv);
  }
  if (argc > 1 && std::string(argv[1]) == "--stl") {
    return stl(argc, argv);
  }
  if (argc > 1 && std::string(argv[1]) == "--stl-session") {
    return stlSession(argc, argv);
  }
  if (argc > 1 && std::string(argv[1]) == "--mesh") {
    return meshes(argc, argv);
  }
  if (argc > 1 && std::string(argv[1]) == "--solve") {
    return solves(argc, argv);
  }
  if (argc > 1 && std::string(argv[1]) == "--thread") {
    return threads();
  }
  if (argc > 1 && std::string(argv[1]) == "--measures") {
    return measures(argc, argv);
  }
  if (argc > 1 && std::string(argv[1]) == "--stats") {
    return stats(argc, argv);
  }
  if (argc > 1 && std::string(argv[1]) == "--step-transfer") {
    return stepTransfer(argc, argv);
  }
  int status = 0;
  for (int k = 1; k < argc; ++k) {
    std::ostringstream read;
    if (std::string(argv[k]) == "synthetic") {
      synth::Spec spec;
      spec.detail = 40;
      spec.bodies = 3;
      read << synth::assembly(spec).text;
    } else if (std::string(argv[k]).starts_with("synthetic-part")) {
      // `synthetic-part[-shared]`: 12 coloured solids of 4 holes, the last 6 placing the shapes of the first 6 again.
      read << synth::colouredPart(12, 4, std::string(argv[k]).ends_with("-shared") ? 6 : 0);
    } else {
      read << std::ifstream(argv[k], std::ios::binary).rdbuf();
    }
    const std::string content = read.str();
    std::printf("== %s: %.1f MB\n", argv[k], static_cast<double>(content.size()) / 1e6);
    {
      protocol::Session session("timing");
      const Json doc = call(session, "doc.create", {{"name", "model1"}});
      const auto start = std::chrono::steady_clock::now();
      const Json done = call(session, "doc.importStep", {{"doc", doc.at("doc")}, {"content", content}});
      std::printf("import %.2f s, peak %ld MB, %s\n", secondsSince(start), peakMegabytes(),
                  done.contains("error") ? done["error"].dump().c_str() : done.value("counts", Json::object()).dump().c_str());
      if (done.contains("error")) {
        status = 1;
        continue;
      }
      // A single part is imported into the document itself, which the result does not list.
      const Json parts = done.value("documents", Json::array({doc.at("doc")}));
      const auto stating = std::chrono::steady_clock::now();
      for (const Json& part : parts) {
        call(session, "doc.state", {{"doc", part}});
      }
      std::printf("states of the %zu documents after it %.2f s, %zu features\n", parts.size(), secondsSince(stating), done.value("features", Json::array({1})).size());
      const auto saving = std::chrono::steady_clock::now();
      const std::size_t bytes = call(session, "doc.save", {{"doc", doc.at("doc")}}).value("content", std::string()).size();
      std::printf("saved %.1f MB in %.2f s\n", static_cast<double>(bytes) / 1e6, secondsSince(saving));
      if (done.value("features", Json::array()).size() > 1 && !done.contains("documents")) {
        // The same pieces added one feature at a time, each a rebuild of the part, against the one rebuild of the import.
        std::string why;
        const auto part = kernel::readStepAssembly(content, why);
        const kernel::SplitImport split = kernel::splitImport(part && part->single ? part->products.front().content : content);
        const Json alone = call(session, "doc.create", {{"name", "model2"}});
        const auto adding = std::chrono::steady_clock::now();
        for (const std::string& piece : split.contents) {
          call(session, "feature.add", {{"doc", alone.at("doc")}, {"type", "importedBody"}, {"params", {{"format", "shapes"}, {"content", piece}}}});
        }
        const double each = secondsSince(adding);
        const Json together = call(session, "doc.create", {{"name", "model3"}});
        Json more = Json::array();
        for (std::size_t n = 1; n < split.contents.size(); ++n) {
          more.push_back({{"format", "shapes"}, {"content", split.contents[n]}});
        }
        const auto batch = std::chrono::steady_clock::now();
        call(session, "feature.add", {{"doc", together.at("doc")}, {"type", "importedBody"}, {"params", {{"format", "shapes"}, {"content", split.contents.front()}}}, {"more", more}});
        std::printf("%zu features added one by one %.2f s, at once %.2f s\n", split.contents.size(), each, secondsSince(batch));
      }
    }
    std::string why;
    const auto assembly = kernel::readStepAssembly(content, why);
    if (!assembly) {
      std::printf("not an assembly: %s\n", why.c_str());
      continue;
    }
    struct Heavy {
      std::size_t triangles;
      std::size_t faces;
      std::string where;
    };
    std::vector<Heavy> heaviest;
    std::size_t total = 0;
    const auto start = std::chrono::steady_clock::now();
    for (const kernel::StepProduct& product : assembly->products) {
      if (product.assembly) {
        continue;
      }
      const auto meshing = std::chrono::steady_clock::now();
      kernel::StepImport imported = kernel::importStep(product.content, "p");
      std::vector<const kernel::Solid*> solids;
      solids.reserve(imported.solids.size());
      for (const kernel::Solid& solid : imported.solids) {
        solids.push_back(&solid);
      }
      const std::vector<kernel::Mesh> meshes = kernel::tessellateAll(solids, {0.08, 0.0005, 0.5});
      std::size_t part = 0;
      for (std::size_t n = 0; n < meshes.size(); ++n) {
        const std::size_t triangles = meshes[n].indices.size() / 3;
        part += triangles;
        const std::string name = n < product.solidNames.size() ? product.solidNames[n] : std::string();
        heaviest.push_back({triangles, meshes[n].faceRanges.size() / 3, product.name + " / " + std::to_string(n + 1) + " " + name});
      }
      total += part;
      std::printf("part %-40s %4zu bodies %8zu triangles %.2f s\n", product.name.c_str(), meshes.size(), part, secondsSince(meshing));
    }
    std::printf("meshes %.2f s, %zu triangles, peak %ld MB\n", secondsSince(start), total, peakMegabytes());
    std::sort(heaviest.begin(), heaviest.end(), [](const Heavy& a, const Heavy& b) { return a.triangles > b.triangles; });
    for (std::size_t n = 0; n < std::min<std::size_t>(heaviest.size(), 15); ++n) {
      std::printf("  %8zu triangles %5zu faces  %s\n", heaviest[n].triangles, heaviest[n].faces, heaviest[n].where.c_str());
    }
  }
  return status;
}

int main(int argc, char** argv) {
  try {
    return run(argc, argv);
  } catch (const std::exception& error) {
    std::fprintf(stderr, "import-timing: %s\n", error.what());
    return 1;
  } catch (...) {
    return 1;
  }
}
