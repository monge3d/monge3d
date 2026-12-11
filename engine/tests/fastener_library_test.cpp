// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <cmath>
#include <map>
#include <numbers>
#include <stdexcept>
#include <string>
#include <tuple>
#include <vector>

#include <catch2/matchers/catch_matchers_floating_point.hpp>
#include <catch2/matchers/catch_matchers_string.hpp>

#include "../src/fastener_tables.hpp"
#include "../src/standards.hpp"
#include "assembly_support.hpp"

using namespace assembled;
using Catch::Matchers::ContainsSubstring;
using Catch::Matchers::WithinRel;

namespace {

constexpr double pi = std::numbers::pi;
const double hexArea = std::numbers::sqrt3 / 2.0;

Json catalog(Session& session) {
  const Json made = call(session, "library.catalog");
  REQUIRE(errorOf(made).empty());
  return made["standards"];
}

// Volume, faces and edges of the nominal shape each kind draws, from its values.
struct Expected {
  double volume;
  int faces;
  int edges;
};

Expected expectedOf(const std::string& kind, const Json& v) {
  const auto at = [&](const char* key) { return v.at(key).get<double>(); };
  if (kind == "socket") {
    return {pi / 4 * at("dk") * at("dk") * at("k") + pi / 4 * at("d") * at("d") * at("L") - hexArea * at("s") * at("s") * at("t"), 12, 24};
  }
  if (kind == "countersunk") {
    const double dk = at("dk");
    const double d = at("d");
    return {pi / 12 * at("k") * (dk * dk + dk * d + d * d) + pi / 4 * d * d * (at("L") - at("k")) - hexArea * at("s") * at("s") * at("t"), 11, 23};
  }
  if (kind == "hexScrew" || kind == "hexBolt") return {hexArea * at("s") * at("s") * at("k") + pi / 4 * at("d") * at("d") * at("L"), 10, 21};
  if (kind == "nut") return {(hexArea * at("s") * at("s") - pi / 4 * at("d") * at("d")) * at("m"), 9, 21};
  if (kind == "washer") return {pi / 4 * (at("d2") * at("d2") - at("d1") * at("d1")) * at("h"), 4, 6};
  return {pi / 4 * at("d") * at("d") * at("L"), 3, 3};
}

std::map<std::string, std::string> kinds() {
  std::map<std::string, std::string> kind;
  for (const auto& table : protocol::library::fastenerTables()) kind[table.standard] = table.kind;
  return kind;
}

std::map<std::string, double> expressionsOf(Session& session, std::uint32_t doc) {
  std::map<std::string, double> values;
  const Json state = call(session, "doc.state", {{"doc", doc}});
  for (const Json& expression : state["expressions"]) {
    values[expression["name"].get<std::string>()] = expression.value("value", 0.0);
  }
  return values;
}

double washerHeight(Session& session, const Json& name) {
  for (const Json& standard : catalog(session)) {
    for (const Json& member : standard["members"]) {
      if (member["name"] == name) return member["values"]["h"].get<double>();
    }
  }
  return 0.0;
}

}  // namespace

TEST_CASE("every size of every library table makes a valid member of the nominal shape, its key dimensions those of the table") {
  Session session("test");
  const auto kind = kinds();
  for (const Json& standard : catalog(session)) {
    const std::string name = standard["standard"].get<std::string>();
    REQUIRE(kind.contains(name));
    const std::string& shape = kind.at(name);
    std::map<std::string, bool> seen;
    for (const Json& member : standard["members"]) {
      // One member per size: the shape does not change with the length, the values do.
      if (seen[member["size"].get<std::string>()]) continue;
      seen[member["size"].get<std::string>()] = true;
      INFO(member["name"].get<std::string>());
      const Json made = call(session, "library.member", {{"standard", name}, {"name", member["name"]}});
      REQUIRE(errorOf(made).empty());
      const auto doc = made["doc"].get<std::uint32_t>();
      const Json state = call(session, "doc.state", {{"doc", doc}});
      const Json& stats = state["stats"];
      INFO(stats.dump());
      const Expected expected = expectedOf(shape, member["values"]);
      CHECK_THAT(stats["volume"].get<double>(), WithinRel(expected.volume, 1e-6));
      CHECK(stats["faces"] == expected.faces);
      CHECK(stats["edges"] == expected.edges);
      CHECK(stats["valid"] == true);
      const auto values = expressionsOf(session, doc);
      for (const auto& [column, value] : member["values"].items()) {
        CHECK_THAT(values.at(column), WithinAbs(value.get<double>(), 1e-9));
      }
      REQUIRE(made["files"].size() == 1);
      CHECK(made["files"][0]["name"] == member["name"]);
      CHECK(made["files"][0]["file"] == "Standard Parts/" + member["name"].get<std::string>() + ".mprt");
      // Screws and nuts carry a symbolic thread of their size, run from the tip of a screw.
      if (shape == "socket" || shape == "countersunk" || shape == "hexScrew" || shape == "hexBolt" || shape == "nut") {
        const Json threads = state["bodies"][0]["threads"];
        REQUIRE(threads.size() == 1);
        const Json& v = member["values"];
        CHECK_THAT(threads[0]["majorDiameter"].get<double>(), WithinAbs(v["d"].get<double>(), 1e-9));
        CHECK_THAT(threads[0]["pitch"].get<double>(), WithinAbs(v["P"].get<double>(), 1e-9));
        if (shape != "nut") {
          const double length = v["L"].get<double>();
          const double threaded =
              shape == "hexScrew" ? length : (shape == "socket" || shape == "countersunk" ? v["lt"].get<double>() : std::min(length, v["b"].get<double>()));
          CHECK_THAT(threads[0]["length"].get<double>(), WithinAbs(threaded, 1e-6));
        }
      }
      const Json again = call(session, "library.member", {{"standard", name}, {"name", member["name"]}});
      CHECK(again["doc"] == doc);
      CHECK(again["made"] == false);
    }
  }
}

TEST_CASE("the thread length b of a partly threaded bolt is read by its length") {
  for (const auto& table : protocol::library::fastenerTables()) {
    if (table.kind != "hexBolt") continue;
    for (const auto& size : table.sizes) {
      INFO(table.standard + " " + size.size);
      REQUIRE(size.values.contains("b125"));
      REQUIRE(size.values.contains("b200"));
      CHECK(size.values.at("b200") > size.values.at("b125"));
    }
  }
}

TEST_CASE("a library member whose file is missing is made again from the library's own template") {
  Session session("test");
  const Json standards = catalog(session);
  REQUIRE(!standards.empty());
  const Json& member = standards[0]["members"][0];
  const Json made = call(session, "library.member", {{"standard", standards[0]["standard"]}, {"name", member["name"]}});
  REQUIRE(errorOf(made).empty());
  const auto assembly = newPart(session, "Frame");
  addComponent(session, assembly, made["doc"].get<std::uint32_t>());
  std::string content;
  const Json saved = call(session, "doc.saveFiles", {{"doc", assembly}});
  for (const Json& file : saved["files"]) {
    if (file["name"] == "Frame") content = file["content"].get<std::string>();
  }
  REQUIRE(!content.empty());
  Session fresh("test");
  REQUIRE(errorOf(call(fresh, "doc.load", {{"content", content}, {"path", "Frame.mprt"}, {"file", true}})).empty());
  const Json resolved = call(fresh, "doc.resolve", {{"regenerate", Json::array({made["part"]})}});
  INFO(resolved.dump());
  REQUIRE(resolved["regenerated"].size() == 1);
  CHECK(resolved["regenerated"][0]["doc"].is_number());
  CHECK(resolved["regenerated"][0]["name"] == member["name"]);
}

