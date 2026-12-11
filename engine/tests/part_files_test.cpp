// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <array>
#include <chrono>
#include <cstddef>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <map>
#include <sstream>
#include <numbers>
#include <optional>
#include <set>
#include <string>
#include <vector>

#include "assembly_support.hpp"
#include "facets.hpp"
#include "kernel/solid.hpp"
#include "stage_timing.hpp"
#include "work_paths.hpp"

using namespace assembled;
using Catch::Matchers::WithinAbs;
using Catch::Matchers::WithinRel;

namespace {

constexpr double plateVolume = 100.0 * 60.0 * 10.0;
const double boltVolume = std::numbers::pi * 3.0 * 3.0 * 20.0;

// frame: a fixed plate, the subassembly corner twice and a bolt; corner: two bolts.
struct Frame {
  Session session{"test"};
  std::uint32_t plate = blockPart(session, "plate", 100.0, 60.0, 10.0);
  std::uint32_t bolt = cylinderPart(session, "bolt", 6.0, 20.0);
  std::uint32_t corner = newPart(session, "corner");
  std::uint32_t frame = newPart(session, "frame");
  std::uint32_t base = 0;

  Frame() {
    addComponent(session, corner, bolt);
    addComponent(session, corner, bolt, at(10.0, 0.0, 0.0));
    base = addComponent(session, frame, plate);
    addComponent(session, frame, corner, at(20.0, 20.0, 10.0));
    addComponent(session, frame, corner, at(70.0, 20.0, 10.0));
    addComponent(session, frame, bolt, at(50.0, 50.0, 10.0));
    REQUIRE(call(session, "constraint.add", {{"doc", frame}, {"type", "fix"}, {"a", whole(base)}})["status"] == "solved");
  }
};

std::string identityOf(Session& session, std::uint32_t doc) { return call(session, "doc.state", {{"doc", doc}})["part"]["id"].get<std::string>(); }

// The files of a save by part name.
std::map<std::string, Json> byName(const Json& saved) {
  std::map<std::string, Json> files;
  for (const Json& file : saved["files"]) {
    files[file["name"].get<std::string>()] = file;
  }
  return files;
}

// What `doc.resolve` takes: every file of a save but those named in `leftOut`.
Json filesOf(const std::map<std::string, Json>& files, const std::set<std::string>& leftOut = {}, const std::string& folder = "") {
  Json given = Json::object();
  for (const auto& [name, file] : files) {
    if (name != "frame" && !leftOut.contains(name)) {
      given[file["part"].get<std::string>()] = {{"content", file["content"]}, {"path", folder + file["file"].get<std::string>()}};
    }
  }
  return given;
}

// Every occurrence by its path: its part and where it stands.
std::map<std::vector<std::uint32_t>, Json> placements(const Json& state) {
  std::map<std::vector<std::uint32_t>, Json> found;
  for (const Json& occurrence : state["occurrences"]) {
    found[occurrence["path"].get<std::vector<std::uint32_t>>()] = {occurrence["part"], occurrence["matrix"]};
  }
  return found;
}

void checkBox(const Json& box, const std::array<double, 3>& low, const std::array<double, 3>& high) {
  INFO(box.dump());
  REQUIRE(box.is_array());
  REQUIRE(box.size() == 2);
  checkVector(box[0], low, 1e-6);
  checkVector(box[1], high, 1e-6);
}

double volumeOf(Session& session, std::uint32_t doc) { return call(session, "measure.body", {{"doc", doc}})["volume"].get<double>(); }

std::uint32_t docOf(Session& session, const std::string& identity) {
  const Json answered = call(session, "session.save");
  for (const Json& entry : answered["documents"]) {
    if (Json::parse(entry["content"].get<std::string>())["id"] == identity) {
      return entry["doc"].get<std::uint32_t>();
    }
  }
  FAIL("no document of the part");
  return 0;
}

Json componentByPart(const Json& state, const std::string& identity) {
  for (const Json& component : state["components"]) {
    if (component["part"] == identity) {
      return component;
    }
  }
  FAIL("no component of the part");
  return {};
}

}  // namespace

