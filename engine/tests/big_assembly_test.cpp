// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <chrono>
#include <cmath>
#include <tuple>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <sstream>
#include <string>

#include <unistd.h>

#include "assembly_support.hpp"
#include "stage_timing.hpp"

using namespace assembled;

namespace {

const Json yz = {{"type", "frame"}, {"frame", {{"origin", {0.0, 0.0, 0.0}}, {"x", {0.0, 1.0, 0.0}}, {"y", {0.0, 0.0, 1.0}}, {"normal", {1.0, 0.0, 0.0}}}}};

Json nested(std::uint32_t outer, std::uint32_t inner, const std::string& name) { return {{"occurrence", ids({outer, inner})}, {"ref", face(name)}}; }

Json touch(Json a, Json b) { return {{"type", "touchAlign"}, {"orientation", "touch"}, {"a", std::move(a)}, {"b", std::move(b)}}; }
Json align(Json a, Json b) { return {{"type", "touchAlign"}, {"orientation", "align"}, {"a", std::move(a)}, {"b", std::move(b)}}; }

struct Built {
  std::string saved;
  int leaves = 0;
  int constraints = 0;
};

// Five subassemblies, each a fixed base, a pin on it patterned 7 x 7 and mirrored, and ten clips held by two
// constraints; each placed by a constraint on a plate and patterned three times in the top, beside a hundred
// clips held on the plate by two constraints each.
Built bigAssembly() {
  Session session("test");
  const auto base = blockPart(session, "base", 200.0, 200.0, 10.0);
  const auto pin = cylinderPart(session, "pin", 5.0, 20.0);
  const auto clip = blockPart(session, "clip", 8.0, 8.0, 4.0);
  const auto plate = blockPart(session, "plate", 2400.0, 2400.0, 10.0);
  Built built;
  std::vector<std::uint32_t> subs;
  for (int s = 0; s < 5; ++s) {
    const auto sub = newPart(session, "sub" + std::to_string(s + 1));
    const auto held = addComponent(session, sub, base);
    const auto seed = addComponent(session, sub, pin, at(10.0, 10.0, 10.0));
    Json clips = Json::array();
    for (int k = 0; k < 10; ++k) {
      clips.push_back({{"part", clip}, {"transform", at(192.0, 15.0 * k, 10.0)}});
    }
    const Json added = call(session, "component.addMany", {{"doc", sub}, {"components", clips}});
    REQUIRE(added["components"].size() == 10U);
    Json constraints = Json::array({{{"type", "fix"}, {"a", whole(held)}}, touch(on(seed, face("cylinder:1:start")), on(held, face("box:1:zmax")))});
    for (const Json& made : added["components"]) {
      const auto id = made["id"].get<std::uint32_t>();
      constraints.push_back(touch(on(id, face("box:1:zmin")), on(held, face("box:1:zmax"))));
      constraints.push_back(align(on(id, face("box:1:xmax")), on(held, face("box:1:xmax"))));
    }
    REQUIRE(errorOf(call(session, "constraint.addMany", {{"doc", sub}, {"constraints", constraints}})).empty());
    const Json grid = call(session, "componentPattern.add", {{"doc", sub}, {"seed", seed}, {"layout", "linear"},
                                                              {"direction1", {{"direction", {1.0, 0.0, 0.0}}, {"count", 7}, {"pitch", 12.0}}},
                                                              {"direction2", {{"direction", {0.0, 1.0, 0.0}}, {"count", 7}, {"pitch", 12.0}}}});
    INFO(grid.dump());
    CHECK(grid["components"].size() == 48U);
    const auto instance = grid["components"][0].get<std::uint32_t>();
    const Json mirrored = call(session, "assembly.mirror", {{"doc", sub}, {"components", ids({instance, seed})}, {"plane", yz},
                                                           {"carry", {{std::to_string(instance), grid["id"]}}}});
    INFO(mirrored.dump());
    CHECK(mirrored["components"].size() == 49U);
    built.constraints += static_cast<int>(constraints.size());
    subs.push_back(sub);
  }
  const auto top = newPart(session, "top");
  const auto ground = addComponent(session, top, plate);
  Json constraints = Json::array({{{"type", "fix"}, {"a", whole(ground)}}});
  std::vector<std::uint32_t> seeds;
  for (std::size_t s = 0; s < subs.size(); ++s) {
    const auto seed = addComponent(session, top, subs[s], at(400.0 * static_cast<double>(s), 0.0, 10.0));
    constraints.push_back(touch(nested(seed, 1, "box:1:zmin"), on(ground, face("box:1:zmax"))));
    seeds.push_back(seed);
  }
  Json clips = Json::array();
  for (int k = 0; k < 100; ++k) {
    clips.push_back({{"part", clip}, {"transform", at(2392.0, 20.0 * k, 10.0)}});
  }
  const Json added = call(session, "component.addMany", {{"doc", top}, {"components", clips}});
  REQUIRE(added["components"].size() == 100U);
  for (const Json& made : added["components"]) {
    const auto id = made["id"].get<std::uint32_t>();
    constraints.push_back(touch(on(id, face("box:1:zmin")), on(ground, face("box:1:zmax"))));
    constraints.push_back(align(on(id, face("box:1:xmax")), on(ground, face("box:1:xmax"))));
  }
  REQUIRE(errorOf(call(session, "constraint.addMany", {{"doc", top}, {"constraints", constraints}})).empty());
  for (const std::uint32_t seed : seeds) {
    const Json row = call(session, "componentPattern.add", {{"doc", top}, {"seed", seed}, {"layout", "linear"},
                                                             {"direction1", {{"direction", {0.0, 1.0, 0.0}}, {"count", 3}, {"pitch", 300.0}}}});
    INFO(row.dump());
    REQUIRE(row["components"].size() == 2U);
  }
  built.constraints += static_cast<int>(constraints.size());
  const Json state = stateOf(session, top);
  CHECK(state["solved"] == true);
  for (const Json& occurrence : state["occurrences"]) {
    built.leaves += occurrence["faceCount"].get<int>() > 0 ? 1 : 0;
  }
  built.saved = call(session, "doc.save", {{"doc", top}})["content"].get<std::string>();
  return built;
}

// The own milliseconds of a stage in the first timing line of a request, -1 when it did not run.
double stageOf(const std::string& log, const std::string& request, const std::string& stage) {
  const std::size_t line = log.find("[timing] " + request + " total");
  if (line == std::string::npos) {
    return -1.0;
  }
  const std::size_t end = log.find('\n', line);
  const std::size_t at = log.find(" " + stage + " ", line);
  return at == std::string::npos || at > end ? -1.0 : std::stod(log.substr(at + stage.size() + 2));
}

// The state a page holding `held` makes of `delta`, as the interface's `applyAssemblyDelta` does, without its revision.
Json applied(Json held, const Json& delta) {
  held.erase("assemblyRevision");
  for (const Json& key : delta["removed"]) {
    held.erase(key.get<std::string>());
  }
  for (const auto& [key, value] : delta["set"].items()) {
    held[key] = value;
  }
  for (const auto& [key, change] : delta["items"].items()) {
    Json items = Json::array();
    for (std::size_t k = 0; k < change["length"].get<std::size_t>() && k < held[key].size(); ++k) {
      items.push_back(held[key][k]);
    }
    for (const Json& one : change["changed"]) {
      const auto at = one[0].get<std::size_t>();
      items[at] = one[1];
    }
    for (const Json& one : change["patched"]) {
      Json& item = items[one[0].get<std::size_t>()];
      item.update(one[1]);
      for (const Json& gone : one[2]) {
        item.erase(gone.get<std::string>());
      }
    }
    held[key] = std::move(items);
  }
  return held;
}

}  // namespace

