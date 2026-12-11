// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Usage: monge3d-mesher <settings.json> <solid.brep> <mesh.bin>
// Meshes one solid into parabolic tetrahedra with Netgen. The engine runs it as a child process, so that
// a crash or a hang of Netgen fails that solid and not the engine. The output file is
//   u32 magic "MSH1", u32 status (0 meshed),
//   then, meshed: u32 node count, 3 f64 per node, u32 element count, 10 u32 per element (1-based nodes,
//   corners first, in Netgen's order); otherwise u32 length and the message (status 1 the solid's
//   failure, 2 the computer's).
// Settings: {size, curvature (elements per radius of curvature), elementsPerEdge, grading, minSize,
// restrictions [[x, y, z, h]...], timeout (s), heal (tolerance, 0 none), healed (the healed copy's
// file, made by the first try that heals, within a quarter of the timeout), keepFaces (ranks from 1),
// straightMidNodes}. Status 3: healing changed nothing.
// The log gets `monge3d-mesher stage: <name>` as each stage begins, so that a crash is placed,
// `healed: <what>`, `collapsed: <what>` when a copy with collapsed sides was meshed, and
// `surface triangles: <n>`.
// MONGE3D_MESHER_PARENT, when set, is the pid of the engine: the mesher dies with it. On Windows the
// engine's job object does it, and the file arguments are names in the working directory.
#include "heal.hpp"

#include <BRepTools.hxx>
#include <BRep_Builder.hxx>
#include <Standard_Failure.hxx>
#include <Standard_Type.hxx>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <exception>
#include <fstream>
#include <iostream>
#include <nlohmann/json.hpp>
#include <stdexcept>
#include <string>
#include <vector>

#include <csignal>
#include <cstdlib>

#ifdef _WIN32
#include <chrono>
#include <thread>
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#undef near
#undef far
#else
#include <unistd.h>
#endif
#ifdef __linux__
#include <sys/prctl.h>
#endif

namespace nglib {
#include <nglib.h>
}

namespace {

constexpr std::uint32_t magic = 0x3148534d;

void u32(std::ofstream& out, std::uint32_t value) { out.write(reinterpret_cast<const char*>(&value), sizeof value); }

// Status 1: Netgen failed on the solid; 2: the computer failed the mesher (writing the mesh).
struct Unwritten : std::runtime_error {
  using std::runtime_error::runtime_error;
};

// Status 3: healing changed nothing, so there was nothing to mesh on this try.
struct Unhealed : std::runtime_error {
  using std::runtime_error::runtime_error;
};

void fail(const std::string& path, const std::string& message, std::uint32_t status) {
  std::ofstream out(path, std::ios::binary | std::ios::trunc);
  u32(out, magic);
  u32(out, status);
  u32(out, static_cast<std::uint32_t>(message.size()));
  out.write(message.data(), static_cast<std::streamsize>(message.size()));
}

void mark(const std::string& line) {
  std::cout.flush();
  std::fprintf(stderr, "monge3d-mesher %s\n", line.c_str());
  std::fflush(stderr);
}

// Heals the solid once into `healed`; a later try finds the file there. Returns the file to mesh.
std::string healedFile(const nlohmann::json& settings, const std::string& given) {
  const std::string healed = settings.value("healed", given + ".healed.brep");
  if (std::ifstream(healed).good()) {
    return healed;
  }
  TopoDS_Shape shape;
  BRep_Builder builder;
  try {
    if (!BRepTools::Read(shape, given.c_str(), builder) || shape.IsNull()) {
      mark("healed: unchanged, the solid cannot be read");
      throw Unhealed("the solid is unchanged by healing");
    }
  } catch (const Standard_Failure& error) {
    mark(std::string("healed: unchanged, ") + error.GetMessageString());
    throw Unhealed("the solid is unchanged by healing");
  }
  const double limit = 0.25 * settings.value("timeout", 0.0);
  const mesher::Healed result = mesher::heal(shape, settings.at("heal").get<double>(), settings.value("keepFaces", std::vector<int>{}), limit);
  if (!result.changed || !BRepTools::Write(result.shape, healed.c_str())) {
    mark("healed: " + (result.changed ? std::string("unchanged") : result.what));
    throw Unhealed("the solid is unchanged by healing");
  }
  mark("healed: " + result.what);
  return healed;
}

// The file Netgen reads: `brep`, or a copy beside it whose degenerated edges it takes for points.
std::string pointedFile(const std::string& brep) {
  TopoDS_Shape shape;
  BRep_Builder builder;
  try {
    if (!BRepTools::Read(shape, brep.c_str(), builder) || shape.IsNull()) {
      return brep;
    }
  } catch (const Standard_Failure&) {
    return brep;
  }
  const mesher::Healed result = mesher::collapseSides(shape);
  std::string pointed = brep + ".sides.brep";
  if (!result.changed || !BRepTools::Write(result.shape, pointed.c_str())) {
    return brep;
  }
  mark("collapsed: " + result.what);
  return pointed;
}

void mesh(const nlohmann::json& settings, const std::string& given, const std::string& output) {
  using namespace nglib;
  const double healing = settings.value("heal", 0.0);
  std::string brep = given;
  if (healing > 0) {
    mark("stage: healing");
    brep = healedFile(settings, given);
  }
  mark("stage: reading");
  brep = pointedFile(brep);
  Ng_Init();
  Ng_OCC_Geometry* geometry = Ng_OCC_Load_BREP(brep.c_str());
  if (geometry == nullptr) {
    throw std::runtime_error("Netgen cannot read the solid");
  }
  Ng_Mesh* mesh = Ng_NewMesh();
  Ng_Meshing_Parameters mp;
  mp.uselocalh = 1;
  mp.maxh = settings.at("size").get<double>();
  mp.minh = settings.value("minSize", 0.0);
  mp.grading = settings.value("grading", 0.3);
  mp.elementsperedge = settings.value("elementsPerEdge", 1.0);
  mp.elementspercurve = settings.value("curvature", 2.0);
  mp.optsurfmeshenable = 1;
  mp.optvolmeshenable = 1;
  mp.second_order = 0;
  const auto stage = [](const char* name, auto run) {
    mark(std::string("stage: ") + name);
    if (const Ng_Result result = run(); result != NG_OK) {
      throw std::runtime_error(std::string(name) + " failed (" + std::to_string(static_cast<int>(result)) + ")");
    }
  };
  stage("sizing", [&] { return Ng_OCC_SetLocalMeshSize(geometry, mesh, &mp); });
  for (const auto& point : settings.value("restrictions", nlohmann::json::array())) {
    std::array<double, 3> p = {point.at(0).get<double>(), point.at(1).get<double>(), point.at(2).get<double>()};
    Ng_RestrictMeshSizePoint(mesh, p.data(), point.at(3).get<double>());
  }
  stage("edge meshing", [&] { return Ng_OCC_GenerateEdgeMesh(geometry, mesh, &mp); });
  stage("surface meshing", [&] { return Ng_OCC_GenerateSurfaceMesh(geometry, mesh, &mp); });
  mark("surface triangles: " + std::to_string(Ng_GetNSE(mesh)));
  stage("volume meshing", [&] { return Ng_GenerateVolumeMesh(mesh, &mp); });
  if (Ng_GetNE(mesh) == 0) {
    // Netgen returns success when its volume mesher gave up, which it does on an open or overlapping surface mesh.
    throw std::runtime_error("volume meshing gave no element (" + std::to_string(Ng_GetNSE(mesh)) + " surface triangles)");
  }
  mark("stage: second order");
#ifdef MONGE3D_MESHER_OCC_SECOND_ORDER
  if (!settings.value("straightMidNodes", false)) {
    Ng_OCC_Generate_SecondOrder(geometry, mesh);
  } else {
    Ng_Generate_SecondOrder(mesh);
  }
#else
  Ng_Generate_SecondOrder(mesh);
#endif
  mark("stage: writing");
  const int points = Ng_GetNP(mesh);
  const int elements = Ng_GetNE(mesh);
  std::ofstream out(output, std::ios::binary | std::ios::trunc);
  u32(out, magic);
  u32(out, 0);
  u32(out, static_cast<std::uint32_t>(points));
  for (int i = 1; i <= points; ++i) {
    std::array<double, 3> x{};
    Ng_GetPoint(mesh, i, x.data());
    out.write(reinterpret_cast<const char*>(x.data()), sizeof x);
  }
  u32(out, static_cast<std::uint32_t>(elements));
  for (int k = 1; k <= elements; ++k) {
    // Netgen writes as many nodes as the element has, up to 20 for a second-order hexahedron.
    std::array<int, 20> nodes{};
    const Ng_Volume_Element_Type type = Ng_GetVolumeElement(mesh, k, nodes.data());
    if (type != NG_TET10) {
      nodes.fill(0);
    }
    for (std::size_t n = 0; n < 10; ++n) {
      u32(out, static_cast<std::uint32_t>(nodes[n]));
    }
  }
  out.flush();
  if (!out) {
    throw Unwritten("the mesh could not be written");
  }
  // No Ng_DeleteMesh nor Ng_Exit: the packaged Netgen crashes deleting a second-order mesh, and the
  // process ends here.
}

}  // namespace