TEST_CASE("An assembly of three levels is saved as one file per part and opens again the same from them", "[files][assembly]") {
  Frame f;
  const Json before = stateOf(f.session, f.frame);
  const Json saved = call(f.session, "doc.saveFiles", {{"doc", f.frame}});
  INFO(saved.dump(1).substr(0, 4000));
  REQUIRE(saved["files"].size() == 4);
  CHECK(saved["missing"] == Json::array());
  const auto files = byName(saved);
  // The root first, each file under a name of its part beside it, all new.
  CHECK(saved["files"][0]["name"] == "frame");
  for (const auto& [name, file] : files) {
    CHECK(file["file"] == name + ".mprt");
    CHECK(file["changed"] == true);
    CHECK(file["why"] == "new");
    const Json content = Json::parse(file["content"].get<std::string>());
    CHECK(content["format"] == "monge3d-part");
    CHECK(content["version"] == 4);
    CHECK(content["id"] == file["part"]);
  }
  // An assembly names each part it shows once, by identity, file and name; a part shows nothing.
  const Json frameFile = Json::parse(files.at("frame")["content"].get<std::string>());
  REQUIRE(frameFile["links"].size() == 3);
  const Json& cornerLink = frameFile["links"][identityOf(f.session, f.corner)];
  CHECK(cornerLink["file"] == "corner.mprt");
  CHECK(cornerLink["name"] == "corner");
  checkBox(cornerLink["box"], {-3.0, -3.0, 0.0}, {13.0, 3.0, 20.0});
  checkBox(frameFile["links"][identityOf(f.session, f.plate)]["box"], {0.0, 0.0, 0.0}, {100.0, 60.0, 10.0});
  CHECK(Json::parse(files.at("corner")["content"].get<std::string>())["links"].size() == 1);
  CHECK_FALSE(Json::parse(files.at("bolt")["content"].get<std::string>()).contains("links"));
  // The picture of the frame draws its 6 occurrences from the facets of the files of 2 parts, none copied into it.
  const Json picture = Json::parse(frameFile["contents"][frameFile["picture"]["key"].get<std::string>()].get<std::string>().substr(18));
  CHECK(picture["parts"].size() == 2);
  CHECK(picture["occurrences"].size() == 6);
  for (const Json& part : picture["parts"]) {
    const Json held = Json::parse(files.at(part["file"].get<std::string>().substr(0, part["file"].get<std::string>().size() - 5))["content"].get<std::string>());
    CHECK(held["facets"]["key"] == part["facets"]);
    CHECK(held["contents"].contains(part["facets"].get<std::string>()));
    CHECK_FALSE(frameFile["contents"].contains(part["facets"].get<std::string>()));
  }
  CHECK(frameFile["contents"].size() == 1);

  Session other("test");
  const Json opened = call(other, "doc.load", {{"content", files.at("frame")["content"]}, {"path", "frame.mprt"}, {"file", true}});
  REQUIRE(errorOf(opened).empty());
  // The root alone: what it shows waits, each part with the file it was in.
  REQUIRE(opened["unresolved"].size() == 3);
  for (const Json& waiting : opened["unresolved"]) {
    CHECK(waiting["file"] == waiting["name"].get<std::string>() + ".mprt");
  }
  const Json resolved = call(other, "doc.resolve", {{"files", filesOf(files)}});
  INFO(resolved.dump(1));
  CHECK(resolved["resolved"].size() == 3);
  CHECK(resolved["rejected"] == Json::array());
  CHECK(resolved["relinked"] == Json::array());
  CHECK(resolved["unresolved"] == Json::array());
  const auto frame = opened["doc"].get<std::uint32_t>();
  const Json after = stateOf(other, frame);
  CHECK(after["counts"] == before["counts"]);
  CHECK(after["counts"]["occurrences"] == 8);
  CHECK(placements(after) == placements(before));
  CHECK(after["constraints"].size() == 1);
  CHECK(after["constraints"][0]["status"] == "solved");
  CHECK_THAT(volumeOf(other, docOf(other, identityOf(f.session, f.plate))), WithinRel(plateVolume, 1e-9));
  CHECK_THAT(volumeOf(other, docOf(other, identityOf(f.session, f.bolt))), WithinRel(boltVolume, 1e-3));
  // Read from the files they are saved as: saved again, nothing has changed.
  const Json answered = call(other, "session.save");
  for (const Json& entry : answered["documents"]) {
    CHECK(entry["saved"] == true);
  }
  Json known = Json::object();
  for (const Json& file : saved["files"]) {
    known[file["part"].get<std::string>()] = file["key"];
  }
  const Json again = call(other, "doc.saveFiles", {{"doc", frame}, {"known", known}});
  for (const Json& file : again["files"]) {
    INFO(file["name"]);
    CHECK(file["changed"] == false);
    CHECK_FALSE(file.contains("content"));
  }
}

TEST_CASE("A part edited flags its own file and those of the assemblies above it, not the others", "[files][assembly]") {
  Frame f;
  Json known = Json::object();
  const Json answered = call(f.session, "doc.saveFiles", {{"doc", f.frame}});
  for (const Json& file : answered["files"]) {
    known[file["part"].get<std::string>()] = file["key"];
  }
  const auto changes = [&] {
    std::map<std::string, std::string> flagged;
    const Json saved = call(f.session, "doc.saveFiles", {{"doc", f.frame}, {"known", known}});
    for (const Json& file : saved["files"]) {
      known[file["part"].get<std::string>()] = file["key"];
      if (file["changed"] == true) {
        flagged[file["name"].get<std::string>()] = file["why"].get<std::string>();
      }
    }
    return flagged;
  };
  CHECK(changes().empty());
  // The plate is the frame's alone: the frame draws it otherwise, the corner and the bolt are as they were.
  REQUIRE(errorOf(call(f.session, "feature.update", {{"doc", f.plate}, {"id", 1}, {"params", {{"dx", 100.0}, {"dy", 60.0}, {"dz", 12.0}}}})).empty());
  CHECK(changes() == std::map<std::string, std::string>{{"plate", "content"}, {"frame", "components"}});
  // The bolt is in the corner and in the frame: both draw it otherwise, the plate is as it was.
  REQUIRE(errorOf(call(f.session, "feature.update", {{"doc", f.bolt}, {"id", 1}, {"params", {{"diameter", 8.0}, {"height", 20.0}}}})).empty());
  CHECK(changes() == std::map<std::string, std::string>{{"bolt", "content"}, {"corner", "components"}, {"frame", "components"}});
  // A component moved changes the frame itself.
  const Json corners = stateOf(f.session, f.frame)["components"];
  call(f.session, "component.setTransform", {{"doc", f.frame}, {"component", corners[3]["id"]}, {"transform", at(60.0, 50.0, 10.0)}});
  CHECK(changes() == std::map<std::string, std::string>{{"frame", "content"}});
}