TEST_CASE("Insert Fastener on a hole through two plates proposes size and length and puts screw, washer and nut on its axis") {
  Session session("test");
  const auto plate = newPart(session, "Plate");
  REQUIRE(call(session, "feature.add", {{"doc", plate}, {"type", "block"}, {"params", {{"dx", 40.0}, {"dy", 40.0}, {"dz", 8.0}}}})["id"] == 1);
  REQUIRE(call(session, "feature.add",
               {{"doc", plate}, {"type", "cylinder"}, {"params", {{"point", {20.0, 20.0, -1.0}}, {"diameter", 6.6}, {"height", 10.0}, {"boolean", "subtract"}}}})["id"] == 2);
  const auto assembly = newPart(session, "Joint");
  addComponent(session, assembly, plate);
  const auto upper = addComponent(session, assembly, plate, at(0.0, 0.0, 8.0));
  const Json hole = on(upper, face("cylinder:2:wall"));
  const Json fit = call(session, "library.fit", {{"doc", assembly}, {"face", hole}, {"screw", "ISO 4762"}});
  INFO(fit.dump());
  REQUIRE(errorOf(fit).empty());
  CHECK_THAT(fit["diameter"].get<double>(), WithinAbs(6.6, 1e-6));
  CHECK_THAT(fit["thickness"].get<double>(), WithinAbs(16.0, 1e-6));
  CHECK(fit["size"] == "M6");
  CHECK(fit["hole"] == "through");
  // 16 of plates, 1.6 of washer, 5.2 of nut and two pitches: 24.8, the next length of the table 25.
  const double length = fit["length"].get<double>();
  CHECK(length == 25.0);
  const Json inserted =
      call(session, "library.insert", {{"doc", assembly}, {"face", hole}, {"screw", "ISO 4762"}, {"size", "M6"}, {"length", length}, {"washer", true}, {"nut", true}});
  INFO(inserted.dump());
  REQUIRE(errorOf(inserted).empty());
  REQUIRE(inserted["components"].size() == 3);
  CHECK(inserted["members"][0] == "ISO 4762 M6x" + std::to_string(static_cast<int>(length)));
  const Json state = stateOf(session, assembly);
  CHECK(state["components"].size() == 5);
  CHECK(state["constraints"].size() == 6);
  for (const Json& constraint : state["constraints"]) {
    INFO(constraint.dump());
    CHECK(constraint.value("status", std::string()) != "conflicting");
    CHECK(constraint.value("status", std::string()) != "lost");
  }
  const auto transformOf = [&](std::size_t k) { return componentOf(state, inserted["components"][k].get<std::uint32_t>())["transform"]; };
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK_THAT(transformOf(k)["origin"][0].get<double>(), WithinAbs(20.0, 1e-6));
    CHECK_THAT(transformOf(k)["origin"][1].get<double>(), WithinAbs(20.0, 1e-6));
  }
  // The head on one face of the stack, the washer on the other, the nut beyond the washer.
  const double up = transformOf(0)["z"][2].get<double>();
  CHECK_THAT(std::abs(up), WithinAbs(1.0, 1e-9));
  const double h = washerHeight(session, inserted["members"][1]);
  REQUIRE(h > 0.0);
  CHECK_THAT(transformOf(0)["origin"][2].get<double>(), WithinAbs(up > 0 ? 16.0 : 0.0, 1e-6));
  CHECK_THAT(transformOf(1)["origin"][2].get<double>(), WithinAbs(up > 0 ? 0.0 : 16.0, 1e-6));
  CHECK_THAT(transformOf(2)["origin"][2].get<double>(), WithinAbs(up > 0 ? -h : 16.0 + h, 1e-6));
  // The screw, washer and nut now in the hole are no material of its stack.
  const Json again = call(session, "library.fit", {{"doc", assembly}, {"face", hole}, {"screw", "ISO 4762"}});
  INFO(again.dump());
  REQUIRE(errorOf(again).empty());
  CHECK_THAT(again["thickness"].get<double>(), WithinAbs(16.0, 1e-6));
  CHECK(again["length"] == 25.0);
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", assembly}})).empty());
  CHECK(stateOf(session, assembly)["components"].size() == 2);
  CHECK_THAT(errorOf(call(session, "library.fit", {{"doc", assembly}, {"face", on(upper, face("box:1:zmax"))}})), ContainsSubstring("hole"));
}

namespace {

const protocol::library::FastenerSize& sizeIn(const std::string& standard, const std::string& size) {
  for (const auto& table : protocol::library::fastenerTables()) {
    if (table.standard != standard) continue;
    for (const auto& each : table.sizes) {
      if (each.size == size) return each;
    }
  }
  FAIL(standard + " " + size + " is missing");
  throw std::logic_error("unreachable");
}

double valueIn(const std::string& standard, const std::string& size, const std::string& column) { return sizeIn(standard, size).values.at(column); }

}  // namespace

TEST_CASE("the fastener tables hold the values of their sources") {
  // fasteners.eu and fasten.it, ISO 4762 tables.
  for (const auto& [size, dk, k, s, t, b] : std::vector<std::tuple<std::string, double, double, double, double, double>>{
           {"M3", 5.5, 3.0, 2.5, 1.3, 18.0}, {"M6", 10.0, 6.0, 5.0, 3.0, 24.0}, {"M12", 18.0, 12.0, 10.0, 6.0, 36.0}, {"M20", 30.0, 20.0, 17.0, 10.0, 52.0}}) {
    INFO(size);
    CHECK(valueIn("ISO 4762", size, "dk") == dk);
    CHECK(valueIn("ISO 4762", size, "k") == k);
    CHECK(valueIn("ISO 4762", size, "s") == s);
    CHECK(valueIn("ISO 4762", size, "t") == t);
    CHECK(valueIn("ISO 4762", size, "b") == b);
  }
  // Engineers Edge thread lengths: l - 3P up to these lengths, b beyond.
  for (const auto& [size, lf] : std::vector<std::pair<std::string, double>>{{"M3", 20.0}, {"M6", 30.0}, {"M8", 35.0}, {"M12", 50.0}, {"M20", 70.0}}) {
    INFO(size);
    CHECK(valueIn("ISO 4762", size, "lf") == lf);
  }
  // ISO 10642: fasten.it (2020 edition), Westfield and Boellhoff; M20 dkmin 35.40 of the last two.
  for (const auto& [size, dk, dkmin, k, s, t, b] : std::vector<std::tuple<std::string, double, double, double, double, double, double>>{
           {"M3", 6.72, 5.54, 1.86, 2.0, 1.1, 18.0}, {"M6", 13.44, 11.34, 3.72, 4.0, 2.2, 24.0}, {"M12", 26.88, 23.12, 7.44, 8.0, 4.3, 36.0}, {"M20", 40.32, 35.4, 10.16, 12.0, 5.6, 60.0}}) {
    INFO(size);
    CHECK(valueIn("ISO 10642", size, "dk") == dk);
    CHECK(valueIn("ISO 10642", size, "dkmin") == dkmin);
    CHECK(valueIn("ISO 10642", size, "k") == k);
    CHECK(valueIn("ISO 10642", size, "s") == s);
    CHECK(valueIn("ISO 10642", size, "t") == t);
    CHECK(valueIn("ISO 10642", size, "b") == b);
  }
  // The theoretical head is a 90 degree cone from dk down to d over k.
  for (const auto& table : protocol::library::fastenerTables()) {
    if (table.standard != "ISO 10642") continue;
    for (const auto& size : table.sizes) {
      INFO(size.size);
      CHECK_THAT(size.values.at("k"), WithinAbs((size.values.at("dk") - size.values.at("d")) / 2.0, 1e-9));
    }
  }
  // ISO 4017 and ISO 4014, both sources.
  for (const char* standard : {"ISO 4017", "ISO 4014"}) {
    CHECK(valueIn(standard, "M3", "s") == 5.5);
    CHECK(valueIn(standard, "M6", "k") == 4.0);
    CHECK(valueIn(standard, "M12", "s") == 18.0);
    CHECK(valueIn(standard, "M12", "k") == 7.5);
    CHECK(valueIn(standard, "M20", "k") == 12.5);
  }
  CHECK(valueIn("ISO 4014", "M6", "b125") == 18.0);
  CHECK(valueIn("ISO 4014", "M6", "b200") == 24.0);
  CHECK(valueIn("ISO 4014", "M20", "b125") == 46.0);
  CHECK(valueIn("ISO 4014", "M20", "b200") == 52.0);
  // ISO 4032: m is the maximum height of the 2012 edition (fasteners.eu); fasten.it's 5 is DIN 934's.
  CHECK(valueIn("ISO 4032", "M3", "m") == 2.4);
  CHECK(valueIn("ISO 4032", "M6", "m") == 5.2);
  CHECK(valueIn("ISO 4032", "M12", "m") == 10.8);
  CHECK(valueIn("ISO 4032", "M20", "m") == 18.0);
  // ISO 7089: d1, d2 and h of both sources.
  CHECK(valueIn("ISO 7089", "M6", "d1") == 6.4);
  CHECK(valueIn("ISO 7089", "M6", "d2") == 12.0);
  CHECK(valueIn("ISO 7089", "M6", "h") == 1.6);
  CHECK(valueIn("ISO 7089", "M12", "d1") == 13.0);
  CHECK(valueIn("ISO 7089", "M20", "d2") == 37.0);
  CHECK(valueIn("ISO 7089", "M20", "h") == 3.0);
  // ISO 273 fine series, as the AmesWeb metric clearance chart gives it.
  const std::map<double, double> fine{{3.0, 3.2}, {4.0, 4.3}, {5.0, 5.3}, {6.0, 6.4}, {8.0, 8.4}, {10.0, 10.5}, {12.0, 13.0}, {16.0, 17.0}, {20.0, 21.0}};
  for (const auto& size : model::standards::metricSizes()) {
    if (fine.contains(size.diameter)) CHECK(size.clearance[0] == fine.at(size.diameter));
  }
}

