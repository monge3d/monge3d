// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <filesystem>
#include <fstream>
#include <sstream>

#include "assembly_support.hpp"

using namespace assembled;
using Catch::Matchers::WithinAbs;

namespace {

// A fixed 100 x 100 x 10 plate shown twice, and a brick standing on the first one.
struct Stand {
  Session session{"test"};
  std::uint32_t plate = blockPart(session, "plate", 100.0, 100.0, 10.0);
  std::uint32_t brickPart = blockPart(session, "brick", 10.0, 20.0, 30.0);
  std::uint32_t stand = newPart(session, "stand");
  std::uint32_t base = addComponent(session, stand, plate);
  std::uint32_t spare = addComponent(session, stand, plate, at(200.0, 0.0, 0.0));
  std::uint32_t brick = addComponent(session, stand, brickPart, at(10.0, 10.0, 40.0));
  std::uint32_t touch = 0;

  Stand() {
    REQUIRE(call(session, "constraint.add", {{"doc", stand}, {"type", "fix"}, {"a", whole(base)}})["status"] == "solved");
    const Json added = call(session, "constraint.add", {{"doc", stand},
                                                        {"type", "touchAlign"},
                                                        {"orientation", "touch"},
                                                        {"a", on(brick, face("box:1:zmin"))},
                                                        {"b", on(base, face("box:1:zmax"))}});
    REQUIRE(added["status"] == "solved");
    touch = added["id"].get<std::uint32_t>();
  }

  Json state() { return stateOf(session, stand); }
  double brickHeight() { return componentOf(state(), brick)["transform"]["origin"][2].get<double>(); }
};

std::string readFile(const std::filesystem::path& file) {
  std::ostringstream content;
  content << std::ifstream(file, std::ios::binary).rdbuf();
  return content.str();
}

}  // namespace

TEST_CASE("a part closed leaves every component of it unloaded, its constraints kept and the others where they were") {
  Stand s;
  REQUIRE_THAT(s.brickHeight(), WithinAbs(10.0, 1e-7));
  REQUIRE(call(s.session, "assembly.setWorkPart", {{"doc", s.stand}, {"occurrence", ids({s.spare})}})["workPart"]["occurrence"] == ids({s.spare}));

  CHECK(call(s.session, "doc.close", {{"doc", s.plate}}) == Json{{"closed", true}});
  const Json state = s.state();
  INFO(state.dump(1));
  CHECK(state["counts"]["unloaded"] == 2);
  CHECK(state["counts"]["components"] == 3);
  CHECK(componentOf(state, s.base)["loaded"] == false);
  CHECK(componentOf(state, s.spare)["loaded"] == false);
  CHECK(componentOf(state, s.base)["partName"] == "plate");
  CHECK(state["occurrences"].size() == 2);
  // The constraints stay, waiting; nothing moved for want of them.
  CHECK(state["constraints"].size() == 2);
  CHECK(constraintOf(state, s.touch)["status"] == "inactive");
  CHECK(constraintOf(state, s.touch)["message"].get<std::string>().find("not loaded") != std::string::npos);
  CHECK_THAT(s.brickHeight(), WithinAbs(10.0, 1e-7));
  // The work part was under the part closed: the assembly is the work part again, with nothing left to refuse.
  CHECK(state["workPart"]["occurrence"] == Json::array());
  CHECK_FALSE(state["workPart"].contains("lost"));
  CHECK(errorOf(call(s.session, "feature.add", {{"doc", s.stand}, {"type", "block"}, {"params", {{"dx", 1.0}, {"dy", 1.0}, {"dz", 1.0}}}})).empty());
  // Clearance says what it could not look at; an interference with an unloaded component is refused.
  const Json clearance = call(s.session, "assembly.clearance", {{"doc", s.stand}});
  CHECK(clearance["unloaded"] == Json{ids({s.base}), ids({s.spare})});
  CHECK(call(s.session, "assembly.clearance", {{"doc", s.stand}, {"components", Json{ids({s.brick})}}})["unloaded"] == Json::array());
  CHECK(errorOf(call(s.session, "assembly.interference", {{"doc", s.stand}, {"a", ids({s.brick})}, {"b", ids({s.base})}})).find("not loaded") !=
        std::string::npos);
  // The history of the assembly is whole: its steps on the unloaded components undo and redo.
  call(s.session, "doc.undo", {{"doc", s.stand}});
  call(s.session, "doc.undo", {{"doc", s.stand}});
  CHECK(s.state()["constraints"].size() == 1);
  call(s.session, "doc.redo", {{"doc", s.stand}});
  CHECK(s.state()["constraints"].size() == 2);
}