TEST_CASE("Only the documents asked for are given and count as saved; the others are listed as they are", "[files][assembly]") {
  Frame f;
  Json known = Json::object();
  for (const Json saved = call(f.session, "doc.saveFiles", {{"doc", f.frame}}); const Json& file : saved["files"]) {
    known[file["part"].get<std::string>()] = file["key"];
  }
  REQUIRE(errorOf(call(f.session, "feature.update", {{"doc", f.plate}, {"id", 1}, {"params", {{"dx", 100.0}, {"dy", 60.0}, {"dz", 12.0}}}})).empty());
  REQUIRE(errorOf(call(f.session, "feature.update", {{"doc", f.bolt}, {"id", 1}, {"params", {{"diameter", 8.0}, {"height", 20.0}}}})).empty());
  const auto savedState = [&](std::uint32_t doc) { return call(f.session, "doc.state", {{"doc", doc}})["saved"].get<bool>(); };

  // Nothing asked for: what changed and why, no content, nothing counted as saved.
  const auto listed = byName(call(f.session, "doc.saveFiles", {{"doc", f.frame}, {"known", known}, {"only", Json::array()}}));
  REQUIRE(listed.size() == 4);
  for (const auto& [name, file] : listed) {
    INFO(name);
    CHECK(file["skipped"] == true);
    CHECK_FALSE(file.contains("content"));
  }
  CHECK(listed.at("plate")["why"] == "content");
  CHECK(listed.at("bolt")["why"] == "content");
  CHECK(listed.at("corner")["why"] == "components");
  CHECK(listed.at("frame")["why"] == "components");
  CHECK(listed.at("plate")["saved"] == false);
  CHECK_FALSE(savedState(f.plate));
  CHECK_FALSE(savedState(f.bolt));

  // The plate alone: its file given and saved, the bolt still not.
  const auto plateOnly = byName(call(f.session, "doc.saveFiles", {{"doc", f.frame}, {"known", known}, {"only", Json::array({f.plate})}}));
  CHECK_FALSE(plateOnly.at("plate").contains("skipped"));
  CHECK(plateOnly.at("plate").contains("content"));
  CHECK_FALSE(plateOnly.at("bolt").contains("content"));
  CHECK_FALSE(plateOnly.at("frame").contains("content"));
  CHECK(savedState(f.plate));
  CHECK_FALSE(savedState(f.bolt));
  known[plateOnly.at("plate")["part"].get<std::string>()] = plateOnly.at("plate")["key"];

  // Asked again: the plate is as written, the bolt and the assemblies above it still differ from their files.
  std::map<std::string, std::string> flagged;
  for (const Json listed = call(f.session, "doc.saveFiles", {{"doc", f.frame}, {"known", known}, {"only", Json::array()}}); const Json& file : listed["files"]) {
    if (file["changed"] == true) {
      flagged[file["name"].get<std::string>()] = file["why"].get<std::string>();
    }
  }
  CHECK(flagged == std::map<std::string, std::string>{{"bolt", "content"}, {"corner", "components"}, {"frame", "components"}});
  CHECK(errorOf(call(f.session, "doc.saveFiles", {{"doc", f.frame}, {"only", Json::array({"plate"})}})).find("only must list documents") != std::string::npos);
}

TEST_CASE("An assembly given alone takes with it the files of its components never written, and opens again from them", "[files][assembly]") {
  Frame f;
  const auto first = byName(call(f.session, "doc.saveFiles", {{"doc", f.frame}}));
  Json known = Json::object();
  for (const auto& [name, file] : first) {
    known[file["part"].get<std::string>()] = file["key"];
  }
  const auto washer = blockPart(f.session, "washer", 12.0, 12.0, 2.0);
  addComponent(f.session, f.frame, washer, at(80.0, 40.0, 10.0));
  const std::uint64_t changes = f.session.changeCount();
  const auto listed = byName(call(f.session, "doc.saveFiles", {{"doc", f.frame}, {"known", known}, {"only", Json::array()}}));
  CHECK(f.session.changeCount() == changes);
  CHECK(listed.at("washer")["why"] == "new");
  CHECK_FALSE(listed.at("washer").contains("included"));

  const auto saved = byName(call(f.session, "doc.saveFiles", {{"doc", f.frame}, {"known", known}, {"only", Json::array({f.frame})}}));
  REQUIRE(saved.size() == 5);
  CHECK(saved.at("frame").contains("content"));
  CHECK(saved.at("washer")["included"] == true);
  CHECK(saved.at("washer")["file"] == "washer.mprt");
  CHECK(saved.at("washer").contains("content"));
  for (const char* name : {"plate", "bolt", "corner"}) {
    INFO(name);
    CHECK(saved.at(name)["skipped"] == true);
    CHECK(saved.at(name)["changed"] == false);
  }
  CHECK(call(f.session, "doc.state", {{"doc", washer}})["saved"] == true);
  const Json frameFile = Json::parse(saved.at("frame")["content"].get<std::string>());
  CHECK(frameFile["links"][identityOf(f.session, washer)]["file"] == "washer.mprt");

  // The washer keeps the file it was given: asked again, nothing differs.
  known[saved.at("frame")["part"].get<std::string>()] = saved.at("frame")["key"];
  known[saved.at("washer")["part"].get<std::string>()] = saved.at("washer")["key"];
  for (const Json again = call(f.session, "doc.saveFiles", {{"doc", f.frame}, {"known", known}, {"only", Json::array()}}); const Json& file : again["files"]) {
    INFO(file["name"]);
    CHECK(file["changed"] == false);
  }

  std::map<std::string, Json> files = first;
  files["washer"] = saved.at("washer");
  Session other("test");
  const Json opened = call(other, "doc.load", {{"content", saved.at("frame")["content"]}, {"path", "frame.mprt"}, {"file", true}});
  REQUIRE(errorOf(opened).empty());
  const Json resolved = call(other, "doc.resolve", {{"files", filesOf(files)}});
  INFO(resolved.dump(1));
  CHECK(resolved["resolved"].size() == 4);
  CHECK(resolved["unresolved"] == Json::array());
  CHECK(stateOf(other, opened["doc"].get<std::uint32_t>())["counts"]["occurrences"] == 9);
}