TEST_CASE("an ISO 4762 screw is threaded to three pitches from its head up to the length of its size, b beyond") {
  Session session("test");
  const auto threadOf = [&](const std::string& name) {
    const Json made = call(session, "library.member", {{"standard", "ISO 4762"}, {"name", name}});
    REQUIRE(errorOf(made).empty());
    return call(session, "doc.state", {{"doc", made["doc"]}})["bodies"][0]["threads"][0]["length"].get<double>();
  };
  CHECK_THAT(threadOf("ISO 4762 M6x30"), WithinAbs(27.0, 1e-9));
  CHECK_THAT(threadOf("ISO 4762 M6x35"), WithinAbs(24.0, 1e-9));
  CHECK_THAT(threadOf("ISO 4762 M12x50"), WithinAbs(44.75, 1e-9));
  CHECK_THAT(threadOf("ISO 4762 M12x55"), WithinAbs(36.0, 1e-9));
}

namespace {

std::uint32_t plateWith(Session& session, const std::string& name, const Json& hole, double thickness = 10.0) {
  const auto plate = newPart(session, name);
  REQUIRE(call(session, "feature.add", {{"doc", plate}, {"type", "block"}, {"params", {{"dx", 40.0}, {"dy", 40.0}, {"dz", thickness}}}})["id"] == 1);
  Json params = {{"points", Json::array({{{"type", "point"}, {"at", {20.0, 20.0, thickness}}}})}, {"direction", "normalToFace"}};
  for (const auto& [key, value] : hole.items()) params[key] = value;
  const Json added = call(session, "feature.add", {{"doc", plate}, {"type", "hole"}, {"params", params}});
  INFO(added.dump());
  REQUIRE(added["id"] == 2);
  return plate;
}

}  // namespace

TEST_CASE("Insert Fastener offers the sizes whose ISO 273 fine clearance hole the hole takes") {
  Session session("test");
  const auto loose = plateWith(session, "Loose", {{"diameter", 6.0}, {"depthLimit", "throughBody"}});
  const auto tight = plateWith(session, "Tight", {{"diameter", 3.1}, {"depthLimit", "throughBody"}});
  const auto assembly = newPart(session, "Joint");
  const auto first = addComponent(session, assembly, loose);
  const auto second = addComponent(session, assembly, tight, at(100.0, 0.0, 0.0));
  const Json fit = call(session, "library.fit", {{"doc", assembly}, {"face", on(first, face("hole:2:p1:wall"))}});
  INFO(fit.dump());
  REQUIRE(errorOf(fit).empty());
  CHECK(fit["size"] == "M5");
  CHECK(fit["sizes"] == Json::array({"M3", "M4", "M5"}));
  CHECK_THAT(errorOf(call(session, "library.fit", {{"doc", assembly}, {"face", on(second, face("hole:2:p1:wall"))}})), ContainsSubstring("too tight"));
}

TEST_CASE("Insert Fastener on a blind hole puts the screw alone, from its open side, no deeper than the hole") {
  Session session("test");
  // The drill point below the 13 of wall does not count.
  const auto plate = plateWith(session, "Base", {{"diameter", 6.6}, {"depthLimit", "value"}, {"depth", 13.0}}, 20.0);
  const auto assembly = newPart(session, "Joint");
  const auto base = addComponent(session, assembly, plate);
  const Json hole = on(base, face("hole:2:p1:wall"));
  const Json fit = call(session, "library.fit", {{"doc", assembly}, {"face", hole}, {"reverse", true}});
  INFO(fit.dump());
  REQUIRE(errorOf(fit).empty());
  CHECK(fit["hole"] == "blind");
  CHECK_THAT(fit["reach"].get<double>(), WithinAbs(13.0, 0.05));
  CHECK(fit["length"] == 12.0);
  const Json inserted = call(session, "library.insert", {{"doc", assembly}, {"face", hole}, {"size", "M6"}, {"length", 12.0}, {"reverse", true}});
  INFO(inserted.dump());
  REQUIRE(errorOf(inserted).empty());
  REQUIRE(inserted["components"].size() == 1);
  CHECK(inserted["members"] == Json::array({"ISO 4762 M6x12"}));
  const Json state = stateOf(session, assembly);
  CHECK(state["constraints"].size() == 2);
  const Json screw = componentOf(state, inserted["components"][0].get<std::uint32_t>())["transform"];
  CHECK_THAT(screw["origin"][0].get<double>(), WithinAbs(20.0, 1e-6));
  CHECK_THAT(screw["origin"][1].get<double>(), WithinAbs(20.0, 1e-6));
  CHECK_THAT(screw["origin"][2].get<double>(), WithinAbs(20.0, 1e-6));
  CHECK_THAT(screw["z"][2].get<double>(), WithinAbs(1.0, 1e-9));
}