TEST_CASE("a part opened again from its file, changed meanwhile, brings its components back as the file has it") {
  Stand s;
  const std::string identity = componentOf(s.state(), s.base)["part"].get<std::string>();
  const std::filesystem::path file = std::filesystem::temp_directory_path() / ("monge3d-close-" + identity + ".mprt");
  std::ofstream(file, std::ios::binary) << call(s.session, "doc.save", {{"doc", s.plate}, {"file", true}})["content"].get<std::string>();
  CHECK(call(s.session, "doc.close", {{"doc", s.plate}, {"ifSaved", true}})["closed"] == true);

  // Another session makes the plate thicker and writes it to the same file.
  {
    Session other("test");
    const auto doc = call(other, "doc.load", {{"content", readFile(file)}, {"file", true}})["doc"].get<std::uint32_t>();
    REQUIRE(errorOf(call(other, "feature.update", {{"doc", doc}, {"id", 1}, {"params", {{"dx", 100.0}, {"dy", 100.0}, {"dz", 25.0}}}})).empty());
    std::ofstream(file, std::ios::binary | std::ios::trunc) << call(other, "doc.save", {{"doc", doc}, {"file", true}})["content"].get<std::string>();
  }

  const Json opened = call(s.session, "doc.load", {{"content", readFile(file)}, {"part", identity}, {"file", true}});
  std::filesystem::remove(file);
  INFO(opened.dump());
  REQUIRE(opened["documents"].size() == 1);
  const auto plate = opened["doc"].get<std::uint32_t>();
  CHECK(call(s.session, "doc.state", {{"doc", plate}})["saved"] == true);
  const Json state = s.state();
  INFO(state.dump(1));
  CHECK(state["counts"]["unloaded"] == 0);
  CHECK(componentOf(state, s.base)["doc"] == plate);
  CHECK(componentOf(state, s.spare)["doc"] == plate);
  CHECK(state["occurrences"].size() == 4);
  CHECK_THAT(call(s.session, "measure.body", {{"doc", s.stand}, {"occurrence", ids({s.spare})}})["volume"].get<double>(), WithinAbs(250000.0, 1e-6));
  // The constraint waited and holds again, on the plate as it is now.
  CHECK(constraintOf(state, s.touch)["status"] == "solved");
  CHECK_THAT(s.brickHeight(), WithinAbs(25.0, 1e-7));
}

TEST_CASE("opening one part of a file is refused for a file without it and for a part already open") {
  Stand s;
  const std::string identity = componentOf(s.state(), s.base)["part"].get<std::string>();
  const std::string assemblyFile = call(s.session, "doc.save", {{"doc", s.stand}})["content"].get<std::string>();
  const std::string brickFile = call(s.session, "doc.save", {{"doc", s.brickPart}})["content"].get<std::string>();
  CHECK(errorOf(call(s.session, "doc.load", {{"content", assemblyFile}, {"part", identity}})) == "plate is already open");
  call(s.session, "doc.close", {{"doc", s.plate}});
  CHECK(errorOf(call(s.session, "doc.load", {{"content", brickFile}, {"part", identity}})) ==
        "this file does not hold the part asked for: it holds brick");
  CHECK(s.state()["counts"]["unloaded"] == 2);
  // The file of the whole assembly holds the plate: only the plate is taken from it.
  const Json opened = call(s.session, "doc.load", {{"content", assemblyFile}, {"part", identity}});
  CHECK(opened["documents"].size() == 1);
  CHECK(s.state()["counts"]["unloaded"] == 0);
  CHECK(call(s.session, "doc.state", {{"doc", opened["doc"]}})["saved"] == false);
}