TEST_CASE("An assembly of 1700 components with patterns, mirrors, subassemblies and constraints reopens quickly", "[assembly][synthetic][load][bench]") {
  const Built built = bigAssembly();
  const auto clock = [] { return std::chrono::steady_clock::now(); };
  const auto since = [&](auto start) { return std::chrono::duration<double, std::milli>(clock() - start).count(); };
  const std::filesystem::path logs = std::filesystem::is_directory("/work/.logs") ? std::filesystem::path("/work/.logs/big-assembly-bench.log") : std::filesystem::path();
  const std::filesystem::path stages = std::filesystem::temp_directory_path() / ("monge3d-big-assembly-" + std::to_string(::getpid()) + ".log");
  Session session("test");
  std::filesystem::remove(stages);
  timing::setTarget(stages.string());
  auto start = clock();
  const Json opened = call(session, "doc.load", {{"content", built.saved}});
  REQUIRE(errorOf(opened).empty());
  const double loaded = since(start);
  const auto top = opened["doc"].get<std::uint32_t>();
  start = clock();
  const Json state = stateOf(session, top);
  const double first = since(start);
  REQUIRE(errorOf(state).empty());
  start = clock();
  REQUIRE(errorOf(call(session, "component.move", {{"doc", top}, {"components", {102}}, {"motion", {{"type", "delta"}, {"delta", {0.0, 5.0, 0.0}}}}})).empty());
  const double moved = since(start);
  start = clock();
  const Json after = call(session, "assembly.state", {{"doc", top}, {"since", state["assemblyRevision"]}});
  const double again = since(start);
  timing::setTarget("");
  std::ostringstream ran;
  ran << std::ifstream(stages).rdbuf();
  std::filesystem::remove(stages);
  std::ostringstream line;
  line << "bench: " << built.leaves << " components, " << built.constraints << " constraints: doc.load " << loaded << " ms, first assembly.state " << first
       << " ms, component.move " << moved << " ms, assembly.state after it " << again << " ms, " << opened["lightweight"].size() << " parts lightweight, "
       << state.dump().size() / 1024 << " KiB of state, " << after.dump().size() / 1024 << " KiB of delta\n";
  std::cout << ran.str() << line.str();
  if (!logs.empty()) {
    std::ofstream(logs, std::ios::app) << ran.str() << line.str();
  }

  int leaves = 0;
  for (const Json& occurrence : state["occurrences"]) {
    leaves += occurrence["faceCount"].get<int>() > 0 ? 1 : 0;
  }
  CHECK(leaves == built.leaves);
  CHECK(leaves > 1500);
  CHECK(state["constraints"].size() == 206U);
  CHECK(state["patterns"].size() == 5U);
  CHECK(state["solved"] == true);
  // A page holding the state before is sent what the move changed: one clip and its occurrence.
  REQUIRE(after.contains("delta"));
  CHECK(after["delta"]["base"] == state["assemblyRevision"]);
  CHECK(after["delta"]["items"]["occurrences"]["length"] == state["occurrences"].size());
  CHECK(after["delta"]["items"]["occurrences"]["changed"].size() + after["delta"]["items"]["occurrences"]["patched"].size() <= 2U);
  INFO("whole in the delta: " << after["delta"]["set"].dump().substr(0, 400));
  CHECK(!after["delta"]["set"].contains("components"));
  CHECK(after.dump().size() * 20 < state.dump().size());
  // Guards with room: placing the instances of patterns along fixed vectors reads no occurrence, and a state
  // takes no longer to describe than the file to open.
  const double patterns = stageOf(ran.str(), "doc.load", "settle.patterns");
  CHECK(patterns >= 0.0);
  CHECK(patterns < 0.25 * loaded);
  CHECK(first < 2.0 * loaded);
  CHECK(again < 2.0 * loaded);

  // A solve given time for the freedoms, then one given none: every component's status changes, and the page is
  // still sent only that, as on a loaded machine where a move runs out of its time.
  REQUIRE(errorOf(call(session, "assembly.solve", {{"doc", top}, {"timeLimit", 20.0}})).empty());
  const Json analysed = stateOf(session, top);
  CHECK(analysed["analysed"] == true);
  REQUIRE(errorOf(call(session, "assembly.solve", {{"doc", top}, {"timeLimit", 0.0}})).empty());
  const Json stopped = call(session, "assembly.state", {{"doc", top}, {"since", analysed["assemblyRevision"]}});
  REQUIRE(stopped.contains("delta"));
  INFO("whole in the delta: " << stopped["delta"]["set"].dump().substr(0, 400));
  CHECK(stopped["delta"]["set"].value("analysed", true) == false);
  CHECK(stopped["delta"]["items"]["components"]["patched"].size() > 100U);
  CHECK(stopped.dump().size() * 20 < analysed.dump().size());
  Json whole = stateOf(session, top);
  whole.erase("assemblyRevision");
  CHECK(applied(analysed, stopped["delta"]) == whole);
}