TEST_CASE("A part whose file moved is found by its identity and the assembly names its new place", "[files][assembly]") {
  Frame f;
  const auto files = byName(call(f.session, "doc.saveFiles", {{"doc", f.frame}}));
  const std::string plate = files.at("plate")["part"].get<std::string>();
  Json given = filesOf(files);
  given[plate]["path"] = "parts/plate.mprt";

  Session other("test");
  const Json opened = call(other, "doc.load", {{"content", files.at("frame")["content"]}, {"path", "frame.mprt"}, {"file", true}, {"files", given}});
  INFO(opened.dump(1));
  REQUIRE(errorOf(opened).empty());
  CHECK(opened["documents"].size() == 4);
  CHECK(opened["unresolved"] == Json::array());
  CHECK(opened["relinked"] == Json::array({Json{{"part", plate}, {"from", "plate.mprt"}, {"to", "parts/plate.mprt"}}}));
  const auto frame = opened["doc"].get<std::uint32_t>();
  // Its file names the old place: the frame is to be saved, the others are as their files have them.
  CHECK(call(other, "doc.state", {{"doc", frame}})["saved"] == false);
  CHECK(call(other, "doc.state", {{"doc", docOf(other, plate)}})["saved"] == true);
  Json known = Json::object();
  for (const auto& [name, file] : files) {
    known[file["part"].get<std::string>()] = file["key"];
  }
  const auto again = byName(call(other, "doc.saveFiles", {{"doc", frame}, {"known", known}}));
  CHECK(again.at("frame")["changed"] == true);
  CHECK(again.at("frame")["why"] == "components");
  CHECK(again.at("plate")["changed"] == false);
  CHECK(again.at("plate")["file"] == "parts/plate.mprt");
  CHECK(Json::parse(again.at("frame")["content"].get<std::string>())["links"][plate]["file"] == "parts/plate.mprt");

  // A file found at the place of another part is that part's no more: refused, the part still waits.
  Session third("test");
  call(third, "doc.load", {{"content", files.at("frame")["content"]}, {"path", "frame.mprt"}});
  const Json wrong = call(third, "doc.resolve", {{"files", {{plate, {{"content", files.at("bolt")["content"]}, {"path", "plate.mprt"}}}}}});
  REQUIRE(wrong["rejected"].size() == 1);
  CHECK(wrong["rejected"][0]["message"].get<std::string>().find("does not hold the part") != std::string::npos);
  CHECK(wrong["unresolved"].size() == 3);
  // A file of a part nothing waits for is refused, and opens nothing.
  const Json stray = call(third, "doc.resolve", {{"files", {{"0123456789abcdef0123456789abcdef", files.at("bolt")["content"]}}}});
  CHECK(stray["rejected"][0]["message"] == "no component of an open assembly shows this part");
  CHECK(stray["documents"] == Json::array());
}

TEST_CASE("An assembly saved under a new name keeps its components' files and their relative paths, and opens the same", "[files][assembly]") {
  Frame f;
  const std::string frameId = identityOf(f.session, f.frame);
  const std::string cornerId = identityOf(f.session, f.corner);
  const Json before = stateOf(f.session, f.frame);
  const Json first = call(f.session, "doc.saveFiles", {{"doc", f.frame}, {"paths", {{frameId, "proj/frame.mprt"}, {cornerId, "lib/corner.mprt"}}}});
  REQUIRE(errorOf(first).empty());
  Json known = Json::object();
  for (const Json& file : first["files"]) {
    known[file["part"].get<std::string>()] = file["key"];
  }
  // Save As: the document takes the new name and its file is named beside the old one.
  REQUIRE(errorOf(call(f.session, "doc.rename", {{"doc", f.frame}, {"name", "frame2"}})).empty());
  const auto second = byName(call(f.session, "doc.saveFiles", {{"doc", f.frame}, {"known", known}, {"paths", {{frameId, "proj/frame2.mprt"}, {cornerId, "lib/corner.mprt"}}}}));
  REQUIRE(second.contains("frame2"));
  CHECK(second.at("frame2")["file"] == "proj/frame2.mprt");
  CHECK(second.at("frame2")["changed"] == true);
  for (const char* kept : {"corner", "plate", "bolt"}) {
    INFO(kept);
    CHECK(second.at(kept)["changed"] == false);
  }
  const Json renamed = Json::parse(second.at("frame2")["content"].get<std::string>());
  CHECK(renamed["links"][cornerId]["file"] == "../lib/corner.mprt");
  CHECK(renamed["links"][identityOf(f.session, f.plate)]["file"] == "plate.mprt");

  // The new file opens with the same components, found by the paths it names, and places them as the first did.
  Json given = Json::object();
  for (const Json& file : first["files"]) {
    if (file["name"] != "frame") {
      given[file["part"].get<std::string>()] = {{"content", file["content"]}, {"path", file["file"]}};
    }
  }
  Session other("test");
  const Json opened = call(other, "doc.load", {{"content", second.at("frame2")["content"]}, {"path", "proj/frame2.mprt"}, {"file", true}, {"files", given}});
  REQUIRE(errorOf(opened).empty());
  CHECK(opened["unresolved"] == Json::array());
  CHECK(opened["relinked"] == Json::array());
  const Json after = stateOf(other, opened["doc"].get<std::uint32_t>());
  CHECK(after["counts"] == before["counts"]);
  CHECK(placements(after) == placements(before));
}

