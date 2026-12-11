// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Usage: import-timing --step-transfer [--profile <count>]... <count>...
// For each count, an assembly of that many distinct parts (blocks and cylinders of growing sizes, each
// placed once, as `big_assembly_test` writes them) exported to STEP by the engine, then read back by the
// library's reader with its switches one at a time: the reading of the file, the graph of its entities,
// the shapes alone (`STEPControl_Reader`), and the XCAF transfer with every option off, with the engine's
// options, and with each option turned on or off from those. `--profile <count>` samples the call stacks
// of the XCAF transfer with the engine's options on that count and prints the functions by the samples
// they are on the stack of (decision 498). The transfer with the engine's options also prints a digest of
// the document: every label's path of names, shape type, placement, faces and colours, and the label a
// component refers to, so that two builds of the library can be compared. An argument that is not a
// count is a STEP file, which gets that transfer and its digest alone.
#include <cxxabi.h>
#include <dlfcn.h>
#include <execinfo.h>
#include <sys/time.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <functional>
#include <map>
#include <set>
#include <string>
#include <vector>

#include <IFSelect_ReturnStatus.hxx>
#include <Interface_InterfaceModel.hxx>
#include <Interface_Static.hxx>
#include <STEPCAFControl_Reader.hxx>
#include <STEPControl_Reader.hxx>
#include <Quantity_Color.hxx>
#include <TDF_ChildIterator.hxx>
#include <TDataStd_Name.hxx>
#include <TDocStd_Document.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <XCAFDoc_ColorTool.hxx>
#include <XCAFApp_Application.hxx>
#include <XCAFDoc_DocumentTool.hxx>
#include <XCAFDoc_ShapeTool.hxx>
#include <TDF_LabelSequence.hxx>
#include <XSControl_WorkSession.hxx>

#include "kernel_internal.hpp"
#include "model/document.hpp"
#include "protocol/session.hpp"
#include "protocol/wire.hpp"