TEST_CASE("a part with changes no file holds is not closed when the caller asks to be told first") {
  Stand s;
  CHECK(call(s.session, "doc.state", {{"doc", s.plate}})["saved"] == false);
  CHECK(call(s.session, "doc.close", {{"doc", s.plate}, {"ifSaved", true}}) == Json{{"closed", false}, {"unsaved", true}});
  CHECK(s.state()["counts"]["unloaded"] == 0);

  // A save that is not to a file, as the page keeps its own copy, leaves the part unsaved.
  call(s.session, "doc.save", {{"doc", s.plate}});
  CHECK(call(s.session, "doc.state", {{"doc", s.plate}})["saved"] == false);
  call(s.session, "doc.save", {{"doc", s.plate}, {"file", true}});
  CHECK(call(s.session, "doc.state", {{"doc", s.plate}})["saved"] == true);
  REQUIRE(errorOf(call(s.session, "feature.update", {{"doc", s.plate}, {"id", 1}, {"params", {{"dx", 100.0}, {"dy", 100.0}, {"dz", 12.0}}}})).empty());
  CHECK(call(s.session, "doc.state", {{"doc", s.plate}})["saved"] == false);

  // The file of the assembly holds every part it shows: all of them are saved by it, and that survives a restart of the engine.
  call(s.session, "doc.save", {{"doc", s.stand}, {"file", true}});
  CHECK(call(s.session, "doc.state", {{"doc", s.plate}})["saved"] == true);
  CHECK(call(s.session, "doc.state", {{"doc", s.brickPart}})["saved"] == true);
  CHECK(call(s.session, "doc.state", {{"doc", s.stand}})["saved"] == true);
  Session restarted("test");
  call(restarted, "session.restore", call(s.session, "session.save"));
  CHECK(call(restarted, "doc.state", {{"doc", s.plate}})["saved"] == true);

  CHECK(call(s.session, "doc.close", {{"doc", s.plate}, {"ifSaved", true}}) == Json{{"closed", true}});
  CHECK(s.state()["counts"]["unloaded"] == 2);
}

TEST_CASE("a file opened while its parts are open brings copies that no file holds, and the part asked for by name is told apart") {
  Stand s;
  const std::string assemblyFile = call(s.session, "doc.save", {{"doc", s.stand}, {"file", true}})["content"].get<std::string>();
  const Json opened = call(s.session, "doc.load", {{"content", assemblyFile}, {"file", true}});
  REQUIRE(opened["documents"].size() == 3);
  for (const Json& copy : opened["documents"]) {
    CHECK(call(s.session, "doc.state", {{"doc", copy}})["saved"] == false);
    CHECK(call(s.session, "doc.close", {{"doc", copy}, {"ifSaved", true}})["closed"] == false);
  }
  CHECK(call(s.session, "doc.state", {{"doc", s.plate}})["saved"] == true);

  // Another plate, made apart, has the name but not the identity of the one the components show.
  const std::string identity = componentOf(s.state(), s.base)["part"].get<std::string>();
  Session other("test");
  const auto namesake = blockPart(other, "plate", 100.0, 100.0, 10.0);
  const std::string namesakeFile = call(other, "doc.save", {{"doc", namesake}})["content"].get<std::string>();
  call(s.session, "doc.close", {{"doc", s.plate}});
  CHECK(errorOf(call(s.session, "doc.load", {{"content", namesakeFile}, {"part", identity}})) ==
        "this file holds a part named plate that is not the one the components show: the two were made apart and only share the name");
}

TEST_CASE("closing a part sends back only the work parts under it") {
  Stand s;
  const auto bench = newPart(s.session, "bench");
  const auto held = addComponent(s.session, bench, s.brickPart);
  REQUIRE(call(s.session, "assembly.setWorkPart", {{"doc", bench}, {"occurrence", ids({held})}})["workPart"]["occurrence"] == ids({held}));
  REQUIRE(call(s.session, "component.update", {{"doc", bench}, {"component", held}, {"suppressed", true}}).is_object());
  REQUIRE(stateOf(s.session, bench)["workPart"]["lost"] == ids({held}));
  REQUIRE(call(s.session, "assembly.setWorkPart", {{"doc", s.stand}, {"occurrence", ids({s.brick})}})["workPart"]["occurrence"] == ids({s.brick}));

  call(s.session, "doc.close", {{"doc", s.plate}});
  // Neither the work part of the stand, which is not the plate, nor the lost one of the bench moved.
  CHECK(s.state()["workPart"]["occurrence"] == ids({s.brick}));
  CHECK(stateOf(s.session, bench)["workPart"]["lost"] == ids({held}));
}