TEST_CASE("A part not found opens as a placeholder that keeps its place and constraints, and is resolved later", "[files][assembly]") {
  Frame f;
  const Json before = stateOf(f.session, f.frame);
  const auto files = byName(call(f.session, "doc.saveFiles", {{"doc", f.frame}}));
  const std::string plate = files.at("plate")["part"].get<std::string>();

  Session other("test");
  const Json opened = call(other, "doc.load", {{"content", files.at("frame")["content"]}, {"path", "work/frame.mprt"}, {"files", filesOf(files, {"plate"}, "work/")}});
  REQUIRE(errorOf(opened).empty());
  CHECK(opened["resolved"].size() == 2);
  REQUIRE(opened["unresolved"].size() == 1);
  const Json& waiting = opened["unresolved"][0];
  CHECK(waiting["part"] == plate);
  CHECK(waiting["name"] == "plate");
  CHECK(waiting["file"] == "work/plate.mprt");
  checkBox(waiting["box"], {0.0, 0.0, 0.0}, {100.0, 60.0, 10.0});
  CHECK(waiting["assemblies"] == Json::array({opened["doc"]}));
  CHECK(opened["relinked"] == Json::array());
  const auto frame = opened["doc"].get<std::uint32_t>();
  Json state = stateOf(other, frame);
  const Json placeholder = componentByPart(state, plate);
  CHECK(placeholder["loaded"] == false);
  CHECK(placeholder["partName"] == "plate");
  CHECK(placeholder["placeholder"]["file"] == "work/plate.mprt");
  checkBox(placeholder["placeholder"]["box"], {0.0, 0.0, 0.0}, {100.0, 60.0, 10.0});
  CHECK(placeholder["transform"] == componentByPart(before, plate)["transform"]);
  CHECK(state["counts"]["unloaded"] == 1);
  CHECK(state["counts"]["occurrences"] == 8);
  CHECK(state["constraints"][0]["status"] == "inactive");

  // Saved while it is missing, the frame still names it where it was, with its box.
  const auto missing = call(other, "doc.saveFiles", {{"doc", frame}});
  CHECK(missing["missing"] == Json::array({plate}));
  CHECK(missing["files"].size() == 3);
  const Json kept = Json::parse(missing["files"][0]["content"].get<std::string>())["links"][plate];
  CHECK(kept["file"] == "plate.mprt");
  CHECK(kept["name"] == "plate");
  checkBox(kept["box"], {0.0, 0.0, 0.0}, {100.0, 60.0, 10.0});

  const Json found = call(other, "doc.resolve", {{"files", {{plate, {{"content", files.at("plate")["content"]}, {"path", "work/plate.mprt"}}}}}});
  INFO(found.dump(1));
  CHECK(found["resolved"].size() == 1);
  CHECK(found["relinked"] == Json::array());
  CHECK(found["unresolved"] == Json::array());
  state = stateOf(other, frame);
  CHECK(componentByPart(state, plate)["loaded"] == true);
  CHECK_FALSE(componentByPart(state, plate).contains("placeholder"));
  CHECK(state["constraints"][0]["status"] == "solved");
  CHECK(placements(state) == placements(before));
  CHECK_THAT(volumeOf(other, docOf(other, plate)), WithinRel(plateVolume, 1e-9));
}

TEST_CASE("A single file exported opens as the same model, and single files of before still open", "[files][assembly]") {
  Frame f;
  const Json before = stateOf(f.session, f.frame);
  const auto files = byName(call(f.session, "doc.saveFiles", {{"doc", f.frame}}));
  Session split("test");
  const Json opened = call(split, "doc.load", {{"content", files.at("frame")["content"]}, {"path", "frame.mprt"}, {"files", filesOf(files)}});
  REQUIRE(opened["unresolved"] == Json::array());
  // Exported from the files opened: one file, every part in it.
  const Json exported = call(split, "doc.save", {{"doc", opened["doc"]}, {"file", true}});
  CHECK(exported["parts"] == 4);
  const Json packed = Json::parse(exported["content"].get<std::string>());
  CHECK(packed["format"] == "monge3d-assembly");
  CHECK(packed["version"] == 2);

  Session single("test");
  const Json reopened = call(single, "doc.load", {{"content", exported["content"]}});
  REQUIRE(errorOf(reopened).empty());
  CHECK(reopened["documents"].size() == 4);
  CHECK(reopened["unresolved"] == Json::array());
  const Json after = stateOf(single, reopened["doc"].get<std::uint32_t>());
  CHECK(after["counts"] == before["counts"]);
  CHECK(placements(after) == placements(before));
  CHECK_THAT(volumeOf(single, docOf(single, files.at("plate")["part"].get<std::string>())), WithinRel(plateVolume, 1e-9));
  // A single file split again: one file per part, under names of their parts.
  const auto resplit = byName(call(single, "doc.saveFiles", {{"doc", reopened["doc"]}}));
  CHECK(resplit.size() == 4);
  CHECK(resplit.at("bolt")["file"] == "bolt.mprt");

  // A part file of version 3 whose facets were made for its content under that version.
  Session old("test");
  Json part = Json::parse(files.at("plate")["content"].get<std::string>());
  const std::string text = part["contents"][part["facets"]["key"].get<std::string>()].get<std::string>();
  part.erase("contents");
  part["version"] = 3;
  part.erase("facets");
  const std::string modelThen = model::facets::modelKey(part);
  const std::optional<std::string> remade = model::facets::withModel(text, modelThen);
  REQUIRE(remade.has_value());
  const std::string textThen = remade.value_or("");
  const std::string keyThen = kernel::textKey(textThen);
  part["facets"] = {{"key", keyThen}, {"model", modelThen}};
  part["contents"] = {{keyThen, textThen}};
  const auto log = std::filesystem::temp_directory_path() / "monge3d-part-files-v3.log";
  std::filesystem::remove(log);
  timing::setTarget(log.string());
  const Json read = call(old, "doc.load", {{"content", part.dump()}});
  REQUIRE(errorOf(read).empty());
  CHECK_THAT(volumeOf(old, read["doc"].get<std::uint32_t>()), WithinRel(plateVolume, 1e-9));
  CHECK(read["unresolved"] == Json::array());
  const Json again = call(old, "doc.saveFiles", {{"doc", read["doc"]}});
  timing::setTarget("");
  REQUIRE(errorOf(again).empty());
  std::ostringstream stages;
  stages << std::ifstream(log).rdbuf();
  std::filesystem::remove(log);
  // The facets of the older file are the ones written again: nothing was meshed.
  CHECK(stages.str().find(" facets.make ") == std::string::npos);
  const Json rewritten = Json::parse(again["files"][0]["content"].get<std::string>());
  CHECK(rewritten["version"] == 4);
  CHECK(rewritten["facets"]["model"] == model::facets::modelKey(rewritten));
}