namespace {

using model::Json;

std::vector<std::byte> exchange(protocol::Session& session, protocol::Writer body, protocol::Opcode opcode, std::uint16_t& status) {
  protocol::Writer out;
  out.u32(1);
  out.u16(static_cast<std::uint16_t>(opcode));
  out.u16(0);
  auto bytes = out.take();
  const auto payload = body.take();
  bytes.insert(bytes.end(), payload.begin(), payload.end());
  auto response = session.handle(bytes);
  protocol::Reader header(response);
  header.u32();
  status = header.u16();
  return response;
}

Json call(protocol::Session& session, const std::string& method, Json params) {
  protocol::Writer body;
  body.string(Json{{"method", method}, {"params", std::move(params)}}.dump());
  std::uint16_t status = 0;
  const auto response = exchange(session, std::move(body), protocol::Opcode::Call, status);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  const std::string text = reader.string();
  if (status != 0) {
    throw std::runtime_error(method + ": " + text);
  }
  return Json::parse(text);
}

std::uint32_t part(protocol::Session& session, const std::string& name, const Json& feature) {
  const auto doc = call(session, "doc.create", {{"name", name}})["doc"].get<std::uint32_t>();
  call(session, "feature.add", {{"doc", doc}, {"type", feature["type"]}, {"params", feature["params"]}});
  return doc;
}

std::string distinctStep(int count) {
  protocol::Session session("timing");
  const auto top = call(session, "doc.create", {{"name", "top"}})["doc"].get<std::uint32_t>();
  Json components = Json::array();
  for (int k = 0; k < count; ++k) {
    const double size = 10.0 + 0.01 * k;
    const Json feature = k % 2 == 0 ? Json{{"type", "block"}, {"params", {{"dx", size}, {"dy", 8.0}, {"dz", 4.0}}}}
                                    : Json{{"type", "cylinder"}, {"params", {{"diameter", size}, {"height", 6.0}}}};
    const auto doc = part(session, "part" + std::to_string(k + 1), feature);
    components.push_back({{"part", doc}, {"transform", {{"origin", {40.0 * (k % 50), 40.0 * std::floor(k / 50.0), 0.0}}}}});
  }
  call(session, "component.addMany", {{"doc", top}, {"components", components}});
  protocol::Writer body;
  body.u32(top);
  body.u32(0);
  std::uint16_t status = 0;
  const auto response = exchange(session, std::move(body), protocol::Opcode::ExportStep, status);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  if (status != 0) {
    throw std::runtime_error("export refused: " + reader.string());
  }
  const auto text = reader.array<char>();
  return {text.begin(), text.end()};
}

double since(std::chrono::steady_clock::time_point start) {
  return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count();
}

// The reader's switches; `subshapeNames` is the static `read.stepcaf.subshapes.name` the engine turns on.
struct Options {
  const char* label;
  bool color = false, name = false, layer = false, props = false, shuo = false, gdt = false, mat = false, view = false;
  bool subshapeNames = false;
};

Options engineOptions(const char* label) {
  Options options{label};
  options.color = options.name = options.shuo = options.subshapeNames = true;
  return options;
}

// Sampling of the call stacks on the process's CPU time. The buffer is allocated before the timer starts:
// the handler only copies the return addresses `backtrace` gives.
constexpr std::size_t depth = 96;
struct Sample {
  std::array<void*, depth> frames;
  int count = 0;
};
std::vector<Sample> samples;
std::atomic<std::size_t> taken{0};

void onSample(int) {
  const std::size_t at = taken.load(std::memory_order_relaxed);
  if (at >= samples.size()) {
    return;
  }
  samples[at].count = ::backtrace(samples[at].frames.data(), static_cast<int>(depth));
  taken.store(at + 1, std::memory_order_relaxed);
}

void startSampling() {
  samples.assign(200000, Sample{});
  taken = 0;
  std::array<void*, 4> warm{};
  ::backtrace(warm.data(), static_cast<int>(warm.size()));
  struct sigaction action {};
  action.sa_handler = onSample;
  action.sa_flags = SA_RESTART;
  sigemptyset(&action.sa_mask);
  sigaction(SIGPROF, &action, nullptr);
  const itimerval every{{0, 500}, {0, 500}};
  setitimer(ITIMER_PROF, &every, nullptr);
}

std::string symbolOf(void* address) {
  static std::map<void*, std::string> known;
  if (const auto found = known.find(address); found != known.end()) {
    return found->second;
  }
  Dl_info info{};
  std::string name;
  if (dladdr(address, &info) != 0 && info.dli_sname != nullptr) {
    int status = 0;
    char* plain = abi::__cxa_demangle(info.dli_sname, nullptr, nullptr, &status);
    name = status == 0 && plain != nullptr ? plain : info.dli_sname;
    std::free(plain);
  } else if (info.dli_fname != nullptr) {
    name = std::string("?? in ") + std::filesystem::path(info.dli_fname).filename().string();
  } else {
    name = "??";
  }
  return known.emplace(address, name).first->second;
}

struct Profile {
  std::size_t samples = 0;
  std::map<std::string, std::size_t> inclusive;
  std::map<std::string, std::size_t> self;
};

Profile stopSampling() {
  const itimerval off{};
  setitimer(ITIMER_PROF, &off, nullptr);
  signal(SIGPROF, SIG_IGN);
  Profile profile;
  profile.samples = taken.load();
  // The first two frames are the handler and the signal's return trampoline.
  for (std::size_t s = 0; s < profile.samples; ++s) {
    const Sample& sample = samples[s];
    std::set<std::string> seen;
    for (int f = 2; f < sample.count; ++f) {
      // A return address points after the call: one byte back stays inside the calling function.
      const std::string name = symbolOf(static_cast<char*>(sample.frames[f]) - (f > 2 ? 1 : 0));
      if (f == 2) {
        ++profile.self[name];
      }
      if (seen.insert(name).second) {
        ++profile.inclusive[name];
      }
    }
  }
  samples.clear();
  samples.shrink_to_fit();
  return profile;
}

struct Timed {
  double read = 0.0, graph = 0.0, transfer = 0.0, close = 0.0;
  int free = 0;
  std::string digest;
};

// Labels are made in an order that follows addresses, so each is known by the names on its path and the
// records are sorted before they are hashed.
std::string digestOf(const Handle(TDocStd_Document) & document) {
  const Handle(XCAFDoc_ShapeTool) shapes = XCAFDoc_DocumentTool::ShapeTool(document->Main());
  const Handle(XCAFDoc_ColorTool) colours = XCAFDoc_DocumentTool::ColorTool(document->Main());
  const auto nameOf = [](const TDF_Label& label) {
    Handle(TDataStd_Name) name;
    return label.FindAttribute(TDataStd_Name::GetID(), name) ? std::string(TCollection_AsciiString(name->Get()).ToCString()) : std::string("?");
  };
  const auto pathOf = [&](TDF_Label label) {
    std::string path;
    for (; !label.IsNull() && label != shapes->Label(); label = label.Father()) {
      path.insert(0, nameOf(label)).insert(0, "/");
    }
    return path;
  };
  std::vector<std::string> records;
  int named = 0, coloured = 0;
  std::array<char, 64> number{};
  for (TDF_ChildIterator it(shapes->Label(), Standard_True); it.More(); it.Next()) {
    const TDF_Label label = it.Value();
    std::string record = pathOf(label);
    named += nameOf(label) != "?" ? 1 : 0;
    if (const TopoDS_Shape shape = XCAFDoc_ShapeTool::GetShape(label); !shape.IsNull()) {
      TopTools_IndexedMapOfShape faces;
      TopExp::MapShapes(shape, TopAbs_FACE, faces);
      record += ":" + std::to_string(shape.ShapeType()) + ":" + std::to_string(faces.Extent());
      const gp_Trsf placement = shape.Location().Transformation();
      for (int row = 1; row <= 3; ++row) {
        for (int column = 1; column <= 4; ++column) {
          std::snprintf(number.data(), number.size(), ":%.6f", placement.Value(row, column));
          record += number.data();
        }
      }
    }
    if (TDF_Label referred; XCAFDoc_ShapeTool::GetReferredShape(label, referred)) {
      record += ">" + pathOf(referred);
    }
    for (const XCAFDoc_ColorType type : {XCAFDoc_ColorGen, XCAFDoc_ColorSurf, XCAFDoc_ColorCurv}) {
      if (Quantity_Color colour; colours->GetColor(label, type, colour)) {
        ++coloured;
        std::snprintf(number.data(), number.size(), "#%d:%.4f,%.4f,%.4f", static_cast<int>(type), colour.Red(), colour.Green(), colour.Blue());
        record += number.data();
      }
    }
    records.push_back(std::move(record));
  }
  std::sort(records.begin(), records.end());
  std::uint64_t hash = 1469598103934665603ULL;
  for (const std::string& record : records) {
    for (const char c : record + "|") {
      hash = (hash ^ static_cast<unsigned char>(c)) * 1099511628211ULL;
    }
  }
  std::snprintf(number.data(), number.size(), "%016llx", static_cast<unsigned long long>(hash));
  return std::string(number.data()) + " (" + std::to_string(records.size()) + " labels, " + std::to_string(named) + " named, " + std::to_string(coloured) +
         " colours)";
}

Timed xcaf(const std::filesystem::path& file, const Options& options, bool profile, Profile* sampled) {
  Interface_Static::SetIVal("read.stepcaf.subshapes.name", options.subshapeNames ? 1 : 0);
  const Handle(XCAFApp_Application) application = XCAFApp_Application::GetApplication();
  Handle(TDocStd_Document) document;
  application->NewDocument("BinXCAF", document);
  Timed timed;
  {
    STEPCAFControl_Reader reader;
    reader.SetColorMode(options.color);
    reader.SetNameMode(options.name);
    reader.SetLayerMode(options.layer);
    reader.SetPropsMode(options.props);
    reader.SetSHUOMode(options.shuo);
    reader.SetGDTMode(options.gdt);
    reader.SetMatMode(options.mat);
    reader.SetViewMode(options.view);
    auto start = std::chrono::steady_clock::now();
    if (reader.ReadFile(file.c_str()) != IFSelect_RetDone) {
      throw std::runtime_error("not read");
    }
    timed.read = since(start);
    start = std::chrono::steady_clock::now();
    const Handle(XSControl_WorkSession) session = reader.ChangeReader().WS();
    session->ComputeGraph(Standard_True);
    timed.graph = since(start);
    if (profile) {
      startSampling();
    }
    start = std::chrono::steady_clock::now();
    if (!reader.Transfer(document)) {
      throw std::runtime_error("not transferred");
    }
    timed.transfer = since(start);
    if (profile) {
      *sampled = stopSampling();
    }
    TDF_LabelSequence free;
    XCAFDoc_DocumentTool::ShapeTool(document->Main())->GetFreeShapes(free);
    timed.free = free.Length();
    if (options.subshapeNames && options.color && options.name) {
      timed.digest = digestOf(document);
    }
  }
  const auto start = std::chrono::steady_clock::now();
  application->Close(document);
  timed.close = since(start);
  return timed;
}

void printProfile(const std::map<int, Profile>& profiles) {
  if (profiles.empty()) {
    return;
  }
  const Profile& largest = profiles.rbegin()->second;
  for (const bool inclusive : {true, false}) {
    // The timer asks for 0.5 ms; the kernel's tick, 4 ms on the benches, is what it gives.
    std::printf("\nprofile, %s samples of the CPU timer, by function (%s):\n%-110s", inclusive ? "inclusive" : "self", inclusive ? "on the stack" : "on top",
                "function");
    for (const auto& [count, profile] : profiles) {
      std::printf(" %8d", count);
    }
    std::printf("  ratio\n");
    const auto& table = inclusive ? largest.inclusive : largest.self;
    std::vector<std::pair<std::size_t, std::string>> ranked;
    ranked.reserve(table.size());
    for (const auto& [name, hits] : table) {
      ranked.emplace_back(hits, name);
    }
    std::sort(ranked.rbegin(), ranked.rend());
    for (std::size_t r = 0; r < std::min<std::size_t>(ranked.size(), inclusive ? 70 : 30); ++r) {
      const std::string& name = ranked[r].second;
      std::printf("%-110.110s", name.c_str());
      std::size_t first = 0;
      for (const auto& [count, profile] : profiles) {
        const auto& other = inclusive ? profile.inclusive : profile.self;
        const auto found = other.find(name);
        const std::size_t hits = found == other.end() ? 0 : found->second;
        first = first == 0 ? hits : first;
        std::printf(" %8zu", hits);
      }
      std::printf("  %.2f\n", first == 0 ? 0.0 : static_cast<double>(ranked[r].first) / static_cast<double>(first));
    }
    std::printf("%-110s", "(all samples)");
    for (const auto& [count, profile] : profiles) {
      std::printf(" %8zu", profile.samples);
    }
    std::printf("\n");
  }
}

}  // namespace