TEST_CASE("Insert Fastener on a threaded hole under a plate takes the thread's size and stops at the end of the thread") {
  Session session("test");
  const auto base = plateWith(session, "Base", {{"type", "threaded"}, {"size", "M6"}, {"threadDepthType", "custom"}, {"threadDepth", 6.0}, {"depthLimit", "value"}, {"depth", 8.0}});
  const auto cover = plateWith(session, "Cover", {{"diameter", 6.6}, {"depthLimit", "throughBody"}});
  const auto assembly = newPart(session, "Joint");
  const auto below = addComponent(session, assembly, base);
  addComponent(session, assembly, cover, at(0.0, 0.0, 10.0));
  const Json hole = on(below, face("hole:2:p1:wall"));
  const Json fit = call(session, "library.fit", {{"doc", assembly}, {"face", hole}});
  INFO(fit.dump());
  REQUIRE(errorOf(fit).empty());
  CHECK(fit["hole"] == "blind");
  CHECK(fit["sizes"] == Json::array({"M6"}));
  CHECK_THAT(fit["thickness"].get<double>(), WithinAbs(10.0, 1e-6));
  // The 10 of the cover and the 6 of thread, the hole 2 deeper.
  CHECK_THAT(fit["reach"].get<double>(), WithinAbs(16.0, 1e-6));
  CHECK(fit["length"] == 16.0);
  const Json inserted = call(session, "library.insert", {{"doc", assembly}, {"face", hole}, {"size", "M6"}, {"length", 16.0}, {"washer", true}, {"nut", true}});
  INFO(inserted.dump());
  REQUIRE(errorOf(inserted).empty());
  REQUIRE(inserted["components"].size() == 1);
  const Json screw = componentOf(stateOf(session, assembly), inserted["components"][0].get<std::uint32_t>())["transform"];
  CHECK_THAT(screw["origin"][2].get<double>(), WithinAbs(20.0, 1e-6));
  CHECK_THAT(errorOf(call(session, "library.fit", {{"doc", assembly}, {"face", hole}, {"screw", "ISO 4014"}})), ContainsSubstring("fits the hole"));
}

TEST_CASE("Insert Fastener on a through hole drilled from below puts the head below, above when reversed") {
  Session session("test");
  const auto plate = newPart(session, "Plate");
  REQUIRE(call(session, "feature.add", {{"doc", plate}, {"type", "block"}, {"params", {{"dx", 40.0}, {"dy", 40.0}, {"dz", 10.0}}}})["id"] == 1);
  const Json drilled = call(session, "feature.add",
                            {{"doc", plate}, {"type", "hole"},
                             {"params", {{"points", Json::array({{{"type", "point"}, {"at", {20.0, 20.0, 0.0}}}})}, {"direction", "normalToFace"}, {"diameter", 6.6}, {"depthLimit", "throughBody"}}}});
  INFO(drilled.dump());
  REQUIRE(drilled["id"] == 2);
  for (const bool reverse : {false, true}) {
    INFO(reverse);
    const auto assembly = newPart(session, reverse ? "Reversed" : "Joint");
    const Json hole = on(addComponent(session, assembly, plate), face("hole:2:p1:wall"));
    const Json fit = call(session, "library.fit", {{"doc", assembly}, {"face", hole}, {"reverse", reverse}});
    INFO(fit.dump());
    REQUIRE(errorOf(fit).empty());
    CHECK(fit["hole"] == "through");
    CHECK_THAT(fit["thickness"].get<double>(), WithinAbs(10.0, 1e-6));
    const Json inserted = call(session, "library.insert", {{"doc", assembly}, {"face", hole}, {"size", "M6"}, {"length", 20.0}, {"washer", false}, {"nut", false}, {"reverse", reverse}});
    INFO(inserted.dump());
    REQUIRE(errorOf(inserted).empty());
    const Json screw = componentOf(stateOf(session, assembly), inserted["components"][0].get<std::uint32_t>())["transform"];
    CHECK_THAT(screw["origin"][2].get<double>(), WithinAbs(reverse ? 10.0 : 0.0, 1e-6));
    CHECK_THAT(screw["z"][2].get<double>(), WithinAbs(reverse ? 1.0 : -1.0, 1e-9));
  }
}

TEST_CASE("Insert Fastener takes a standard length equal to the depth of a flat-bottomed hole and refuses a cone") {
  Session session("test");
  const auto flat = plateWith(session, "Flat", {{"diameter", 6.6}, {"depthLimit", "value"}, {"depth", 12.0}, {"tipAngle", 0.0}}, 20.0);
  const auto pointed = plateWith(session, "Pointed", {{"diameter", 6.6}, {"depthLimit", "value"}, {"depth", 12.0}}, 20.0);
  const auto assembly = newPart(session, "Joint");
  const auto first = addComponent(session, assembly, flat);
  const auto second = addComponent(session, assembly, pointed, at(100.0, 0.0, 0.0));
  const Json fit = call(session, "library.fit", {{"doc", assembly}, {"face", on(first, face("hole:2:p1:wall"))}});
  INFO(fit.dump());
  REQUIRE(errorOf(fit).empty());
  CHECK(fit["hole"] == "blind");
  CHECK_THAT(fit["reach"].get<double>(), WithinAbs(12.0, 1e-6));
  CHECK(fit["length"] == 12.0);
  CHECK_THAT(errorOf(call(session, "library.fit", {{"doc", assembly}, {"face", on(second, face("hole:2:p1:tip"))}})), ContainsSubstring("wall of a hole"));
}

TEST_CASE("Insert Fastener on a hole tapped through under a plate stops the screw at the far face") {
  Session session("test");
  const auto base = plateWith(session, "Base", {{"type", "threaded"}, {"size", "M6"}, {"depthLimit", "throughBody"}});
  const auto cover = plateWith(session, "Cover", {{"diameter", 6.6}, {"depthLimit", "throughBody"}});
  const auto assembly = newPart(session, "Joint");
  const auto below = addComponent(session, assembly, base);
  addComponent(session, assembly, cover, at(0.0, 0.0, 10.0));
  const Json fit = call(session, "library.fit", {{"doc", assembly}, {"face", on(below, face("hole:2:p1:wall"))}, {"washer", true}, {"nut", true}});
  INFO(fit.dump());
  REQUIRE(errorOf(fit).empty());
  CHECK(fit["hole"] == "threaded");
  CHECK(fit["sizes"] == Json::array({"M6"}));
  CHECK_THAT(fit["thickness"].get<double>(), WithinAbs(10.0, 1e-6));
  CHECK_THAT(fit["reach"].get<double>(), WithinAbs(20.0, 1e-6));
  CHECK(fit["length"] == 20.0);
}

TEST_CASE("Insert Fastener does not count a part standing beside the hole") {
  Session session("test");
  const auto plate = plateWith(session, "Plate", {{"diameter", 6.6}, {"depthLimit", "throughBody"}});
  const auto wall = newPart(session, "Wall");
  REQUIRE(call(session, "feature.add", {{"doc", wall}, {"type", "block"}, {"params", {{"dx", 40.0}, {"dy", 16.0}, {"dz", 30.0}}}})["id"] == 1);
  const auto assembly = newPart(session, "Joint");
  const auto placed = addComponent(session, assembly, plate);
  // Both walls 4 from the axis, within 1.5 times the radius of the hole, on either side.
  addComponent(session, assembly, wall, at(0.0, 0.0, 10.0));
  addComponent(session, assembly, wall, at(0.0, 24.0, 10.0));
  const Json fit = call(session, "library.fit", {{"doc", assembly}, {"face", on(placed, face("hole:2:p1:wall"))}});
  INFO(fit.dump());
  REQUIRE(errorOf(fit).empty());
  CHECK_THAT(fit["thickness"].get<double>(), WithinAbs(10.0, 1e-6));
}

namespace {

const Json tappedM6 = {{"type", "threaded"}, {"size", "M6"}, {"threadDepthType", "custom"}, {"threadDepth", 6.0}, {"depthLimit", "value"}, {"depth", 8.0}};

}  // namespace