TEST_CASE("A part in inches is written as version 5 and its facets are reused when it is opened again", "[files]") {
  Session session("test");
  const Json created = call(session, "doc.create", {{"name", "inchplate"}, {"units", "in"}});
  REQUIRE(errorOf(created).empty());
  const auto part = created["doc"].get<std::uint32_t>();
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "block"}, {"params", {{"dx", "(2)[in]"}, {"dy", "(3)[in]"}, {"dz", "(1)[in]"}}}})).empty());
  const Json saved = call(session, "doc.saveFiles", {{"doc", part}});
  REQUIRE(errorOf(saved).empty());
  const Json content = Json::parse(saved["files"][0]["content"].get<std::string>());
  CHECK(content["version"] == 5);
  CHECK(content["units"] == "in");
  REQUIRE(content.contains("facets"));

  Session other("test");
  const auto log = std::filesystem::temp_directory_path() / "monge3d-part-files-inch.log";
  std::filesystem::remove(log);
  timing::setTarget(log.string());
  const Json read = call(other, "doc.load", {{"content", content.dump()}});
  REQUIRE(errorOf(read).empty());
  const Json again = call(other, "doc.saveFiles", {{"doc", read["doc"]}});
  timing::setTarget("");
  REQUIRE(errorOf(again).empty());
  std::ostringstream stages;
  stages << std::ifstream(log).rdbuf();
  std::filesystem::remove(log);
  CHECK(stages.str().find(" facets.make ") == std::string::npos);
  CHECK_THAT(volumeOf(other, read["doc"].get<std::uint32_t>()), WithinRel(6.0 * std::pow(25.4, 3), 1e-9));
  const Json rewritten = Json::parse(again["files"][0]["content"].get<std::string>());
  CHECK(rewritten["version"] == 5);
  CHECK(rewritten["facets"]["model"] == model::facets::modelKey(rewritten));

  // Inches claimed by a file of version 4, which an engine reading 4 would read in millimetres.
  Json claimed = content;
  claimed["version"] = 4;
  CHECK(errorOf(call(other, "doc.load", {{"content", claimed.dump()}})).find("this is not a part file this version can read") != std::string::npos);
}

TEST_CASE("Paths of a work folder are written from one folder to another, and those that name no file are refused", "[files]") {
  using protocol::paths::relative;
  using protocol::paths::valid;
  CHECK(relative("", "bolt.mprt") == "bolt.mprt");
  CHECK(relative("lib", "bolt.mprt") == "../bolt.mprt");
  CHECK(relative("", "lib/bolt.mprt") == "lib/bolt.mprt");
  CHECK(relative("a/b", "a/c/x.mprt") == "../c/x.mprt");
  CHECK(relative("a/b", "a/b/x.mprt") == "x.mprt");
  CHECK(relative("../shared", "../lib/x.mprt") == "../lib/x.mprt");
  CHECK(relative("../shared", "../shared/x.mprt") == "x.mprt");
  CHECK(relative("..", "../x.mprt") == "x.mprt");
  // From above the work folder, whose name is not known, the files inside it cannot be named.
  CHECK_FALSE(relative("../shared", "bolt.mprt").has_value());
  CHECK_FALSE(relative("..", "bolt.mprt").has_value());
  CHECK(protocol::paths::normal("sub\\a.mprt") == "sub/a.mprt");
  CHECK(valid("a.mprt"));
  CHECK(valid("../lib/a.mprt"));
  CHECK_FALSE(valid(""));
  CHECK_FALSE(valid("."));
  CHECK_FALSE(valid("x/.."));
  CHECK_FALSE(valid("../.."));
  CHECK_FALSE(valid("a/"));
  CHECK_FALSE(valid("/x/a.mprt"));
  CHECK_FALSE(valid("C:/a.mprt"));

  Session session("test");
  const auto bolt = cylinderPart(session, "bolt", 6.0, 20.0);
  const auto sub = newPart(session, "sub");
  addComponent(session, sub, bolt);
  const auto top = newPart(session, "top");
  addComponent(session, top, sub);
  const auto refused = [&](const Json& paths) { return errorOf(call(session, "doc.saveFiles", {{"doc", top}, {"paths", paths}})); };
  CHECK(refused({{identityOf(session, sub), "/x/sub.mprt"}}).starts_with("a path must be relative"));
  CHECK(refused({{identityOf(session, sub), "a/.."}}).starts_with("a path must be relative"));
  // The sub-assembly in a folder above the work folder cannot name the bolt beside the top file.
  CHECK(refused({{identityOf(session, top), "proj/top.mprt"}, {identityOf(session, sub), "../shared/sub.mprt"}}).starts_with("a file above the work folder cannot name"));
  // A part in a folder of its own is named from the top by a path that climbs, and names its bolt the same way.
  const Json climbed = call(session, "doc.saveFiles", {{"doc", top}, {"paths", {{identityOf(session, top), "proj/top.mprt"}, {identityOf(session, sub), "lib/sub.mprt"}}}});
  REQUIRE(errorOf(climbed).empty());
  const auto made = byName(climbed);
  CHECK(Json::parse(made.at("top")["content"].get<std::string>())["links"][identityOf(session, sub)]["file"] == "../lib/sub.mprt");
  CHECK(Json::parse(made.at("sub")["content"].get<std::string>())["links"][identityOf(session, bolt)]["file"] == "../proj/bolt.mprt");
}