TEST_CASE("an assembly file opened with the structure only leaves every part without components unloaded, each loadable alone") {
  std::string assemblyFile;
  std::string plateIdentity;
  std::uint32_t spare = 0;
  {
    Stand s;
    plateIdentity = componentOf(s.state(), s.base)["part"].get<std::string>();
    spare = s.spare;
    assemblyFile = call(s.session, "doc.save", {{"doc", s.stand}})["content"].get<std::string>();
  }
  Session session("test");
  CHECK(errorOf(call(session, "doc.load", {{"content", assemblyFile}, {"scope", "parts"}})) == R"(scope is "all" or "structure", not "parts")");
  const Json opened = call(session, "doc.load", {{"content", assemblyFile}, {"scope", "structure"}});
  INFO(opened.dump());
  REQUIRE(opened["documents"].size() == 1);
  const auto stand = opened["doc"].get<std::uint32_t>();
  Json state = stateOf(session, stand);
  CHECK(state["counts"]["components"] == 3);
  CHECK(state["counts"]["unloaded"] == 3);
  CHECK(state["occurrences"].size() == 1);
  for (const Json& component : state["components"]) {
    CHECK(component["loaded"] == false);
  }
  // The constraints wait for their components; nothing moved for want of them.
  for (const Json& constraint : state["constraints"]) {
    CHECK(constraint["status"] == "inactive");
  }

  // Loaded on demand from the same file: both components of the plate come back, the brick stays unloaded.
  const Json plate = call(session, "doc.load", {{"content", assemblyFile}, {"part", plateIdentity}});
  REQUIRE(plate["documents"].size() == 1);
  state = stateOf(session, stand);
  CHECK(state["counts"]["unloaded"] == 1);
  CHECK(state["occurrences"].size() == 3);
  CHECK(componentOf(state, spare)["loaded"] == true);
  CHECK_THAT(call(session, "measure.body", {{"doc", stand}, {"occurrence", ids({spare})}})["volume"].get<double>(), WithinAbs(100000.0, 1e-6));

  // Without a scope, every part of the file.
  Session whole("test");
  CHECK(call(whole, "doc.load", {{"content", assemblyFile}})["documents"].size() == 3);
}

TEST_CASE("an assembly file partially loaded leaves unloaded the parts no shown component displays, each loadable alone") {
  std::string assemblyFile;
  std::string brickIdentity;
  std::uint32_t brick = 0;
  std::uint32_t spare = 0;
  {
    Stand s;
    brick = s.brick;
    spare = s.spare;
    brickIdentity = componentOf(s.state(), s.brick)["part"].get<std::string>();
    REQUIRE(errorOf(call(s.session, "component.update", {{"doc", s.stand}, {"component", s.brick}, {"visible", false}})).empty());
    assemblyFile = call(s.session, "doc.save", {{"doc", s.stand}})["content"].get<std::string>();
  }
  Session session("test");
  CHECK(errorOf(call(session, "doc.load", {{"content", assemblyFile}, {"load", "some"}})) == R"(load is "automatic", "partial", "lightweight" or "exact", not "some")");
  const Json opened = call(session, "doc.load", {{"content", assemblyFile}, {"load", "partial"}});
  INFO(opened.dump());
  REQUIRE(opened["documents"].size() == 2);
  const auto stand = opened["doc"].get<std::uint32_t>();
  Json state = stateOf(session, stand);
  CHECK(state["counts"]["unloaded"] == 1);
  CHECK(componentOf(state, brick)["loaded"] == false);
  CHECK(componentOf(state, spare)["loaded"] == true);
  CHECK_THAT(call(session, "measure.body", {{"doc", stand}, {"occurrence", ids({spare})}})["volume"].get<double>(), WithinAbs(100000.0, 1e-6));

  const Json loaded = call(session, "doc.load", {{"content", assemblyFile}, {"part", brickIdentity}, {"load", "partial"}});
  REQUIRE(loaded["documents"].size() == 1);
  state = stateOf(session, stand);
  CHECK(state["counts"]["unloaded"] == 0);
  CHECK_THAT(call(session, "measure.body", {{"doc", stand}, {"occurrence", ids({brick})}})["volume"].get<double>(), WithinAbs(6000.0, 1e-6));
  // Saved after it, the file holds every part again.
  Session whole("test");
  CHECK(call(whole, "doc.load", {{"content", call(session, "doc.save", {{"doc", stand}})["content"].get<std::string>()}})["documents"].size() == 3);
}