TEST_CASE("Insert Fastener on the clearance hole of a cover over a tapped hole puts the screw of the thread alone, to the end of the thread") {
  Session session("test");
  const auto base = plateWith(session, "Base", tappedM6);
  const auto cover = plateWith(session, "Cover", {{"diameter", 6.6}, {"depthLimit", "throughBody"}});
  const auto assembly = newPart(session, "Joint");
  addComponent(session, assembly, base);
  const auto above = addComponent(session, assembly, cover, at(0.0, 0.0, 10.0));
  const Json hole = on(above, face("hole:2:p1:wall"));
  const auto checkFit = [&] {
    const Json fit = call(session, "library.fit", {{"doc", assembly}, {"face", hole}});
    INFO(fit.dump());
    REQUIRE(errorOf(fit).empty());
    CHECK(fit["hole"] == "blind");
    CHECK(fit["sizes"] == Json::array({"M6"}));
    CHECK_THAT(fit["thickness"].get<double>(), WithinAbs(10.0, 1e-6));
    // The 10 of the cover and the 6 of thread.
    CHECK_THAT(fit["reach"].get<double>(), WithinAbs(16.0, 1e-6));
    CHECK(fit["length"] == 16.0);
  };
  checkFit();
  const Json inserted = call(session, "library.insert", {{"doc", assembly}, {"face", hole}, {"size", "M6"}, {"length", 16.0}, {"washer", true}, {"nut", true}});
  INFO(inserted.dump());
  REQUIRE(errorOf(inserted).empty());
  REQUIRE(inserted["components"].size() == 1);
  const Json state = stateOf(session, assembly);
  CHECK(state["constraints"].size() == 2);
  const Json screw = componentOf(state, inserted["components"][0].get<std::uint32_t>())["transform"];
  CHECK_THAT(screw["origin"][0].get<double>(), WithinAbs(20.0, 1e-6));
  CHECK_THAT(screw["origin"][1].get<double>(), WithinAbs(20.0, 1e-6));
  CHECK_THAT(screw["origin"][2].get<double>(), WithinAbs(20.0, 1e-6));
  CHECK_THAT(screw["z"][2].get<double>(), WithinAbs(1.0, 1e-9));
  // The head of the screw now on the cover does not raise the stack.
  checkFit();
}

TEST_CASE("Insert Fastener measures a tapped hole with a chamfered mouth from the face it is cut in") {
  Session session("test");
  const auto base = plateWith(session, "Base", tappedM6);
  const Json chamfered = call(session, "feature.add", {{"doc", base}, {"type", "chamfer"}, {"params", {{"edges", {"edge(box:1:zmax|hole:2:p1:wall)"}}, {"distance", 1.0}}}});
  INFO(chamfered.dump());
  REQUIRE(chamfered["id"] == 3);
  const Json stats = call(session, "doc.state", {{"doc", base}})["stats"];
  INFO(stats.dump());
  CHECK(stats["valid"] == true);
  // Six of the block, the wall and the point of the drill, the cone of the chamfer.
  CHECK(stats["faces"] == 9);
  const auto cover = plateWith(session, "Cover", {{"diameter", 6.6}, {"depthLimit", "throughBody"}});
  const auto assembly = newPart(session, "Joint");
  const auto below = addComponent(session, assembly, base);
  const auto above = addComponent(session, assembly, cover, at(0.0, 0.0, 10.0));
  for (const Json& hole : {on(below, face("hole:2:p1:wall")), on(above, face("hole:2:p1:wall"))}) {
    const Json fit = call(session, "library.fit", {{"doc", assembly}, {"face", hole}});
    INFO(fit.dump());
    REQUIRE(errorOf(fit).empty());
    CHECK(fit["hole"] == "blind");
    CHECK_THAT(fit["thickness"].get<double>(), WithinAbs(10.0, 1e-6));
    CHECK_THAT(fit["reach"].get<double>(), WithinAbs(16.0, 1e-6));
    CHECK(fit["length"] == 16.0);
  }
}

TEST_CASE("an inserted screw replaced by another length or size of its standard keeps its place and constraints") {
  Session session("test");
  const auto plate = newPart(session, "Plate");
  REQUIRE(call(session, "feature.add", {{"doc", plate}, {"type", "block"}, {"params", {{"dx", 40.0}, {"dy", 40.0}, {"dz", 8.0}}}})["id"] == 1);
  REQUIRE(call(session, "feature.add",
               {{"doc", plate}, {"type", "cylinder"}, {"params", {{"point", {20.0, 20.0, -1.0}}, {"diameter", 6.6}, {"height", 10.0}, {"boolean", "subtract"}}}})["id"] == 2);
  const auto assembly = newPart(session, "Joint");
  addComponent(session, assembly, plate);
  const auto upper = addComponent(session, assembly, plate, at(0.0, 0.0, 8.0));
  const Json hole = on(upper, face("cylinder:2:wall"));
  const Json inserted =
      call(session, "library.insert", {{"doc", assembly}, {"face", hole}, {"screw", "ISO 4762"}, {"size", "M6"}, {"length", 25.0}, {"washer", true}, {"nut", true}});
  REQUIRE(errorOf(inserted).empty());
  const auto screw = inserted["components"][0].get<std::uint32_t>();
  const Json before = componentOf(stateOf(session, assembly), screw)["transform"];
  for (const char* name : {"ISO 4762 M6x30", "ISO 4762 M5x30"}) {
    INFO(name);
    const Json member = call(session, "library.member", {{"standard", "ISO 4762"}, {"name", name}});
    REQUIRE(errorOf(member).empty());
    const Json replaced =
        call(session, "component.replace", {{"doc", assembly}, {"components", {screw}}, {"part", member["doc"]}, {"maintainRelationships", true}});
    INFO(replaced.dump());
    REQUIRE(errorOf(replaced).empty());
    CHECK(replaced["lost"].empty());
    CHECK(replaced["removed"].empty());
    const Json state = stateOf(session, assembly);
    CHECK(state["components"].size() == 5);
    CHECK(state["constraints"].size() == 6);
    for (const Json& constraint : state["constraints"]) {
      INFO(constraint.dump());
      CHECK(constraint.value("status", std::string()) != "conflicting");
      CHECK(constraint.value("status", std::string()) != "lost");
    }
    const Json found = componentOf(state, screw);
    CHECK(found["part"] == member["part"]);
    for (int k = 0; k < 3; ++k) CHECK_THAT(found["transform"]["origin"][k].get<double>(), WithinAbs(before["origin"][k].get<double>(), 1e-6));
  }
}