TEST_CASE("A new part named like a part saved never takes its file, and a part that goes elsewhere is flagged", "[files][assembly]") {
  Session session("test");
  const auto oldWasher = blockPart(session, "washer", 10.0, 10.0, 1.0);
  const auto sub = newPart(session, "sub");
  addComponent(session, sub, oldWasher);
  const Json first = call(session, "doc.saveFiles", {{"doc", sub}});
  Json known = Json::object();
  for (const Json& file : first["files"]) {
    known[file["part"].get<std::string>()] = file["key"];
  }
  // The new washer comes first in the tree, the old one is reached below it.
  const auto newWasher = blockPart(session, "Washer", 20.0, 20.0, 2.0);
  const auto top = newPart(session, "top");
  addComponent(session, top, newWasher);
  addComponent(session, top, sub);
  const auto oldId = identityOf(session, oldWasher);
  const auto newId = identityOf(session, newWasher);
  const Json second = call(session, "doc.saveFiles", {{"doc", top}, {"known", known}});
  REQUIRE(errorOf(second).empty());
  std::map<std::string, Json> byId;
  for (const Json& file : second["files"]) {
    byId[file["part"].get<std::string>()] = file;
  }
  CHECK(byId.at(oldId)["file"] == "washer.mprt");
  CHECK(byId.at(oldId)["changed"] == false);
  CHECK(byId.at(newId)["file"] != "washer.mprt");
  CHECK(byId.at(newId)["changed"] == true);
  CHECK(byId.at(identityOf(session, sub))["file"] == "sub.mprt");

  // A part given another path is flagged though its content is the same, and says so.
  known = Json::object();
  for (const Json& file : second["files"]) {
    known[file["part"].get<std::string>()] = file["key"];
  }
  const Json moved = call(session, "doc.saveFiles", {{"doc", top}, {"known", known}, {"paths", {{oldId, "lib/washer.mprt"}}}});
  for (const Json& file : moved["files"]) {
    if (file["part"] == oldId) {
      CHECK(file["changed"] == true);
      CHECK(file["why"] == "path");
      CHECK(file["file"] == "lib/washer.mprt");
      CHECK(file.contains("content"));
    }
  }
  // A part not open and never saved has no file to name in the links, nor one reserved.
  Session other("test");
  const auto frame = call(other, "doc.load", {{"content", Json::parse(first["files"][0]["content"].get<std::string>()).dump()}});
  REQUIRE(errorOf(frame).empty());
  const Json unsaved = call(other, "doc.saveFiles", {{"doc", frame["doc"]}});
  REQUIRE(errorOf(unsaved).empty());
  CHECK(unsaved["missing"].size() == 1);
  CHECK(unsaved["files"].size() == 1);
  const Json links = Json::parse(unsaved["files"][0]["content"].get<std::string>())["links"];
  CHECK(links[oldId]["file"] == "washer.mprt");
  Session bare("test");
  Json lone = Json::parse(first["files"][0]["content"].get<std::string>());
  lone.erase("links");
  const Json loaded = call(bare, "doc.load", {{"content", lone.dump()}});
  REQUIRE(errorOf(loaded).empty());
  const Json none = call(bare, "doc.saveFiles", {{"doc", loaded["doc"]}});
  REQUIRE(errorOf(none).empty());
  CHECK(Json::parse(none["files"][0]["content"].get<std::string>())["links"][oldId]["file"].is_null());
  CHECK(loaded["unresolved"][0]["file"].is_null());
}

TEST_CASE("A file of a namesake is refused for a part, and a part already open is not loaded again", "[files][assembly]") {
  Frame f;
  const auto files = byName(call(f.session, "doc.saveFiles", {{"doc", f.frame}}));
  const std::string plate = files.at("plate")["part"].get<std::string>();
  Session other("test");
  REQUIRE(errorOf(call(other, "doc.load", {{"content", files.at("frame")["content"]}, {"path", "frame.mprt"}})).empty());
  // Another plate, made apart, that only shares the name.
  Session apart("test");
  const auto twin = blockPart(apart, "plate", 5.0, 5.0, 5.0);
  const auto twinFile = byName(call(apart, "doc.saveFiles", {{"doc", twin}}));
  const Json namesake = call(other, "doc.resolve", {{"files", {{plate, {{"content", twinFile.at("plate")["content"]}, {"path", "plate.mprt"}}}}}});
  REQUIRE(namesake["rejected"].size() == 1);
  CHECK(namesake["rejected"][0]["message"].get<std::string>().find("only share the name") != std::string::npos);
  CHECK(namesake["unresolved"].size() == 3);
  // Resolved once, a second file for it is refused.
  REQUIRE(call(other, "doc.resolve", {{"files", filesOf(files)}})["unresolved"] == Json::array());
  const Json twice = call(other, "doc.resolve", {{"files", {{plate, files.at("plate")["content"]}}}});
  REQUIRE(twice["rejected"].size() == 1);
  CHECK(twice["rejected"][0]["message"] == "this part is already open");
  // A malformed `files` refuses the load before anything is opened.
  Session fresh("test");
  const Json bad = call(fresh, "doc.load", {{"content", files.at("frame")["content"]}, {"files", {{plate, 3}}}});
  CHECK_FALSE(errorOf(bad).empty());
  CHECK(call(fresh, "session.save")["documents"].empty());
}

TEST_CASE("Two parts named alike get files of their own, and paths given are kept or refused when they clash", "[files][assembly]") {
  Session session("test");
  const auto a = blockPart(session, "bolt", 1.0, 1.0, 1.0);
  const auto b = blockPart(session, "bolt", 2.0, 2.0, 2.0);
  const auto top = newPart(session, "top");
  addComponent(session, top, a);
  addComponent(session, top, b);
  const auto made = byName(call(session, "doc.saveFiles", {{"doc", top}, {"paths", {{identityOf(session, top), "asm/top.mprt"}}}}));
  REQUIRE(made.size() == 2);
  std::set<std::string> paths;
  const Json answered = call(session, "doc.saveFiles", {{"doc", top}});
  for (const Json& file : answered["files"]) {
    paths.insert(file["file"].get<std::string>());
  }
  CHECK(paths == std::set<std::string>{"asm/top.mprt", "asm/bolt.mprt", "asm/bolt-2.mprt"});
  const Json links = Json::parse(made.at("top")["content"].get<std::string>())["links"];
  CHECK(links[identityOf(session, a)]["file"] == "bolt.mprt");
  CHECK(links[identityOf(session, b)]["file"] == "bolt-2.mprt");
  // A part moved to a folder of its own is named from the assembly by a path that climbs.
  const Json moved = call(session, "doc.saveFiles", {{"doc", top}, {"paths", {{identityOf(session, a), "lib/bolt.mprt"}}}});
  CHECK(Json::parse(moved["files"][0]["content"].get<std::string>())["links"][identityOf(session, a)]["file"] == "../lib/bolt.mprt");
  const Json clash = call(session, "doc.saveFiles", {{"doc", top}, {"paths", {{identityOf(session, a), "x.mprt"}, {identityOf(session, b), "X.mprt"}}}});
  CHECK(errorOf(clash).starts_with("two parts would be written to one file: "));
}