int main(int argc, char** argv) {
  const std::vector<std::string> args(argv + 1, argv + argc);
  if (args.size() != 3) {
    std::cerr << "usage: monge3d-mesher <settings.json> <solid.brep> <mesh.bin>\n";
    return 2;
  }
#ifdef __linux__
  // Killed with the engine rather than left meshing for nobody; the parent may have died before the
  // request took effect, which only the pid tells.
  if (const char* parent = std::getenv("MONGE3D_MESHER_PARENT"); parent != nullptr) {
    ::prctl(PR_SET_PDEATHSIG, SIGKILL);
    if (::getppid() != static_cast<pid_t>(std::atol(parent))) {
      ::_exit(3);
    }
  }
#endif
#ifdef _WIN32
  // A crash ends the process with its exception code at once: no error box waits for a click that
  // never comes. The engine's job object kills the mesher with the engine.
  SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);
#endif
  try {
    std::ifstream in(args[0]);
    const nlohmann::json settings = nlohmann::json::parse(in);
    if (const unsigned timeout = settings.value("timeout", 0U); timeout > 0) {
      // A second limit of its own, should the engine be stopped without dying.
#ifdef _WIN32
      std::thread([timeout] {
        std::this_thread::sleep_for(std::chrono::seconds(timeout + 10));
        std::_Exit(4);
      }).detach();
#else
      ::alarm(timeout + 10);
#endif
    }
    mesh(settings, args[1], args[2]);
  } catch (const Unwritten& error) {
    fail(args[2], error.what(), 2);
  } catch (const Unhealed& error) {
    fail(args[2], error.what(), 3);
  } catch (const Standard_Failure& error) {
    const std::string said = error.GetMessageString();
    fail(args[2], "the geometry library failed (" + std::string(error.ExceptionType()) + (said.empty() ? "" : ": " + said) + ")", 1);
  } catch (const std::exception& error) {
    fail(args[2], error.what(), 1);
  } catch (...) {
    fail(args[2], "Netgen failed with an exception of its own", 1);
  }
  std::fflush(nullptr);
  // Skips the exit handlers: the leak check of a sanitized build would report what Netgen keeps.
  std::_Exit(0);
}