namespace {

// Part identities are drawn at random: each is replaced by its rank of first appearance, so that two sessions
// building the same assembly describe it in the same words.
void anonymised(Json& value, std::map<std::string, std::size_t>& seen) {
  if (value.is_string()) {
    const auto& text = value.get_ref<const std::string&>();
    if (text.size() == 32 && text.find_first_not_of("0123456789abcdef") == std::string::npos) {
      value = "part" + std::to_string(seen.emplace(text, seen.size()).first->second);
    }
  } else if (value.is_structured()) {
    for (auto& item : value) {
      anonymised(item, seen);
    }
  }
}

std::uint64_t fnv1a(const std::string& text) {
  std::uint64_t hash = 14695981039346656037ULL;
  for (const char c : text) {
    hash = (hash ^ static_cast<unsigned char>(c)) * 1099511628211ULL;
  }
  return hash;
}

Json grid(std::uint32_t part, int count, double step) {
  Json entries = Json::array();
  const int side = static_cast<int>(std::ceil(std::sqrt(count)));
  for (int k = 0; k < count; ++k) {
    const int column = k % side;
    const int line = k / side;
    entries.push_back({{"part", part}, {"transform", at(step * column, step * line, 0.0)}});
  }
  return entries;
}

void place(Session& session, std::uint32_t doc, const Json& entries) {
  for (std::size_t k = 0; k < entries.size(); k += 5000) {
    const Json slice(entries.begin() + static_cast<std::ptrdiff_t>(k), entries.begin() + static_cast<std::ptrdiff_t>(std::min(entries.size(), k + 5000)));
    REQUIRE(errorOf(call(session, "component.addMany", {{"doc", doc}, {"components", slice}})).empty());
  }
}

// The state of an assembly as the interface asks it, through the protocol, with the engine's stages of it.
struct Timed {
  Json state;
  double ms = 0.0;
  std::string stages;
};

Timed timedState(Session& session, std::uint32_t doc) {
  const std::filesystem::path stages = std::filesystem::temp_directory_path() / ("monge3d-describe-" + std::to_string(::getpid()) + ".log");
  std::filesystem::remove(stages);
  timing::setTarget(stages.string());
  const auto start = std::chrono::steady_clock::now();
  Timed timed;
  timed.state = stateOf(session, doc);
  timed.ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count();
  timing::setTarget("");
  std::ostringstream ran;
  ran << std::ifstream(stages).rdbuf();
  std::filesystem::remove(stages);
  timed.stages = ran.str();
  return timed;
}

void report(const std::string& line) {
  std::cout << line;
  if (std::filesystem::is_directory("/work/.logs")) {
    std::ofstream("/work/.logs/describe-bench.log", std::ios::app) << line;
  }
}

// One plate shown `count` times flat, then as many in rows of 50: the state asked after building, then after a move;
// then a quarter of them flat, to tell how the time grows.
void benchDescribe(int count) {
  Session session("test");
  const auto plate = blockPart(session, "plate", 40.0, 40.0, 10.0);
  const auto flat = newPart(session, "flat");
  place(session, flat, grid(plate, count, 50.0));
  const auto row = newPart(session, "row");
  place(session, row, grid(plate, 50, 50.0));
  const auto rows = newPart(session, "rows");
  place(session, rows, grid(row, count / 50, 400.0));
  const auto quarter = newPart(session, "quarter");
  place(session, quarter, grid(plate, count / 4, 50.0));
  double flatMs = 0.0;
  for (const auto& [name, doc, occurrences] : {std::tuple{"flat", flat, count}, std::tuple{"rows", rows, count + count / 50}}) {
    const Timed first = timedState(session, doc);
    REQUIRE(errorOf(first.state).empty());
    CHECK(first.state["occurrences"].size() == static_cast<std::size_t>(occurrences) + 1);
    REQUIRE(errorOf(call(session, "component.move", {{"doc", doc}, {"components", ids({1})}, {"motion", {{"type", "delta"}, {"delta", {0.0, 5.0, 0.0}}}}})).empty());
    const Timed moved = timedState(session, doc);
    REQUIRE(errorOf(moved.state).empty());
    std::ostringstream line;
    line << first.stages << moved.stages << "describe bench: " << name << " " << occurrences << " occurrences: assembly.state " << first.ms << " ms, after a move "
         << moved.ms << " ms, " << first.state.dump().size() / 1024 << " KiB\n";
    report(line.str());
    flatMs = flatMs > 0.0 ? flatMs : moved.ms;
  }
  const Timed small = timedState(session, quarter);
  REQUIRE(errorOf(small.state).empty());
  report("describe bench: flat " + std::to_string(count / 4) + " occurrences: assembly.state " + std::to_string(small.ms) + " ms\n");
  // Linear would be 4 times: room for a loaded bench, none for a time that grows with the square of the occurrences.
  CHECK(flatMs < 8.0 * small.ms);
}

// The answer to a call as the protocol writes it.
std::string answerText(Session& session, const std::string& method, const Json& params) {
  protocol::Writer body;
  body.string(Json{{"method", method}, {"params", params}}.dump());
  std::uint16_t status = 0;
  const auto response = exchange(session, std::move(body), protocol::Opcode::Call, status);
  REQUIRE(status == 0);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  return std::string(reader.string());
}

}  // namespace