TEST_CASE("an inserted screw repeated by a pattern and a mirror is replaced through its seed, and with all its other occurrences too") {
  Session session("test");
  const auto plate = newPart(session, "Plate");
  REQUIRE(call(session, "feature.add", {{"doc", plate}, {"type", "block"}, {"params", {{"dx", 60.0}, {"dy", 20.0}, {"dz", 8.0}}}})["id"] == 1);
  for (const double x : {10.0, 30.0, 50.0}) {
    REQUIRE(errorOf(call(session, "feature.add",
                         {{"doc", plate}, {"type", "cylinder"}, {"params", {{"point", {x, 10.0, -1.0}}, {"diameter", 6.6}, {"height", 10.0}, {"boolean", "subtract"}}}}))
                .empty());
  }
  const auto assembly = newPart(session, "Joint");
  addComponent(session, assembly, plate);
  const auto upper = addComponent(session, assembly, plate, at(0.0, 0.0, 8.0));
  const auto insert = [&](const char* wall) {
    const Json inserted = call(session, "library.insert",
                               {{"doc", assembly}, {"face", on(upper, face(wall))}, {"screw", "ISO 4762"}, {"size", "M6"}, {"length", 25.0}, {"washer", true}, {"nut", true}});
    INFO(inserted.dump());
    REQUIRE(errorOf(inserted).empty());
    return inserted["components"][0].get<std::uint32_t>();
  };
  const auto seed = insert("cylinder:2:wall");
  const auto loose = insert("cylinder:4:wall");
  const Json row = call(session, "componentPattern.add",
                        {{"doc", assembly}, {"seed", seed}, {"layout", "linear"}, {"direction1", {{"direction", {1.0, 0.0, 0.0}}, {"count", 3}, {"pitch", 20.0}}}});
  INFO(row.dump());
  REQUIRE(row["components"].size() == 2);
  const auto second = row["components"][0].get<std::uint32_t>();
  const auto third = row["components"][1].get<std::uint32_t>();
  const Json yz = {{"type", "frame"}, {"frame", {{"origin", {0.0, 0.0, 0.0}}, {"x", {0.0, 1.0, 0.0}}, {"y", {0.0, 0.0, 1.0}}, {"normal", {1.0, 0.0, 0.0}}}}};
  const Json mirrored = call(session, "assembly.mirror", {{"doc", assembly}, {"components", Json::array({seed})}, {"plane", yz}});
  INFO(mirrored.dump());
  REQUIRE(mirrored["components"].size() == 1);
  REQUIRE(mirrored["components"][0]["type"] == "reuse");
  const auto image = mirrored["components"][0]["component"].get<std::uint32_t>();
  const Json first = stateOf(session, assembly);
  const std::size_t constraints = first["constraints"].size();
  CHECK(constraints == 12);
  const Json original = componentOf(first, seed)["part"];

  const auto member = [&](const char* name) {
    const Json made = call(session, "library.member", {{"standard", "ISO 4762"}, {"name", name}});
    REQUIRE(errorOf(made).empty());
    return made;
  };
  const auto replace = [&](std::uint32_t component, const Json& by, bool all) {
    return call(session, "component.replace", {{"doc", assembly}, {"components", {component}}, {"part", by["doc"]}, {"maintainRelationships", true}, {"all", all}});
  };
  const auto check = [&](const Json& replaced, std::size_t count, const Json& by, const Json& looseShows) {
    INFO(replaced.dump());
    REQUIRE(errorOf(replaced).empty());
    CHECK(replaced["replaced"].size() == count);
    CHECK(replaced["lost"].empty());
    const Json state = stateOf(session, assembly);
    CHECK(state["constraints"].size() == constraints);
    for (const Json& constraint : state["constraints"]) {
      INFO(constraint.dump());
      CHECK(constraint.value("status", std::string()) != "conflicting");
      CHECK(constraint.value("status", std::string()) != "lost");
    }
    for (const std::uint32_t id : {seed, second, third, image, loose}) {
      INFO(id);
      CHECK(componentOf(state, id)["part"] == (id == loose ? looseShows : by["part"]));
      for (int k = 0; k < 3; ++k) {
        CHECK_THAT(componentOf(state, id)["transform"]["origin"][k].get<double>(), WithinAbs(componentOf(first, id)["transform"]["origin"][k].get<double>(), 1e-6));
      }
    }
  };
  const Json longer = member("ISO 4762 M6x30");
  CHECK_THAT(errorOf(replace(third, longer, false)), Catch::Matchers::ContainsSubstring("replace its seed"));
  CHECK_THAT(errorOf(replace(image, longer, false)), Catch::Matchers::ContainsSubstring("replace its original"));
  // The seed alone brings its instances and its mirror copy; the other screw of the same member stays.
  check(replace(seed, longer, false), 4, longer, original);
  check(replace(loose, longer, false), 1, longer, longer["part"]);
  // Replace All Occurrences from an instance: the seed, what repeats it, and the other screw.
  const Json smaller = member("ISO 4762 M5x30");
  check(replace(second, smaller, true), 5, smaller, smaller["part"]);
}

TEST_CASE("a screw inside a subassembly is replaced there by its path, its constraints kept there, and with all in every assembly below the displayed one") {
  Session session("test");
  const auto plate = newPart(session, "Plate");
  REQUIRE(call(session, "feature.add", {{"doc", plate}, {"type", "block"}, {"params", {{"dx", 40.0}, {"dy", 40.0}, {"dz", 8.0}}}})["id"] == 1);
  REQUIRE(call(session, "feature.add",
               {{"doc", plate}, {"type", "cylinder"}, {"params", {{"point", {20.0, 20.0, -1.0}}, {"diameter", 6.6}, {"height", 10.0}, {"boolean", "subtract"}}}})["id"] == 2);
  const auto joint = newPart(session, "Joint");
  addComponent(session, joint, plate);
  const auto upper = addComponent(session, joint, plate, at(0.0, 0.0, 8.0));
  const Json inserted = call(session, "library.insert",
                             {{"doc", joint}, {"face", on(upper, face("cylinder:2:wall"))}, {"screw", "ISO 4762"}, {"size", "M6"}, {"length", 25.0}, {"washer", true}, {"nut", true}});
  REQUIRE(errorOf(inserted).empty());
  const auto screw = inserted["components"][0].get<std::uint32_t>();
  const Json original = componentOf(stateOf(session, joint), screw);
  const auto frame = newPart(session, "Frame");
  const auto sub = addComponent(session, frame, joint);
  const auto spare = addComponent(session, frame, original["doc"].get<std::uint32_t>(), at(100.0, 0.0, 0.0));
  const std::size_t constraints = stateOf(session, joint)["constraints"].size();
  REQUIRE(constraints == 6);
  const Json& place = original["transform"];

  const auto member = [&](const char* name) {
    const Json made = call(session, "library.member", {{"standard", "ISO 4762"}, {"name", name}});
    REQUIRE(errorOf(made).empty());
    return made;
  };
  const auto check = [&](const Json& replaced, std::size_t count, const Json& by, const Json& spareShows) {
    INFO(replaced.dump());
    REQUIRE(errorOf(replaced).empty());
    CHECK(replaced["replaced"].size() == count);
    CHECK(replaced["lost"].empty());
    const Json state = stateOf(session, joint);
    CHECK(state["components"].size() == 5);
    CHECK(state["constraints"].size() == constraints);
    for (const Json& constraint : state["constraints"]) {
      INFO(constraint.dump());
      CHECK(constraint.value("status", std::string()) != "conflicting");
      CHECK(constraint.value("status", std::string()) != "lost");
    }
    const Json found = componentOf(state, screw);
    CHECK(found["part"] == by["part"]);
    for (int k = 0; k < 3; ++k) CHECK_THAT(found["transform"]["origin"][k].get<double>(), WithinAbs(place["origin"][k].get<double>(), 1e-6));
    const Json top = stateOf(session, frame);
    CHECK(componentOf(top, spare)["part"] == spareShows);
    const Json children = componentOf(top, sub)["children"];
    CHECK(std::any_of(children.begin(), children.end(), [&](const Json& child) { return child["id"] == screw && child["part"] == by["part"]; }));
    const Json file = Json::parse(call(session, "doc.save", {{"doc", joint}, {"alone", true}})["content"].get<std::string>());
    CHECK(componentOf(file["assembly"], screw)["part"] == by["part"]);
    CHECK(file["assembly"]["constraints"].size() == constraints);
  };
  const auto replace = [&](const Json& by, bool all) {
    return call(session, "component.replace",
                {{"doc", frame}, {"occurrence", {sub, screw}}, {"part", by["doc"]}, {"maintainRelationships", true}, {"all", all}});
  };

  // Replace All Occurrences: the subassembly's screw and the displayed assembly's spare, each in its own assembly.
  const Json longer = member("ISO 4762 M6x30");
  const Json all = replace(longer, true);
  check(all, 2, longer, longer["part"]);
  CHECK(all["assemblies"].size() == 2);
  const Json smaller = member("ISO 4762 M5x30");
  const Json alone = replace(smaller, false);
  check(alone, 1, smaller, longer["part"]);
  CHECK(alone["assemblies"] == Json::array({joint}));
  CHECK_FALSE(errorOf(call(session, "component.replace", {{"doc", frame}, {"occurrence", {sub, 99}}, {"part", longer["doc"]}})).empty());
}