namespace {

struct StructureOnly {
  std::string file;
  std::uint32_t base = 0;
  std::uint32_t spare = 0;
  std::uint32_t brick = 0;
  Session session{"test"};
  std::uint32_t stand = 0;

  StructureOnly() {
    {
      Stand s;
      base = s.base;
      spare = s.spare;
      brick = s.brick;
      file = call(s.session, "doc.save", {{"doc", s.stand}, {"file", true}})["content"].get<std::string>();
    }
    stand = call(session, "doc.load", {{"content", file}, {"scope", "structure"}, {"file", true}})["doc"].get<std::uint32_t>();
    REQUIRE(stateOf(session, stand)["counts"]["unloaded"] == 3);
  }

  // The file opened whole in a session of its own: every part, each occurrence at its volume and place.
  void opensWhole(const std::string& saved) const {
    Session whole("test");
    const Json opened = call(whole, "doc.load", {{"content", saved}});
    INFO(opened.dump());
    CHECK(opened["documents"].size() == 3);
    const auto root = opened["doc"].get<std::uint32_t>();
    const Json state = stateOf(whole, root);
    CHECK(state["counts"]["unloaded"] == 0);
    CHECK(state["occurrences"].size() == 4);
    CHECK(state["constraints"].size() == 2);
    for (const auto& [occurrence, volume] : {std::pair{base, 100000.0}, std::pair{spare, 100000.0}, std::pair{brick, 6000.0}}) {
      const Json body = call(whole, "measure.body", {{"doc", root}, {"occurrence", ids({occurrence})}});
      CHECK_THAT(body["volume"].get<double>(), WithinAbs(volume, 1e-6));
    }
    CHECK_THAT(componentOf(state, brick)["transform"]["origin"][2].get<double>(), WithinAbs(10.0, 1e-7));
  }
};

}  // namespace

TEST_CASE("an assembly opened with the structure only is saved with the parts it left unloaded, as they were read") {
  StructureOnly o;
  const Json saved = call(o.session, "doc.save", {{"doc", o.stand}, {"file", true}});
  CHECK(saved["missing"] == Json::array());
  CHECK(saved["parts"] == 3);
  o.opensWhole(saved["content"].get<std::string>());
  // The automatic save writes them as well, its texts apart.
  const Json pooled = call(o.session, "doc.save", {{"doc", o.stand}, {"pooled", true}});
  CHECK(pooled["missing"] == Json::array());
  CHECK(pooled["parts"] == 3);

  // A part opened, then closed, is written as the last save wrote it.
  const Json brick = call(o.session, "doc.load", {{"content", o.file}, {"part", componentOf(stateOf(o.session, o.stand), o.brick)["part"]}});
  REQUIRE(brick["documents"].size() == 1);
  CHECK(call(o.session, "doc.save", {{"doc", o.stand}, {"file", true}})["parts"] == 3);
  CHECK(errorOf(call(o.session, "doc.close", {{"doc", brick["doc"]}})).empty());
  o.opensWhole(call(o.session, "doc.save", {{"doc", o.stand}, {"file", true}})["content"].get<std::string>());
}

TEST_CASE("files of a work folder written after an opening with the structure only hold the parts left unloaded") {
  StructureOnly o;
  const Json saved = call(o.session, "doc.saveFiles", {{"doc", o.stand}});
  INFO(saved.dump());
  CHECK(saved["missing"] == Json::array());
  REQUIRE(saved["files"].size() == 3);
  std::size_t carried = 0;
  for (const Json& written : saved["files"]) {
    CHECK(written["changed"] == true);
    REQUIRE(written.contains("content"));
    if (written["doc"] == 0) {
      ++carried;
      const Json part = Json::parse(written["content"].get<std::string>());
      CHECK(part["format"] == "monge3d-part");
      CHECK(part["id"] == written["part"]);
    }
  }
  CHECK(carried == 2);
}