namespace {

// The reports of the progress frames, in order.
struct Heard {
  std::vector<Json> reports;
  std::vector<std::string> stages() const {
    std::vector<std::string> runs;
    for (const Json& report : reports) {
      if (runs.empty() || runs.back() != report["stage"].get<std::string>()) {
        runs.push_back(report["stage"].get<std::string>());
      }
    }
    return runs;
  }
  std::vector<std::size_t> doneOf(const std::string& stage, std::size_t total) const {
    std::vector<std::size_t> done;
    for (const Json& report : reports) {
      if (report["stage"] == stage && report["total"].get<std::size_t>() == total) {
        done.push_back(report["done"].get<std::size_t>());
      }
    }
    return done;
  }
};

void listenTo(Session& session, Heard& heard) {
  session.onProgress(
      [&heard](const std::vector<std::byte>& frame) {
        protocol::Reader in(frame);
        in.u32();
        CHECK(in.u16() == static_cast<std::uint16_t>(protocol::Status::Progress));
        in.u16();
        heard.reports.push_back(Json::parse(in.string()));
      },
      std::chrono::milliseconds(0));
}

}  // namespace

TEST_CASE("Opening an assembly with the files of its parts runs one bar over the files", "[files][assembly][progress]") {
  Frame f;
  const auto files = byName(call(f.session, "doc.saveFiles", {{"doc", f.frame}}));
  const Json given = filesOf(files);
  REQUIRE(given.size() == 3);

  Session other("test");
  Heard heard;
  listenTo(other, heard);
  const Json opened = call(other, "doc.load", {{"content", files.at("frame")["content"]}, {"path", "frame.mprt"}, {"file", true}, {"files", given}});
  REQUIRE(errorOf(opened).empty());
  CHECK(opened["documents"].size() == 4);
  // The file itself, then the files of the parts as one run of three, each opening silent, then the measures.
  CHECK(heard.stages() == std::vector<std::string>{"building", "assembling", "building", "assembling", "measuring"});
  CHECK(heard.doneOf("building", 1) == std::vector<std::size_t>{0});
  CHECK(heard.doneOf("building", 3) == std::vector<std::size_t>{0, 1, 2});
  CHECK(std::count_if(heard.reports.begin(), heard.reports.end(), [](const Json& r) { return r["stage"] == "assembling"; }) == 2);
}

TEST_CASE("Restoring a session reports each document built, then the assembling", "[files][assembly][progress]") {
  Frame f;
  const Json saved = call(f.session, "session.save");
  const std::size_t count = saved["documents"].size();
  REQUIRE(count == 4);

  Session other("test");
  Heard heard;
  listenTo(other, heard);
  REQUIRE(errorOf(call(other, "session.restore", saved)).empty());
  CHECK(heard.stages() == std::vector<std::string>{"building", "assembling"});
  CHECK(heard.doneOf("building", count) == std::vector<std::size_t>{0, 1, 2, 3});
}

TEST_CASE("Saving reports each part written, in order, with its name", "[files][assembly][progress]") {
  Frame f;
  Heard heard;
  listenTo(f.session, heard);
  REQUIRE(errorOf(call(f.session, "doc.saveFiles", {{"doc", f.frame}})).empty());
  std::vector<std::size_t> done;
  std::vector<std::string> names;
  for (const Json& report : heard.reports) {
    if (report["stage"] == "saving") {
      CHECK(report["total"] == 4);
      done.push_back(report["done"].get<std::size_t>());
      names.push_back(report["part"].get<std::string>());
    }
  }
  CHECK(done == std::vector<std::size_t>{0, 1, 2, 3});
  CHECK(names.front() == "frame");
  CHECK(std::set<std::string>(names.begin(), names.end()) == std::set<std::string>{"frame", "plate", "corner", "bolt"});
  CHECK(heard.stages().front() == "facets");

  heard.reports.clear();
  REQUIRE(errorOf(call(f.session, "doc.save", {{"doc", f.frame}, {"file", true}})).empty());
  CHECK(heard.doneOf("saving", 4) == std::vector<std::size_t>{0, 1, 2, 3});

  heard.reports.clear();
  REQUIRE(errorOf(call(f.session, "doc.save", {{"doc", f.plate}, {"file", true}})).empty());
  CHECK(heard.doneOf("saving", 1) == std::vector<std::size_t>{0});

  heard.reports.clear();
  REQUIRE(errorOf(call(f.session, "doc.save", {{"doc", f.frame}, {"pooled", true}})).empty());
  CHECK(heard.reports.empty());
}

TEST_CASE("A file carrying a thumbnail at its head opens as one without, and is saved without it", "[files][thumbnail]") {
  Session session("test");
  const std::uint32_t plate = blockPart(session, "plate", 100.0, 60.0, 10.0);
  const std::string plain = call(session, "doc.save", {{"doc", plate}, {"file", true}})["content"].get<std::string>();
  REQUIRE(plain.starts_with("{\n"));
  const std::string with = "{\n \"thumbnail\": \"iVBORw0KGgo=\"," + plain.substr(1);

  Session other("test");
  const Json opened = call(other, "doc.load", {{"content", with}, {"file", true}});
  REQUIRE(errorOf(opened).empty());
  const auto doc = opened["doc"].get<std::uint32_t>();
  CHECK(call(other, "doc.save", {{"doc", doc}, {"file", true}})["content"].get<std::string>().find("thumbnail") == std::string::npos);
  CHECK_THAT(volumeOf(other, doc), WithinRel(plateVolume, 1e-9));
}