TEST_CASE("Insert Fastener on a countersunk hole offers ISO 10642 alone and seats its head by the cone, no washer") {
  Session session("test");
  const auto plate = plateWith(session, "Cover", {{"type", "screwClearance"}, {"size", "M6"}, {"form", "countersunk"}, {"depthLimit", "throughBody"}});
  const auto plain = plateWith(session, "Plain", {{"diameter", 6.6}, {"depthLimit", "throughBody"}});
  const auto assembly = newPart(session, "Joint");
  const auto cover = addComponent(session, assembly, plate);
  const auto other = addComponent(session, assembly, plain, at(100.0, 0.0, 0.0));
  const Json hole = on(cover, face("hole:2:p1:wall"));
  const Json fit = call(session, "library.fit", {{"doc", assembly}, {"face", hole}});
  INFO(fit.dump());
  REQUIRE(errorOf(fit).empty());
  CHECK(fit["hole"] == "through");
  CHECK(fit["screws"] == Json::array({"ISO 10642"}));
  CHECK(fit["size"] == "M6");
  CHECK_THAT(fit["countersink"].get<double>(), WithinAbs(12.6, 1e-6));
  // (13.44 - 12.6) / 2: the head stands 0.42 out of the face.
  CHECK_THAT(fit["seat"].get<double>(), WithinAbs(0.42, 1e-6));
  // 10 of plate, 0.42 of head out, 5.2 of nut and two pitches: 17.62, the next length 20.
  CHECK(fit["length"] == 20.0);
  CHECK(call(session, "library.fit", {{"doc", assembly}, {"face", hole}, {"screw", "ISO 4762"}})["screws"] == Json::array({"ISO 10642"}));
  CHECK_THAT(errorOf(call(session, "library.insert", {{"doc", assembly}, {"face", hole}, {"screw", "ISO 4762"}})), ContainsSubstring("countersunk"));
  const Json beside = on(other, face("hole:2:p1:wall"));
  const Json plainFit = call(session, "library.fit", {{"doc", assembly}, {"face", beside}, {"screw", "ISO 10642"}});
  REQUIRE(errorOf(plainFit).empty());
  CHECK(std::find(plainFit["screws"].begin(), plainFit["screws"].end(), "ISO 10642") == plainFit["screws"].end());
  CHECK_THAT(errorOf(call(session, "library.insert", {{"doc", assembly}, {"face", beside}, {"screw", "ISO 10642"}})), ContainsSubstring("needs a countersunk hole"));

  const Json inserted = call(session, "library.insert", {{"doc", assembly}, {"face", hole}, {"size", "M6"}, {"length", 20.0}, {"washer", true}, {"nut", true}});
  INFO(inserted.dump());
  REQUIRE(errorOf(inserted).empty());
  REQUIRE(inserted["components"].size() == 2);
  CHECK(inserted["members"][0] == "ISO 10642 M6x20");
  CHECK(inserted["members"][1] == "ISO 4032 M6");
  const Json state = stateOf(session, assembly);
  CHECK(state["constraints"].size() == 4);
  for (const Json& constraint : state["constraints"]) {
    INFO(constraint.dump());
    CHECK(constraint.value("status", std::string()) != "conflicting");
    CHECK(constraint.value("status", std::string()) != "lost");
  }
  const Json screw = componentOf(state, inserted["components"][0].get<std::uint32_t>())["transform"];
  const Json nut = componentOf(state, inserted["components"][1].get<std::uint32_t>())["transform"];
  CHECK_THAT(screw["origin"][0].get<double>(), WithinAbs(20.0, 1e-6));
  CHECK_THAT(screw["origin"][1].get<double>(), WithinAbs(20.0, 1e-6));
  CHECK_THAT(screw["origin"][2].get<double>(), WithinAbs(10.42, 1e-6));
  CHECK_THAT(screw["z"][2].get<double>(), WithinAbs(1.0, 1e-9));
  CHECK_THAT(nut["origin"][2].get<double>(), WithinAbs(0.0, 1e-6));
}

TEST_CASE("an ISO 10642 head in the ISO 15065 countersink of its size stands out by half the difference of the diameters") {
  // dk of ISO 10642 against Dc of ISO 15065: positive proud, negative below the face.
  const std::vector<std::pair<std::string, double>> seats{{"M3", 0.21}, {"M4", -0.22}, {"M5", 0.40}, {"M6", 0.42}, {"M8", 0.31}, {"M10", 1.20}};
  Session session("test");
  for (const auto& [size, seat] : seats) {
    INFO(size);
    const auto plate = plateWith(session, "Cover " + size, {{"type", "screwClearance"}, {"size", size}, {"form", "countersunk"}, {"depthLimit", "throughBody"}});
    const auto assembly = newPart(session, "Joint " + size);
    const auto cover = addComponent(session, assembly, plate);
    const Json hole = on(cover, face("hole:2:p1:wall"));
    const Json fit = call(session, "library.fit", {{"doc", assembly}, {"face", hole}, {"size", size}});
    INFO(fit.dump());
    REQUIRE(errorOf(fit).empty());
    CHECK(fit["size"] == size);
    for (const auto& metric : model::standards::metricSizes()) {
      if (metric.name == size) CHECK_THAT(fit["countersink"].get<double>(), WithinAbs(metric.countersink, 1e-6));
    }
    CHECK_THAT(fit["seat"].get<double>(), WithinAbs(seat, 1e-6));
    CHECK_THAT(fit["seat"].get<double>(), WithinAbs((valueIn("ISO 10642", size, "dk") - fit["countersink"].get<double>()) / 2.0, 1e-9));
    if (size != "M4") continue;
    const Json inserted = call(session, "library.insert", {{"doc", assembly}, {"face", hole}, {"size", size}, {"length", 12.0}, {"nut", false}});
    INFO(inserted.dump());
    REQUIRE(errorOf(inserted).empty());
    REQUIRE(inserted["components"].size() == 1);
    const Json screw = componentOf(stateOf(session, assembly), inserted["components"][0].get<std::uint32_t>())["transform"];
    CHECK_THAT(screw["origin"][2].get<double>(), WithinAbs(10.0 - 0.22, 1e-6));
  }
}

TEST_CASE("an ISO 10642 head in the countersink made for it sits flush") {
  Session session("test");
  for (const std::string size : {"M6", "M10"}) {
    INFO(size);
    const auto plate = plateWith(session, "Flush " + size,
                                 {{"type", "screwClearance"}, {"size", size}, {"form", "countersunk"}, {"screwType", "ISO 10642"}, {"depthLimit", "throughBody"}});
    const auto assembly = newPart(session, "Flush joint " + size);
    const auto cover = addComponent(session, assembly, plate);
    const Json hole = on(cover, face("hole:2:p1:wall"));
    const Json fit = call(session, "library.fit", {{"doc", assembly}, {"face", hole}, {"size", size}});
    INFO(fit.dump());
    REQUIRE(errorOf(fit).empty());
    CHECK(fit["screws"] == Json::array({"ISO 10642"}));
    CHECK_THAT(fit["countersink"].get<double>(), WithinAbs(valueIn("ISO 10642", size, "dk"), 1e-6));
    CHECK_THAT(fit["seat"].get<double>(), WithinAbs(0.0, 1e-6));
    const Json inserted = call(session, "library.insert", {{"doc", assembly}, {"face", hole}, {"size", size}, {"length", 20.0}, {"nut", false}});
    INFO(inserted.dump());
    REQUIRE(errorOf(inserted).empty());
    const Json screw = componentOf(stateOf(session, assembly), inserted["components"][0].get<std::uint32_t>())["transform"];
    CHECK_THAT(screw["origin"][2].get<double>(), WithinAbs(10.0, 1e-6));
  }
}