TEST_CASE("A mid-size assembly is described as it was before the description was made faster", "[assembly][synthetic]") {
  Session session("test");
  const auto plate = blockPart(session, "plate", 10.0, 10.0, 2.0);
  const auto pin = cylinderPart(session, "pin", 2.0, 5.0);
  const auto row = newPart(session, "row");
  place(session, row, grid(plate, 20, 12.0));
  const auto seed = addComponent(session, row, pin, at(0.0, 0.0, 2.0));
  REQUIRE(errorOf(call(session, "componentPattern.add", {{"doc", row}, {"seed", seed}, {"layout", "linear"},
                                                         {"direction1", {{"direction", {1.0, 0.0, 0.0}}, {"count", 4}, {"pitch", 12.0}}}})).empty());
  REQUIRE(errorOf(call(session, "component.update", {{"doc", row}, {"component", 2}, {"color", {1.0, 0.5, 0.0}}, {"translucency", 40}, {"referenceOnly", true}})).empty());
  const auto top = newPart(session, "top");
  place(session, top, grid(row, 12, 300.0));
  place(session, top, grid(pin, 60, 7.0));
  REQUIRE(errorOf(call(session, "component.update", {{"doc", top}, {"component", 13}, {"color", {0.0, 0.0, 1.0}}})).empty());
  Json state = stateOf(session, top);
  REQUIRE(errorOf(state).empty());
  CHECK(state["occurrences"].size() == 1U + 12U * 25U + 60U);
  // The state is sent as written when it was worked out, the revision in its place: the text `dump` would write.
  const std::string sent = answerText(session, "assembly.state", {{"doc", top}});
  CHECK(sent == Json::parse(sent).dump());
  CHECK(Json::parse(sent) == state);
  const std::string held = answerText(session, "doc.state", {{"doc", top}});
  CHECK(held == Json::parse(held).dump());
  CHECK(Json::parse(held)["assembly"] == state);
  state.erase("assemblyRevision");
  std::map<std::string, std::size_t> seen;
  anonymised(state, seen);
  // Listed by identity, which is drawn at random.
  std::sort(state["parts"].begin(), state["parts"].end(), [](const Json& a, const Json& b) { return a["doc"] < b["doc"]; });
  const std::string text = state.dump();
  if (std::filesystem::is_directory("/work/.logs")) {
    std::ofstream("/work/.logs/describe-mid.json") << text;
  }
  report("describe mid: hash " + std::to_string(fnv1a(text)) + ", " + std::to_string(text.size()) + " bytes\n");
  // The description of this assembly as written before decision 475; a change of what `assembly.describe` answers
  // changes it, and is checked against /work/.logs/describe-mid.json.
  CHECK(text.size() == 276257U);
  CHECK(fnv1a(text) == 12526417237085880999ULL);
}