int stepTransfer(int argc, char** argv) {
  std::vector<int> counts;
  std::vector<std::string> files;
  std::set<int> profiled;
  for (int k = 2; k < argc; ++k) {
    const std::string argument = argv[k];
    if (argument == "--profile" && k + 1 < argc) {
      profiled.insert(std::stoi(argv[++k]));
    } else if (argument.find_first_not_of("0123456789") == std::string::npos) {
      counts.push_back(std::stoi(argument));
    } else {
      files.push_back(argument);
    }
  }
  kernel::detail::stepReaderSettings();
  // The stamp `occt.sh` leaves in the prefix covers the library's patches: it says which build is measured.
  if (const char* prefix = std::getenv("CMAKE_PREFIX_PATH"); prefix != nullptr && std::filesystem::is_directory(prefix)) {
    for (const auto& entry : std::filesystem::directory_iterator(prefix)) {
      if (entry.path().filename().string().starts_with(".built-")) {
        std::printf("library %s\n", entry.path().c_str());
      }
    }
  }
  for (const std::string& file : files) {
    const Timed timed = xcaf(file, engineOptions("engine"), false, nullptr);
    std::printf("%s: transfer %.0f ms, digest %s\n", file.c_str(), timed.transfer, timed.digest.c_str());
  }
  std::vector<Options> variants = {Options{"all off"}, engineOptions("engine")};
  const std::vector<std::pair<const char*, bool Options::*>> switches = {
      {"engine - colour", &Options::color}, {"engine - name", &Options::name},   {"engine - SHUO", &Options::shuo},
      {"engine - subshape names", &Options::subshapeNames}, {"engine + layer", &Options::layer}, {"engine + props", &Options::props},
      {"engine + GDT", &Options::gdt},      {"engine + material", &Options::mat}, {"engine + view", &Options::view}};
  for (const auto& [label, flag] : switches) {
    Options options = engineOptions(label);
    options.*flag = !(options.*flag);
    variants.push_back(options);
  }
  std::map<int, Profile> profiles;
  for (const int count : counts) {
    auto start = std::chrono::steady_clock::now();
    const std::string text = distinctStep(count);
    const double written = since(start);
    const std::filesystem::path file = std::filesystem::temp_directory_path() / ("monge3d-transfer-" + std::to_string(::getpid()) + ".step");
    std::ofstream(file, std::ios::binary) << text;
    std::printf("== %d parts: %.1f MB of STEP written by the engine in %.0f ms\n", count, static_cast<double>(text.size()) / 1e6, written);
    {
      STEPControl_Reader shapes;
      start = std::chrono::steady_clock::now();
      shapes.ReadFile(file.c_str());
      const double read = since(start);
      start = std::chrono::steady_clock::now();
      shapes.WS()->ComputeGraph(Standard_True);
      const double graph = since(start);
      start = std::chrono::steady_clock::now();
      const int roots = shapes.TransferRoots();
      const double transfer = since(start);
      const Handle(Interface_InterfaceModel) model = shapes.Model();
      std::printf("%d %-26s read %8.0f ms  graph %6.0f ms  transfer %8.0f ms  (%d roots, %d entities)\n", count, "shapes only", read, graph, transfer, roots,
                  model->NbEntities());
    }
    for (const Options& options : variants) {
      const Timed timed = xcaf(file, options, false, nullptr);
      std::printf("%d %-26s read %8.0f ms  graph %6.0f ms  transfer %8.0f ms  close %5.0f ms  (%d free shapes)\n", count, options.label, timed.read,
                  timed.graph, timed.transfer, timed.close, timed.free);
      if (!timed.digest.empty()) {
        std::printf("%d %-26s digest %s\n", count, options.label, timed.digest.c_str());
      }
      std::fflush(stdout);
    }
    if (profiled.contains(count)) {
      Profile profile;
      const Timed timed = xcaf(file, engineOptions("engine, sampled"), true, &profile);
      std::printf("%d %-26s transfer %8.0f ms, %zu samples\n", count, "engine, sampled", timed.transfer, profile.samples);
      profiles.emplace(count, std::move(profile));
    }
    std::filesystem::remove(file);
  }
  printProfile(profiles);
  return 0;
}