TEST_CASE("the files of parts left unloaded by the structure only, never written, go with the assembly given alone, and a reading places none") {
  StructureOnly o;
  const auto carriedOf = [](const Json& answer) {
    Json found = Json::array();
    for (const Json& file : answer["files"]) {
      if (file["doc"] == 0) {
        found.push_back(file);
      }
    }
    return found;
  };
  // Asked with `only` empty: nothing given, so a later save still finds these files new.
  const Json reading = call(o.session, "doc.saveFiles", {{"doc", o.stand}, {"only", Json::array()}});
  INFO(reading.dump());
  REQUIRE(carriedOf(reading).size() == 2);
  for (const Json& file : carriedOf(reading)) {
    CHECK(file["skipped"] == true);
    CHECK_FALSE(file.contains("content"));
  }
  const Json alone = call(o.session, "doc.saveFiles", {{"doc", o.stand}, {"only", ids({o.stand})}});
  INFO(alone.dump());
  REQUIRE(carriedOf(alone).size() == 2);
  for (const Json& file : carriedOf(alone)) {
    CHECK_FALSE(file.contains("skipped"));
    CHECK(file["included"] == true);
    CHECK(file["changed"] == true);
    CHECK(file["why"] == "new");
    CHECK(Json::parse(file["content"].get<std::string>())["id"] == file["part"]);
  }
  // Given once, they are skipped by the next save of the assembly alone.
  for (const Json& file : carriedOf(call(o.session, "doc.saveFiles", {{"doc", o.stand}, {"only", ids({o.stand})}}))) {
    CHECK(file["skipped"] == true);
  }
}

TEST_CASE("a session restored keeps the parts left unloaded by the structure only, and a save is refused for one whose content it lost") {
  StructureOnly o;
  const Json session = call(o.session, "session.save", {{"history", true}});
  REQUIRE(session["carried"].size() == 2);

  Session restored("test");
  REQUIRE(errorOf(call(restored, "session.restore", session)).empty());
  const Json saved = call(restored, "doc.save", {{"doc", o.stand}, {"file", true}});
  CHECK(saved["missing"] == Json::array());
  o.opensWhole(saved["content"].get<std::string>());

  Json lost = session;
  for (Json& entry : lost["carried"]) {
    if (entry["name"] == "brick") {
      entry.erase("content");
    }
  }
  Session lacking("test");
  REQUIRE(errorOf(call(lacking, "session.restore", lost)).empty());
  CHECK(errorOf(call(lacking, "doc.save", {{"doc", o.stand}, {"file", true}})).find("the content of brick, left unloaded by Structure Only, is not held") != std::string::npos);
  CHECK_FALSE(errorOf(call(lacking, "doc.saveFiles", {{"doc", o.stand}})).empty());
}

namespace {

// A brick held on a fixed plate by two constraints on faces, a loose cube, and the volume of the brick measured
// associatively at the assembly; every part saved with its facets.
struct Bench {
  Json single;
  Json files;
  std::string volume;

  Bench() {
    Session session("test");
    const auto plate = blockPart(session, "plate", 100.0, 100.0, 10.0);
    const auto brickPart = blockPart(session, "brick", 10.0, 10.0, 10.0);
    const auto cube = blockPart(session, "cube", 5.0, 5.0, 5.0);
    const auto bench = newPart(session, "bench");
    const auto base = addComponent(session, bench, plate);
    const auto brick = addComponent(session, bench, brickPart, at(0.0, 0.0, 10.0));
    addComponent(session, bench, cube, at(50.0, 50.0, 50.0));
    REQUIRE(call(session, "constraint.add", {{"doc", bench}, {"type", "fix"}, {"a", whole(base)}})["status"] == "solved");
    REQUIRE(call(session, "constraint.add", {{"doc", bench}, {"type", "touchAlign"}, {"orientation", "touch"}, {"a", on(brick, face("box:1:zmin"))}, {"b", on(base, face("box:1:zmax"))}})["status"] ==
            "solved");
    REQUIRE(call(session, "constraint.add", {{"doc", bench}, {"type", "touchAlign"}, {"orientation", "align"}, {"a", on(brick, face("box:1:ymin"))}, {"b", on(base, face("box:1:ymin"))}})["status"] ==
            "solved");
    const Json occurrences = Json::array({Json{{"occurrence", ids({brick})}, {"body", "1"}}});
    const Json terms = Json::array({Json{{"what", "body"}, {"params", {{"occurrences", occurrences}}}, {"key", "/volume"}}});
    const Json measured = call(session, "expression.measure", {{"doc", bench}, {"unit", "none"}, {"associative", true}, {"measure", {{"terms", terms}}}});
    REQUIRE(measured.contains("name"));
    volume = measured["name"].get<std::string>();
    single = call(session, "doc.save", {{"doc", bench}});
    files = call(session, "doc.saveFiles", {{"doc", bench}});
    REQUIRE(errorOf(single).empty());
    REQUIRE(errorOf(files).empty());
  }
};

std::size_t exactParts(const Json& state, const Json& root) {
  std::size_t exact = 0;
  for (const Json& part : state["parts"]) {
    exact += part["doc"] != root && part.value("loadState", "") == "exact" ? 1 : 0;
  }
  return exact;
}

double expressionValue(Session& session, const Json& doc, const std::string& name) {
  const Json state = call(session, "doc.state", {{"doc", doc}});
  for (const Json& entry : state["expressions"]) {
    if (entry["name"] == name) {
      return entry["value"].get<double>();
    }
  }
  FAIL("no expression " << name);
  return 0.0;
}

// Nothing builds the parts: the constraints on their faces wait, the measure keeps its value.
void checkMinimal(Session& session, const Json& root, const std::string& volume) {
  const Json state = call(session, "assembly.state", {{"doc", root}});
  std::size_t lightweight = 0;
  for (const Json& part : state["parts"]) {
    lightweight += part.value("loadState", "") == "lightweight" ? 1 : 0;
  }
  CHECK(lightweight == 3);
  CHECK(exactParts(state, root) == 0);
  std::size_t waiting = 0;
  for (const Json& constraint : state["constraints"]) {
    INFO(constraint.dump());
    waiting += constraint["status"] == "inactive" ? 1 : 0;
  }
  CHECK(waiting == 2);
  CHECK_THAT(expressionValue(session, root, volume), WithinAbs(1000.0, 1e-6));
  CHECK(exactParts(call(session, "assembly.state", {{"doc", root}}), root) == 0);
}

}  // namespace