TEST_CASE("Describing 5000 occurrences, flat and in rows, takes a time that grows with them", "[assembly][synthetic][bench]") { benchDescribe(5000); }

TEST_CASE("Describing 20000 occurrences, flat and in rows, takes a time that grows with them", "[assembly][synthetic][bench]") { benchDescribe(20000); }

namespace {

std::string stepText(Session& session, std::uint32_t doc) {
  protocol::Writer body;
  body.u32(doc);
  body.u32(0);
  std::uint16_t status = 0;
  const auto response = exchange(session, std::move(body), protocol::Opcode::ExportStep, status);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  if (status != 0) {
    FAIL("the export was refused: " << reader.string());
  }
  const auto text = reader.array<char>();
  return {text.begin(), text.end()};
}

struct Opened {
  double imported = 0.0;
  double state = 0.0;
  double meshed = 0.0;
  std::string stages;
};

double sizeOf(int k) { return 10.0 + 0.01 * k; }
std::array<double, 3> originOf(int k) { return {40.0 * (k % 50), 40.0 * std::floor(k / 50.0), 0.0}; }

// `count` distinct parts, blocks and cylinders of growing sizes, each placed once in rows of 50, written to STEP.
std::string distinctStep(int count) {
  const auto size = sizeOf;
  const auto origin = originOf;
  std::string text;
  {
    Session session("test");
    const auto top = newPart(session, "top");
    Json components = Json::array();
    for (int k = 0; k < count; ++k) {
      const std::string name = "part" + std::to_string(k + 1);
      const auto part = k % 2 == 0 ? blockPart(session, name, size(k), 8.0, 4.0) : cylinderPart(session, name, size(k), 6.0);
      const auto [x, y, z] = origin(k);
      components.push_back({{"part", part}, {"transform", at(x, y, z)}});
    }
    REQUIRE(call(session, "component.addMany", {{"doc", top}, {"components", components}})["components"].size() == static_cast<std::size_t>(count));
    text = stepText(session, top);
  }
  return text;
}

// The assembly of `distinctStep` read back in a new session, its first assembly state asked, then its parts meshed
// in requests of 16 as the page does.
Opened openDistinct(int count) {
  const auto size = sizeOf;
  const auto origin = originOf;
  const std::string text = distinctStep(count);
  const auto clock = [] { return std::chrono::steady_clock::now(); };
  const auto since = [&](auto start) { return std::chrono::duration<double, std::milli>(clock() - start).count(); };
  const std::filesystem::path stages = std::filesystem::temp_directory_path() / ("monge3d-distinct-" + std::to_string(::getpid()) + ".log");
  std::filesystem::remove(stages);
  Session reader("test");
  const auto doc = newPart(reader, "model1");
  timing::setTarget(stages.string());
  Opened opened;
  auto start = clock();
  const Json imported = call(reader, "doc.importStep", {{"doc", doc}, {"content", text}, {"name", "top.step"}});
  opened.imported = since(start);
  REQUIRE(errorOf(imported).empty());
  const auto top = imported["doc"].get<std::uint32_t>();
  start = clock();
  const Json state = stateOf(reader, top);
  opened.state = since(start);
  REQUIRE(errorOf(state).empty());
  start = clock();
  std::vector<std::uint32_t> parts;
  for (const Json& one : imported["documents"]) {
    if (one.get<std::uint32_t>() != top) {
      parts.push_back(one.get<std::uint32_t>());
    }
  }
  for (std::size_t from = 0; from < parts.size(); from += 16) {
    protocol::Writer body;
    const std::size_t to = std::min(parts.size(), from + 16);
    body.u32(static_cast<std::uint32_t>(to - from));
    for (std::size_t k = from; k < to; ++k) {
      body.u32(parts[k]);
    }
    body.f64(0.5);
    body.f64(0.0);
    body.f64(0.5);
    std::uint16_t status = 1;
    exchange(reader, std::move(body), protocol::Opcode::TessellateParts, status);
    REQUIRE(status == 0);
  }
  opened.meshed = since(start);
  timing::setTarget("");
  std::ostringstream ran;
  ran << std::ifstream(stages).rdbuf();
  std::filesystem::remove(stages);
  opened.stages = ran.str();

  // Every part once, each component under its part's name at its place, the volume of its part as built.
  CHECK(parts.size() == static_cast<std::size_t>(count));
  REQUIRE(state["components"].size() == static_cast<std::size_t>(count));
  std::map<std::string, Json> byName;
  for (const Json& component : state["components"]) {
    byName[component["name"].get<std::string>()] = component;
  }
  REQUIRE(byName.size() == static_cast<std::size_t>(count));
  for (const int k : {0, 1, count / 2, count - 2, count - 1}) {
    const std::string name = "part" + std::to_string(k + 1);
    INFO(name);
    REQUIRE(byName.contains(name));
    const Json& component = byName[name];
    CHECK(component["partName"] == name);
    const auto [x, y, z] = origin(k);
    const Json& matrix = component["matrix"];
    CHECK_THAT(matrix[12].get<double>(), WithinAbs(x, 1e-6));
    CHECK_THAT(matrix[13].get<double>(), WithinAbs(y, 1e-6));
    CHECK_THAT(matrix[14].get<double>(), WithinAbs(z, 1e-6));
    const double expected = k % 2 == 0 ? size(k) * 8.0 * 4.0 : M_PI * size(k) * size(k) / 4.0 * 6.0;
    const Json measured = call(reader, "measure.body", {{"doc", component["doc"]}});
    CHECK_THAT(measured["volume"].get<double>(), WithinAbs(expected, 1e-6 * expected));
  }
  return opened;
}

}  // namespace

