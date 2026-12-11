// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Usage:
//   mesh-spike --generate <dir>                  writes the built-in corpus as STEP files, one path per line
//   mesh-spike [--size-ratio R] [--timeout S] <file.step>...
//                                                meshes every solid, one JSON line per solid on stdout
//   mesh-spike --summary <results.jsonl>         prints a table and the totals of a run
// Netgen writes its progress on stdout: it is sent to stderr so that stdout holds only JSON.
#include <BRepBndLib.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepGProp.hxx>
#include <BRepTools.hxx>
#include <Bnd_Box.hxx>
#include <GProp_GProps.hxx>
#include <STEPControl_Reader.hxx>
#include <TopExp_Explorer.hxx>
#include <TopoDS_Shape.hxx>

#include <sys/resource.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <limits>
#include <nlohmann/json.hpp>
#include <stdexcept>
#include <string>
#include <vector>

namespace nglib {
#include <nglib.h>
}

std::vector<std::string> writeCorpus(const std::filesystem::path& dir);

namespace {

using json = nlohmann::json;
using Vec = std::array<double, 3>;

struct Options {
  double sizeRatio = 20;
  // The engine's automatic size: also at most twice the volume over the area.
  bool engineSize = false;
  unsigned timeout = 600;
};

Vec sub(const Vec& a, const Vec& b) { return {a[0] - b[0], a[1] - b[1], a[2] - b[2]}; }
double dot(const Vec& a, const Vec& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
double det3(const Vec& a, const Vec& b, const Vec& c) {
  return a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
}

// Local edges of a 10-node tetrahedron, as pairs of its vertices.
constexpr std::array<std::array<int, 2>, 6> tetEdges = {{{0, 1}, {0, 2}, {0, 3}, {1, 2}, {1, 3}, {2, 3}}};

// det of d x / d(l1, l2, l3) for the quadratic map at barycentric point `l`; `mid[e]` is the node
// on local edge `e`.
double quadraticDet(const std::array<Vec, 4>& v, const std::array<Vec, 6>& mid, const std::array<double, 4>& l) {
  std::array<Vec, 4> grad{};  // d x / d l_k, l_k treated as independent
  for (int i = 0; i < 4; ++i)
    for (int c = 0; c < 3; ++c) grad[i][c] = (4 * l[i] - 1) * v[i][c];
  for (int e = 0; e < 6; ++e) {
    const int i = tetEdges[e][0];
    const int j = tetEdges[e][1];
    for (int c = 0; c < 3; ++c) {
      grad[i][c] += 4 * l[j] * mid[e][c];
      grad[j][c] += 4 * l[i] * mid[e][c];
    }
  }
  return det3(sub(grad[1], grad[0]), sub(grad[2], grad[0]), sub(grad[3], grad[0]));
}

// Degree-3 exact rule on the tetrahedron (weights sum to 1): the Jacobian of a quadratic
// tetrahedron is cubic, so its volume is exact.
struct QuadPoint {
  std::array<double, 4> l;
  double w;
};
const std::array<QuadPoint, 5> rule = {{{.l = {0.25, 0.25, 0.25, 0.25}, .w = -0.8},
                                        {.l = {0.5, 1.0 / 6, 1.0 / 6, 1.0 / 6}, .w = 0.45},
                                        {.l = {1.0 / 6, 0.5, 1.0 / 6, 1.0 / 6}, .w = 0.45},
                                        {.l = {1.0 / 6, 1.0 / 6, 0.5, 1.0 / 6}, .w = 0.45},
                                        {.l = {1.0 / 6, 1.0 / 6, 1.0 / 6, 0.5}, .w = 0.45}}};

// The order Netgen gives the mid-edge nodes in is not documented in nglib.h: each node is
// matched to the edge whose chord midpoint it lies nearest, and the order is checked to be a
// permutation.
bool matchMidNodes(const std::array<Vec, 4>& v, const std::array<Vec, 6>& raw, std::array<Vec, 6>& mid) {
  std::array<bool, 6> taken{};
  for (const auto& node : raw) {
    int best = -1;
    double bestD = std::numeric_limits<double>::max();
    for (int e = 0; e < 6; ++e) {
      const Vec& a = v[tetEdges[e][0]];
      const Vec& b = v[tetEdges[e][1]];
      const Vec m{(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2};
      const Vec d = sub(node, m);
      if (dot(d, d) < bestD) {
        bestD = dot(d, d);
        best = e;
      }
    }
    if (taken[best]) return false;
    taken[best] = true;
    mid[best] = node;
  }
  return true;
}

// Normalised shape measure of a straight tetrahedron: 1 for the regular one, 0 when flat.
double shapeQuality(const std::array<Vec, 4>& v, double volume) {
  double sumSq = 0;
  for (const auto& e : tetEdges) {
    const Vec d = sub(v[e[0]], v[e[1]]);
    sumSq += dot(d, d);
  }
  return sumSq > 0 ? 12 * std::cbrt(9 * volume * volume) / sumSq : 0;
}

void writeAll(int fd, const std::string& text) {
  std::size_t done = 0;
  while (done < text.size()) {
    const ssize_t n = ::write(fd, text.data() + done, text.size() - done);
    if (n <= 0) return;
    done += static_cast<std::size_t>(n);
  }
}

// Runs in the child: Netgen keeps global state and may crash on a hard solid, which the
// parent then reports instead of losing the whole run.
json meshSolid(const std::string& brepPath, double maxh) {
  using namespace nglib;
  json out;
  const auto start = std::chrono::steady_clock::now();
  Ng_Init();
  Ng_OCC_Geometry* geo = Ng_OCC_Load_BREP(brepPath.c_str());
  if (geo == nullptr) throw std::runtime_error("Netgen cannot load the solid");
  Ng_Mesh* mesh = Ng_NewMesh();
  Ng_Meshing_Parameters mp;
  mp.uselocalh = 1;
  mp.maxh = maxh;
  mp.minh = 0;
  mp.grading = 0.3;
  mp.elementsperedge = 2.0;
  mp.elementspercurve = 2.0;  // curvature refinement: elements per radius of curvature
  mp.optsurfmeshenable = 1;
  mp.optvolmeshenable = 1;
  // Second order is made once, after the volume mesh, by the explicit call below.
  mp.second_order = 0;
  auto stage = [&](const char* name, Ng_Result r) {
    if (r != NG_OK) throw std::runtime_error(std::string(name) + " returned " + std::to_string(static_cast<int>(r)));
  };
  stage("Ng_OCC_SetLocalMeshSize", Ng_OCC_SetLocalMeshSize(geo, mesh, &mp));
  stage("Ng_OCC_GenerateEdgeMesh", Ng_OCC_GenerateEdgeMesh(geo, mesh, &mp));
  stage("Ng_OCC_GenerateSurfaceMesh", Ng_OCC_GenerateSurfaceMesh(geo, mesh, &mp));
  stage("Ng_GenerateVolumeMesh", Ng_GenerateVolumeMesh(mesh, &mp));
  const auto linearDone = std::chrono::steady_clock::now();
#ifdef MESH_SPIKE_HAS_OCC_SECOND_ORDER
  Ng_OCC_Generate_SecondOrder(geo, mesh);
  out["second_order"] = "Ng_OCC_Generate_SecondOrder";
#else
  Ng_Generate_SecondOrder(mesh);
  out["second_order"] = "Ng_Generate_SecondOrder";
#endif
  const auto end = std::chrono::steady_clock::now();

  const int np = Ng_GetNP(mesh);
  const int ne = Ng_GetNE(mesh);
  std::vector<Vec> points(static_cast<std::size_t>(np));
  for (int i = 0; i < np; ++i) Ng_GetPoint(mesh, i + 1, points[static_cast<std::size_t>(i)].data());

  double linearSum = 0;
  double quadraticSum = 0;
  int tet10 = 0;
  int other = 0;
  int unmatched = 0;
  int positive = 0;
  int negative = 0;
  int poorQuality = 0;
  double qualityMin = 1;
  double qualitySum = 0;
  double jacobianRatioMin = std::numeric_limits<double>::max();
  double midOffsetMax = 0;
  std::array<int, 10> nodes{};
  for (int k = 1; k <= ne; ++k) {
    const Ng_Volume_Element_Type type = Ng_GetVolumeElement(mesh, k, nodes.data());
    if (type != NG_TET && type != NG_TET10) {
      ++other;
      continue;
    }
    std::array<Vec, 4> v{};
    for (int i = 0; i < 4; ++i) v[i] = points[static_cast<std::size_t>(nodes[i] - 1)];
    const double detLinear = det3(sub(v[1], v[0]), sub(v[2], v[0]), sub(v[3], v[0]));
    linearSum += detLinear / 6;
    (detLinear > 0 ? positive : negative) += 1;
    const double q = shapeQuality(v, std::abs(detLinear) / 6);
    qualityMin = std::min(qualityMin, q);
    qualitySum += q;
    if (q < 0.1) ++poorQuality;
    if (type != NG_TET10) {
      quadraticSum += detLinear / 6;
      continue;
    }
    ++tet10;
    std::array<Vec, 6> raw{};
    for (int e = 0; e < 6; ++e) raw[e] = points[static_cast<std::size_t>(nodes[4 + e] - 1)];
    std::array<Vec, 6> mid{};
    if (!matchMidNodes(v, raw, mid)) {
      ++unmatched;
      mid = raw;
    }
    for (int e = 0; e < 6; ++e) {
      const Vec& a = v[tetEdges[e][0]];
      const Vec& b = v[tetEdges[e][1]];
      const Vec d = sub(mid[e], Vec{(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2});
      midOffsetMax = std::max(midOffsetMax, std::sqrt(dot(d, d)));
    }
    double volume = 0;
    for (const auto& p : rule) {
      const double d = quadraticDet(v, mid, p.l);
      volume += p.w * d / 6;
      if (detLinear != 0) jacobianRatioMin = std::min(jacobianRatioMin, d / detLinear);
    }
    for (int i = 0; i < 4; ++i) {
      std::array<double, 4> corner{};
      corner[i] = 1;
      if (detLinear != 0) jacobianRatioMin = std::min(jacobianRatioMin, quadraticDet(v, mid, corner) / detLinear);
    }
    quadraticSum += volume;
  }
  // Netgen's orientation convention decides the sign of the sum, not the mesh: elements are
  // counted inverted when they disagree with the majority.
  const double sign = positive >= negative ? 1.0 : -1.0;
  out["nodes"] = np;
  out["elements"] = ne;
  out["surface_elements"] = Ng_GetNSE(mesh);
  out["tet10"] = tet10;
  out["other_elements"] = other;
  out["inverted_linear"] = std::min(positive, negative);
  out["mid_node_order_unmatched"] = unmatched;
  out["mesh_volume_linear"] = sign * linearSum;
  out["mesh_volume_quadratic"] = sign * quadraticSum;
  out["quality_min"] = ne > 0 ? qualityMin : 0.0;
  out["quality_mean"] = ne > 0 ? qualitySum / ne : 0.0;
  out["quality_below_0_1"] = poorQuality;
  out["jacobian_ratio_min"] = tet10 > 0 ? jacobianRatioMin : 1.0;
  out["mid_node_offset_max_over_maxh"] = midOffsetMax / maxh;
  out["time_linear_s"] = std::chrono::duration<double>(linearDone - start).count();
  out["time_s"] = std::chrono::duration<double>(end - start).count();
  // No Ng_DeleteMesh, Ng_OCC_DeleteGeometry or Ng_Exit: with the packaged Netgen, deleting the mesh
  // crashes after a second-order mesh, and this child process exits right after.
  return out;
}

json runChild(const std::string& brepPath, double maxh, const Options& opt) {
  std::array<int, 2> pipeFds{};
  if (::pipe(pipeFds.data()) != 0) return {{"error", "pipe failed"}};
  std::cout.flush();
  const pid_t pid = ::fork();
  if (pid < 0) return {{"error", "fork failed"}};
  if (pid == 0) {
    ::close(pipeFds[0]);
    ::dup2(STDERR_FILENO, STDOUT_FILENO);
    ::alarm(opt.timeout);
    json result;
    try {
      result = meshSolid(brepPath, maxh);
    } catch (const std::exception& e) {
      result = {{"error", e.what()}};
    }
    writeAll(pipeFds[1], result.dump());
    ::close(pipeFds[1]);
    std::fflush(nullptr);
    ::_exit(0);
  }
  ::close(pipeFds[1]);
  std::string text;
  std::array<char, 4096> buffer{};
  for (ssize_t n = 0; (n = ::read(pipeFds[0], buffer.data(), buffer.size())) > 0;) text.append(buffer.data(), static_cast<std::size_t>(n));
  ::close(pipeFds[0]);
  int status = 0;
  rusage usage{};
  ::wait4(pid, &status, 0, &usage);
  json result = text.empty() ? json::object() : json::parse(text, nullptr, false);
  if (result.is_discarded()) result = {{"error", "unreadable child output"}};
  result["peak_rss_mb"] = static_cast<double>(usage.ru_maxrss) / 1024.0;
  if (WIFSIGNALED(status)) {
    const int sig = WTERMSIG(status);
    result["error"] = sig == SIGALRM ? "timeout after " + std::to_string(opt.timeout) + " s" : "killed by signal " + std::to_string(sig);
  }
  return result;
}

int meshFiles(const std::vector<std::string>& files, const Options& opt) {
  const auto scratch = std::filesystem::temp_directory_path() / ("mesh-spike-" + std::to_string(::getpid()));
  std::filesystem::create_directories(scratch);
  for (const auto& file : files) {
    STEPControl_Reader reader;
    if (reader.ReadFile(file.c_str()) != IFSelect_RetDone || reader.TransferRoots() == 0) {
      std::cout << json{{"file", file}, {"solid", -1}, {"error", "STEP not readable"}}.dump() << '\n' << std::flush;
      continue;
    }
    const TopoDS_Shape shape = reader.OneShape();
    int index = 0;
    for (TopExp_Explorer ex(shape, TopAbs_SOLID); ex.More(); ex.Next(), ++index) {
      const TopoDS_Shape& solid = ex.Current();
      GProp_GProps props;
      BRepGProp::VolumeProperties(solid, props);
      Bnd_Box box;
      BRepBndLib::Add(solid, box);
      const double diagonal = std::sqrt(box.SquareExtent());
      double maxh = diagonal / opt.sizeRatio;
      if (opt.engineSize) {
        GProp_GProps area;
        BRepGProp::SurfaceProperties(solid, area);
        if (area.Mass() > 0) maxh = std::min(maxh, 2 * props.Mass() / area.Mass());
      }
      const auto brep = scratch / ("solid-" + std::to_string(index) + ".brep");
      BRepTools::Write(solid, brep.string().c_str());
      json line = runChild(brep.string(), maxh, opt);
      line["file"] = std::filesystem::path(file).filename().string();
      line["solid"] = index;
      line["brep_valid"] = BRepCheck_Analyzer(solid).IsValid() == Standard_True;
      line["brep_volume"] = props.Mass();
      line["bbox_diagonal"] = diagonal;
      line["maxh"] = maxh;
      if (line.contains("mesh_volume_quadratic") && props.Mass() != 0) {
        line["rel_diff_quadratic"] = (line["mesh_volume_quadratic"].get<double>() - props.Mass()) / props.Mass();
        line["rel_diff_linear"] = (line["mesh_volume_linear"].get<double>() - props.Mass()) / props.Mass();
      }
      std::cout << line.dump() << '\n' << std::flush;
      std::filesystem::remove(brep);
    }
    if (index == 0) std::cout << json{{"file", file}, {"solid", -1}, {"error", "no solid in the file"}}.dump() << '\n' << std::flush;
  }
  std::filesystem::remove_all(scratch);
  return 0;
}

// A solid passes when it is meshed, no element is inverted, and the quadratic mesh holds the
// B-rep volume within 1 %.
bool passes(const json& r) {
  return !r.contains("error") && r.value("inverted_linear", 1) == 0 && r.value("jacobian_ratio_min", 0.0) > 0 &&
         r.contains("rel_diff_quadratic") && std::abs(r["rel_diff_quadratic"].get<double>()) <= 0.01;
}

int summarize(const std::string& path) {
  std::ifstream in(path);
  if (!in) {
    std::cerr << "cannot read " << path << '\n';
    return 1;
  }
  std::vector<json> rows;
  for (std::string text; std::getline(in, text);) {
    json r = json::parse(text, nullptr, false);
    if (!r.is_discarded()) rows.push_back(r);
  }
  std::vector<double> errors;
  double totalTime = 0;
  double peak = 0;
  int passed = 0;
  std::printf("%-34s %3s %4s %10s %10s %8s %8s %6s %6s %8s %7s  %s\n", "file", "sol", "ok", "rel_quad", "rel_lin", "nodes", "elems",
              "q_min", "q_mean", "time_s", "rss_mb", "error");
  for (const auto& r : rows) {
    const bool ok = passes(r);
    passed += ok ? 1 : 0;
    if (r.contains("rel_diff_quadratic")) errors.push_back(std::abs(r["rel_diff_quadratic"].get<double>()));
    totalTime += r.value("time_s", 0.0);
    peak = std::max(peak, r.value("peak_rss_mb", 0.0));
    std::printf("%-34.34s %3d %4s %10.2e %10.2e %8d %8d %6.3f %6.3f %8.2f %7.0f  %s\n", r.value("file", std::string()).c_str(),
                r.value("solid", -1), ok ? "yes" : "NO", r.value("rel_diff_quadratic", 0.0), r.value("rel_diff_linear", 0.0),
                r.value("nodes", 0), r.value("elements", 0), r.value("quality_min", 0.0), r.value("quality_mean", 0.0),
                r.value("time_s", 0.0), r.value("peak_rss_mb", 0.0), r.value("error", std::string()).c_str());
  }
  std::ranges::sort(errors);
  auto at = [&](double f) { return errors.empty() ? 0.0 : errors[static_cast<std::size_t>(f * static_cast<double>(errors.size() - 1))]; };
  const auto within = [&](double t) { return std::ranges::count_if(errors, [t](double e) { return e <= t; }); };
  std::printf("\npassed %d of %zu solids (meshed, nothing inverted, |volume error| <= 1%%)\n", passed, rows.size());
  std::printf("|volume error| of the quadratic mesh over %zu meshed solids: min %.2e, median %.2e, p90 %.2e, max %.2e\n", errors.size(),
              at(0), at(0.5), at(0.9), at(1));
  std::printf("within 0.1%%: %td, within 1%%: %td\n", within(1e-3), within(1e-2));
  std::printf("meshing time: total %.1f s; largest peak memory of a solid %.0f MB\n", totalTime, peak);
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    const std::vector<std::string> args(argv + 1, argv + argc);
    if (args.size() == 2 && args[0] == "--generate") {
      for (const auto& p : writeCorpus(args[1])) std::cout << p << '\n';
      return 0;
    }
    if (args.size() == 2 && args[0] == "--summary") return summarize(args[1]);
    Options opt;
    std::vector<std::string> files;
    for (std::size_t k = 0; k < args.size(); ++k) {
      if (args[k] == "--size-ratio" && k + 1 < args.size()) {
        opt.sizeRatio = std::stod(args[++k]);
      } else if (args[k] == "--engine-size") {
        opt.engineSize = true;
      } else if (args[k] == "--timeout" && k + 1 < args.size()) {
        opt.timeout = static_cast<unsigned>(std::stoul(args[++k]));
      } else {
        files.push_back(args[k]);
      }
    }
    if (files.empty()) {
      std::cerr << "usage: mesh-spike --generate <dir> | [--size-ratio R] [--timeout S] <file.step>... | --summary <results.jsonl>\n";
      return 2;
    }
    return meshFiles(files, opt);
  } catch (const std::exception& e) {
    std::cerr << "mesh-spike: " << e.what() << '\n';
    return 1;
  }
}