TEST_CASE("Minimally Load leaves constrained and measured components lightweight until Show Exact", "[assembly][load]") {
  const Bench bench;
  SECTION("one file") {
    Session session("test");
    const Json opened = call(session, "doc.load", {{"content", bench.single["content"]}, {"file", true}, {"load", "lightweight"}});
    REQUIRE(errorOf(opened).empty());
    CHECK(opened["lightweight"].size() == 3);
    const Json& root = opened["doc"];
    checkMinimal(session, root, bench.volume);

    // Show Exact of the plate and the brick solves the constraints that waited for them; the cube stays lightweight.
    std::vector<std::uint32_t> held;
    const Json opening = call(session, "assembly.state", {{"doc", root}});
    for (const Json& part : opening["parts"]) {
      if (part["name"] != "cube" && part["doc"] != root) {
        held.push_back(part["doc"].get<std::uint32_t>());
      }
    }
    REQUIRE(held.size() == 2);
    REQUIRE(errorOf(call(session, "doc.loadState", {{"docs", held}, {"state", "exact"}})).empty());
    const Json shown = call(session, "assembly.state", {{"doc", root}});
    CHECK(exactParts(shown, root) == 2);
    for (const Json& constraint : shown["constraints"]) {
      INFO(constraint.dump());
      CHECK(constraint["status"] == "solved");
    }
  }
  SECTION("a work folder, the parts found after the assembly") {
    Session session("test");
    const Json files = bench.files["files"];
    const Json& root = files[0];
    const Json opened = call(session, "doc.load", {{"content", root["content"]}, {"path", root["file"]}, {"file", true}, {"load", "lightweight"}});
    REQUIRE(errorOf(opened).empty());
    CHECK(opened["unresolved"].size() == 3);
    Json given = Json::object();
    for (const Json& file : files) {
      if (file != root) {
        given[file["part"].get<std::string>()] = {{"content", file["content"]}, {"path", file["file"]}};
      }
    }
    const Json resolved = call(session, "doc.resolve", {{"files", given}, {"load", "lightweight"}});
    REQUIRE(errorOf(resolved).empty());
    CHECK(resolved["lightweight"].size() == 3);
    checkMinimal(session, opened["doc"], bench.volume);
  }
  SECTION("Fully Load builds them all") {
    Session session("test");
    const Json opened = call(session, "doc.load", {{"content", bench.single["content"]}, {"file", true}, {"load", "exact"}});
    REQUIRE(errorOf(opened).empty());
    CHECK(exactParts(call(session, "assembly.state", {{"doc", opened["doc"]}}), opened["doc"]) == 3);
  }
}