TEST_CASE("an ISO 10642 M6x20 member has the volume of its cone, shank and socket") {
  Session session("test");
  const Json made = call(session, "library.member", {{"standard", "ISO 10642"}, {"name", "ISO 10642 M6x20"}});
  REQUIRE(errorOf(made).empty());
  const Json stats = call(session, "doc.state", {{"doc", made["doc"]}})["stats"];
  INFO(stats.dump());
  // pi/12 k (dk^2 + dk d + d^2) + pi/4 d^2 (L - k) - (sqrt(3)/2) s^2 t, with 3.72, 13.44, 6, 20, 4 and 2.2.
  CHECK_THAT(stats["volume"].get<double>(), WithinRel(719.3349543, 1e-6));
  CHECK(stats["valid"] == true);
}

TEST_CASE("an assembly copied with its library member gives every file with its content and leaves the session as it was") {
  Session session("test");
  const Json standards = catalog(session);
  REQUIRE(standards[0]["template"].is_string());
  const Json made = call(session, "library.member", {{"standard", "ISO 4762"}, {"name", "ISO 4762 M6x20"}});
  REQUIRE(errorOf(made).empty());
  const std::string screw = made["part"].get<std::string>();
  const auto plate = newPart(session, "Plate");
  REQUIRE(call(session, "feature.add", {{"doc", plate}, {"type", "block"}, {"params", {{"dx", 40.0}, {"dy", 40.0}, {"dz", 8.0}}}})["id"] == 1);
  const auto assembly = newPart(session, "Frame");
  addComponent(session, assembly, plate);
  addComponent(session, assembly, made["doc"].get<std::uint32_t>());
  const std::string frame = call(session, "doc.state", {{"doc", assembly}})["part"]["id"].get<std::string>();
  const std::string plateId = call(session, "doc.state", {{"doc", plate}})["part"]["id"].get<std::string>();
  const Json first = call(session, "doc.saveFiles", {{"doc", assembly}, {"paths", {{screw, "../Common/ISO 4762 M6x20.mprt"}}}});
  REQUIRE(errorOf(first).empty());
  Json known = Json::object();
  std::map<std::string, std::string> files;
  for (const Json& file : first["files"]) {
    known[file["part"].get<std::string>()] = file["key"];
    files[file["part"].get<std::string>()] = file["file"].get<std::string>();
  }
  CHECK(files == std::map<std::string, std::string>{{frame, "Frame.mprt"}, {plateId, "Plate.mprt"}, {screw, "../Common/ISO 4762 M6x20.mprt"}});
  REQUIRE(call(session, "feature.add", {{"doc", plate}, {"type", "block"}, {"params", {{"dx", 5.0}, {"dy", 5.0}, {"dz", 20.0}}}})["id"] == 2);

  const Json copy = call(session, "doc.saveFiles",
                         {{"doc", assembly}, {"copy", true}, {"known", known}, {"paths", {{frame, "Frame.mprt"}, {plateId, "Plate.mprt"}, {screw, "Standard Parts/ISO 4762 M6x20.mprt"}}}});
  INFO(copy.dump().substr(0, 400));
  REQUIRE(errorOf(copy).empty());
  REQUIRE(copy["files"].size() == 3);
  Json given = Json::object();
  std::string root;
  for (const Json& file : copy["files"]) {
    CHECK(file["changed"] == true);
    REQUIRE(file["content"].is_string());
    if (file["part"] == screw) {
      CHECK(file["template"] == standards[0]["template"]);
    } else {
      CHECK_FALSE(file.contains("template"));
    }
    if (file["part"] == frame) {
      root = file["content"].get<std::string>();
    } else {
      given[file["part"].get<std::string>()] = {{"content", file["content"]}, {"path", file["file"]}};
    }
  }
  CHECK(Json::parse(root)["links"][screw]["file"] == "Standard Parts/ISO 4762 M6x20.mprt");
  CHECK(call(session, "doc.state", {{"doc", plate}})["saved"] == false);
  CHECK_THAT(errorOf(call(session, "doc.saveFiles", {{"doc", assembly}, {"copy", true}, {"only", Json::array()}})), ContainsSubstring("only"));

  // The work folder keeps its places: the files of the first save, the screw unchanged.
  const Json after = call(session, "doc.saveFiles", {{"doc", assembly}, {"known", known}, {"only", Json::array()}});
  for (const Json& file : after["files"]) {
    INFO(file["name"]);
    CHECK(file["file"] == files[file["part"].get<std::string>()]);
    CHECK(file["changed"] == (file["part"] != screw));
  }

  // The copy opens alone, every component found.
  Session fresh("test");
  const Json opened = call(fresh, "doc.load", {{"content", root}, {"path", "Frame.mprt"}, {"file", true}, {"files", given}});
  INFO(opened.dump().substr(0, 400));
  REQUIRE(errorOf(opened).empty());
  CHECK(opened["unresolved"].empty());

  // Relinked to the standard parts folder unmodified, the screw is written as the copy holds it, so that the copy can be removed.
  for (const char* load : {"automatic", "lightweight", "exact"}) {
    INFO(load);
    Session again("test");
    const Json reopened = call(again, "doc.load", {{"content", root}, {"path", "Frame.mprt"}, {"file", true}, {"load", load}});
    REQUIRE(errorOf(reopened).empty());
    const std::uint32_t doc = reopened["doc"].get<std::uint32_t>();
    const Json found = call(again, "doc.resolve", {{"files", given}, {"load", load}});
    REQUIRE(errorOf(found).empty());
    std::uint32_t screwDoc = 0;
    for (const Json& each : found["resolved"]) {
      if (each["part"] == screw && each["doc"].is_number()) {
        screwDoc = each["doc"].get<std::uint32_t>();
      }
    }
    const Json read = call(again, "doc.saveFiles", {{"doc", doc}, {"known", Json::object()}, {"only", Json::array()}});
    REQUIRE(errorOf(read).empty());
    Json readKeys = Json::object();
    for (const Json& file : read["files"]) {
      if (file["saved"] == true) {
        readKeys[file["part"].get<std::string>()] = file["key"];
      }
    }
    const Json relinked = call(again, "doc.saveFiles", {{"doc", doc}, {"known", readKeys}, {"paths", {{screw, "../Common/ISO 4762 M6x20.mprt"}}}, {"only", screwDoc == 0 ? Json() : Json::array({doc, screwDoc})}});
    REQUIRE(errorOf(relinked).empty());
    bool seen = false;
    for (const Json& file : relinked["files"]) {
      if (file["part"] != screw) {
        continue;
      }
      seen = true;
      CHECK(file["changed"] == true);
      CHECK_FALSE(file.contains("skipped"));
      CHECK(file["file"] == "../Common/ISO 4762 M6x20.mprt");
      REQUIRE(file["content"].is_string());
      const Json written = Json::parse(file["content"].get<std::string>());
      const Json exported = Json::parse(given[screw]["content"].get<std::string>());
      INFO(Json::diff(exported, written).dump().substr(0, 2000));
      CHECK(written == exported);
    }
    CHECK(seen);
  }
}