TEST_CASE("A STEP assembly of 1500 distinct parts reaches its first state quickly, in a time that grows with its parts",
          "[import][assembly][synthetic][bench]") {
  const Opened half = openDistinct(750);
  const Opened whole = openDistinct(1500);
  std::ostringstream line;
  line << whole.stages << "distinct bench: 750 parts: doc.importStep " << half.imported << " ms, assembly.state " << half.state << " ms, meshes " << half.meshed
       << " ms; 1500 parts: doc.importStep " << whole.imported << " ms, assembly.state " << whole.state << " ms, meshes " << whole.meshed << " ms\n";
  report(half.stages.substr(0, half.stages.find('\n') + 1) + line.str());
  // The library's reading and transfer of the file grow faster than its parts (decision 498): what the engine does
  // around them is held to linear growth, the whole to a bound with room for a loaded bench under the sanitizers.
  const auto own = [](const Opened& run) {
    return run.imported + run.state - stageOf(run.stages, "doc.importStep", "step.read") - stageOf(run.stages, "doc.importStep", "step.transfer");
  };
  CHECK(stageOf(whole.stages, "doc.importStep", "step.transfer") > 0.0);
  CHECK(own(whole) < 2.5 * own(half));
  CHECK(whole.imported + whole.state < 120000.0);
}
