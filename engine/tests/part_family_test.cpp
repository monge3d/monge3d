// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <map>
#include <numbers>
#include <set>
#include <string>

#include <catch2/matchers/catch_matchers_string.hpp>

#include "assembly_support.hpp"

using namespace assembled;

namespace {

// A len x 10 x h block, 10 x 10 x 5 as made: 500 mm3.
std::uint32_t blockTemplate(Session& session) {
  const auto doc = newPart(session, "Block");
  REQUIRE(errorOf(call(session, "expression.add", {{"doc", doc}, {"name", "len"}, {"formula", "10"}, {"unit", "length"}})).empty());
  REQUIRE(errorOf(call(session, "expression.add", {{"doc", doc}, {"name", "h"}, {"formula", "5"}, {"unit", "length"}})).empty());
  REQUIRE(errorOf(call(session, "expression.add", {{"doc", doc}, {"name", "twice"}, {"formula", "len*2"}, {"unit", "length"}})).empty());
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", "len"}, {"dy", 10.0}, {"dz", "h"}}}}).contains("id"));
  return doc;
}

Json table(Json rows) { return {{"columns", Json::array({"len"})}, {"rows", std::move(rows)}}; }

Json row(const std::string& name, const std::string& len) { return {{"name", name}, {"description", "Block " + len}, {"values", Json::array({len})}}; }

double volumeOf(Session& session, std::uint32_t doc) { return call(session, "doc.state", {{"doc", doc}})["stats"]["volume"].get<double>(); }

// A member is one valid block of that volume.
void checkBlock(Session& session, std::uint32_t doc, double volume) {
  const Json stats = call(session, "doc.state", {{"doc", doc}})["stats"];
  INFO(stats.dump());
  CHECK_THAT(stats["volume"].get<double>(), WithinAbs(volume, 1e-6));
  CHECK(stats["faces"] == 6);
  CHECK(stats["edges"] == 12);
  CHECK(stats["valid"] == true);
}

Json stateOfDoc(Session& session, std::uint32_t doc) { return call(session, "doc.state", {{"doc", doc}}); }

std::map<std::string, Json> byName(const Json& list) {
  std::map<std::string, Json> named;
  for (const Json& entry : list) {
    named[entry["name"].get<std::string>()] = entry;
  }
  return named;
}

}  // namespace

TEST_CASE("a family table offers only the constant expressions and is kept with the template") {
  Session session("test");
  const auto block = blockTemplate(session);
  const Json columns = call(session, "family.columns", {{"doc", block}});
  REQUIRE(errorOf(columns).empty());
  std::set<std::string> offered;
  for (const Json& column : columns["columns"]) {
    offered.insert(column["name"].get<std::string>());
  }
  CHECK(offered.contains("len"));
  CHECK(offered.contains("h"));
  CHECK_FALSE(offered.contains("twice"));

  CHECK_THAT(errorOf(call(session, "family.set", {{"doc", block}, {"family", {{"columns", {"twice"}}, {"rows", Json::array()}}}})), Catch::Matchers::ContainsSubstring("constant expression"));
  CHECK_THAT(errorOf(call(session, "family.set", {{"doc", block}, {"family", table({row("B", "10"), row("b", "20")})}})), Catch::Matchers::ContainsSubstring("two rows"));
  CHECK_THAT(errorOf(call(session, "family.set", {{"doc", block}, {"family", table({row("B/1", "10")})}})), Catch::Matchers::ContainsSubstring("cannot hold"));
  CHECK_THAT(errorOf(call(session, "family.set", {{"doc", block}, {"family", table({row("B1", "ten")})}})), Catch::Matchers::ContainsSubstring("not a number"));

  const Json family = table({row("B10", "10"), row("B20", "20"), {{"name", ""}, {"values", {"40"}}}});
  REQUIRE(errorOf(call(session, "family.set", {{"doc", block}, {"family", family}})).empty());
  const std::string saved = call(session, "doc.save", {{"doc", block}})["content"].get<std::string>();
  Session other("test");
  const auto reopened = call(other, "doc.load", {{"content", saved}})["doc"].get<std::uint32_t>();
  const Json kept = call(other, "doc.state", {{"doc", reopened}})["family"];
  CHECK(kept["columns"] == Json::array({"len"}));
  REQUIRE(kept["rows"].size() == 3);
  CHECK(kept["rows"][1]["name"] == "B20");
  CHECK(kept["rows"][1]["values"] == Json::array({"20"}));
  // A row without a name is no member.
  CHECK(call(other, "family.members", {{"doc", reopened}})["rows"].size() == 2);
}

TEST_CASE("Verify reports the row that cannot be built and leaves the template as it was") {
  Session session("test");
  const auto block = blockTemplate(session);
  REQUIRE(errorOf(call(session, "family.set", {{"doc", block}, {"family", table({row("B10", "10"), row("Bad", "-5")})}})).empty());
  const Json verified = call(session, "family.verify", {{"doc", block}});
  REQUIRE(errorOf(verified).empty());
  const auto rows = byName(verified["rows"]);
  CHECK(rows.at("B10")["valid"] == true);
  CHECK(rows.at("Bad")["valid"] == false);
  CHECK_FALSE(rows.at("Bad")["message"].get<std::string>().empty());
  CHECK(rows.at("Bad")["feature"].is_number());
  CHECK_THAT(volumeOf(session, block), WithinAbs(500.0, 1e-6));
  const Json state = call(session, "doc.state", {{"doc", block}});
  for (const Json& expression : state["expressions"]) {
    if (expression["name"] == "len") {
      CHECK(expression["formula"] == "10");
    }
  }
  // Create Parts makes the good row and says why the other fails.
  const Json created = call(session, "family.create", {{"doc", block}});
  CHECK(byName(created["members"]).at("Bad")["valid"] == false);
  CHECK(created["files"].size() == 1);
}

TEST_CASE("Create Parts writes read-only members, Update makes them again, a missing one is regenerated as an assembly opens") {
  Session session("test");
  const auto block = blockTemplate(session);
  REQUIRE(errorOf(call(session, "family.set", {{"doc", block}, {"family", table({row("B10", "10"), row("B20", "20"), row("B30", "30")})}})).empty());
  const Json templateSaved = call(session, "doc.saveFiles", {{"doc", block}});
  REQUIRE(errorOf(templateSaved).empty());
  CHECK(templateSaved["files"][0]["file"] == "Block.mprt");

  const Json created = call(session, "family.create", {{"doc", block}});
  REQUIRE(errorOf(created).empty());
  REQUIRE(created["files"].size() == 3);
  const auto files = byName(created["files"]);
  const auto members = byName(created["members"]);
  const std::map<std::string, double> volumes = {{"B10", 500.0}, {"B20", 1000.0}, {"B30", 1500.0}};
  for (const auto& [name, volume] : volumes) {
    CHECK(files.at(name)["file"] == name + ".mprt");
    const auto doc = members.at(name)["doc"].get<std::uint32_t>();
    checkBlock(session, doc, volume);
    const Json file = Json::parse(files.at(name)["content"].get<std::string>());
    CHECK(file["name"] == name);
    CHECK(file["member"]["row"] == name);
    CHECK(file["member"]["template"] == call(session, "doc.state", {{"doc", block}})["part"]["id"]);
    CHECK(file["member"]["templateFile"] == "Block.mprt");
    CHECK_FALSE(file.contains("family"));
  }
  CHECK_THAT(volumeOf(session, block), WithinAbs(500.0, 1e-6));

  // Edited in the session, in this one and once its file is opened again, and given back as it was by Discard.
  const auto b20 = members.at("B20")["doc"].get<std::uint32_t>();
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", b20}, {"name", "len"}, {"formula", "25"}})).empty());
  checkBlock(session, b20, 1250.0);
  CHECK(stateOfDoc(session, b20)["memberEdited"] == true);
  REQUIRE(errorOf(call(session, "family.discard", {{"doc", b20}})).empty());
  checkBlock(session, b20, 1000.0);
  CHECK_FALSE(stateOfDoc(session, b20).contains("memberEdited"));
  CHECK_THAT(errorOf(call(session, "family.discard", {{"doc", b20}})), Catch::Matchers::ContainsSubstring("not a member of a family with changes"));
  {
    Session reader("test");
    const Json opened = call(reader, "doc.load", {{"content", files.at("B20")["content"]}, {"path", "B20.mprt"}, {"file", true}});
    const auto doc = opened["doc"].get<std::uint32_t>();
    const Json state = call(reader, "doc.state", {{"doc", doc}});
    CHECK(state["member"]["row"] == "B20");
    CHECK(state["member"]["templateName"] == "Block");
    checkBlock(reader, doc, 1000.0);
    REQUIRE(errorOf(call(reader, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 1.0}, {"dy", 1.0}, {"dz", 1.0}}}})).empty());
    CHECK(call(reader, "doc.state", {{"doc", doc}})["memberEdited"] == true);
    CHECK_THAT(errorOf(call(reader, "doc.save", {{"doc", doc}, {"file", true}})), Catch::Matchers::ContainsSubstring("save it under another name"));
  }

  // An assembly of two members, the parts list naming them by their member names.
  const auto rig = newPart(session, "Rig");
  const auto b10 = members.at("B10")["doc"].get<std::uint32_t>();
  const auto first = addComponent(session, rig, b10);
  const auto second = addComponent(session, rig, b20, at(0.0, 40.0, 0.0));
  CHECK(componentOf(stateOf(session, rig), first)["doc"] == b10);
  CHECK(componentOf(stateOf(session, rig), second)["doc"] == b20);
  CHECK(call(session, "doc.state", {{"doc", b20}})["part"]["name"] == "B20");
  const Json rigSaved = call(session, "doc.saveFiles", {{"doc", rig}});
  REQUIRE(errorOf(rigSaved).empty());
  const auto rigFiles = byName(rigSaved["files"]);
  const Json rigFile = Json::parse(rigFiles.at("Rig")["content"].get<std::string>());
  const std::string b20Part = members.at("B20")["part"].get<std::string>();
  CHECK(rigFile["links"][b20Part]["member"]["row"] == "B20");

  // The template changes: Update makes every member again, with the new height.
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", block}, {"name", "h"}, {"formula", "6"}})).empty());
  const Json listed = call(session, "family.members", {{"doc", block}});
  CHECK(listed["rows"][0]["current"] == false);
  const Json updated = call(session, "family.update", {{"doc", block}});
  REQUIRE(errorOf(updated) == "");
  CHECK(updated["members"].size() == 3);
  CHECK(updated["files"].size() == 3);
  checkBlock(session, b20, 1200.0);
  CHECK(call(session, "family.update", {{"doc", block}})["current"].size() == 3);

  // B20's file is gone: opening the rig with the template found makes it again, where it was.
  const std::string b10Part = members.at("B10")["part"].get<std::string>();
  const std::string blockPart = call(session, "doc.state", {{"doc", block}})["part"]["id"].get<std::string>();
  const Json blockFile = call(session, "doc.saveFiles", {{"doc", block}})["files"][0];
  Session other("test");
  const Json opened = call(other, "doc.load", {{"content", rigFiles.at("Rig")["content"]}, {"path", "Rig.mprt"}, {"file", true}});
  REQUIRE(errorOf(opened).empty());
  CHECK(opened["unresolved"].size() == 2);
  CHECK_FALSE(opened.contains("regenerated"));
  REQUIRE(opened["templates"].size() == 1);
  CHECK(opened["templates"][0]["part"] == blockPart);
  CHECK(opened["templates"][0]["file"] == "Block.mprt");
  const Json resolved = call(other, "doc.resolve", {{"files", {{b10Part, {{"content", rigFiles.at("B10")["content"]}, {"path", "B10.mprt"}}},
                                                               {blockPart, {{"content", blockFile["content"]}, {"path", "Block.mprt"}}}}},
                                                    {"regenerate", Json::array({b20Part})}});
  INFO(resolved.dump(1));
  REQUIRE(errorOf(resolved).empty());
  CHECK(resolved["rejected"] == Json::array());
  CHECK(resolved["unresolved"] == Json::array());
  REQUIRE(resolved["regenerated"].size() == 1);
  CHECK(resolved["regenerated"][0]["part"] == b20Part);
  const auto made = resolved["regenerated"][0]["doc"].get<std::uint32_t>();
  checkBlock(other, made, 1200.0);
  const auto again = opened["doc"].get<std::uint32_t>();
  const Json resaved = call(other, "doc.saveFiles", {{"doc", again}});
  const auto written = byName(resaved["files"]);
  CHECK(written.at("B20")["file"] == "B20.mprt");
  CHECK(written.at("B20")["changed"] == true);
}

namespace {

// The template saved as Block.mprt with rows B10 and B20 made, and Rig showing both, saved.
struct Saved {
  Session session{"test"};
  std::uint32_t block = 0;
  std::uint32_t rig = 0;
  std::uint32_t b10 = 0;
  std::uint32_t b20 = 0;
  std::string blockPart, b10Part, b20Part;
  std::map<std::string, Json> files;

  Saved() {
    block = blockTemplate(session);
    REQUIRE(errorOf(call(session, "family.set", {{"doc", block}, {"family", table({row("B10", "10"), row("B20", "20")})}})).empty());
    REQUIRE(errorOf(call(session, "doc.saveFiles", {{"doc", block}})).empty());
    const auto members = byName(call(session, "family.create", {{"doc", block}})["members"]);
    b10 = members.at("B10")["doc"].get<std::uint32_t>();
    b20 = members.at("B20")["doc"].get<std::uint32_t>();
    b10Part = members.at("B10")["part"].get<std::string>();
    b20Part = members.at("B20")["part"].get<std::string>();
    blockPart = stateOfDoc(session, block)["part"]["id"].get<std::string>();
    rig = newPart(session, "Rig");
    addComponent(session, rig, b10);
    addComponent(session, rig, b20, at(0.0, 40.0, 0.0));
    const Json saved = call(session, "doc.saveFiles", {{"doc", rig}});
    for (const Json& file : saved["files"]) {
      files[file["name"].get<std::string>()] = file;
    }
    files["Block"] = call(session, "doc.saveFiles", {{"doc", block}})["files"][0];
  }

  Json fileOf(const std::string& name) const { return {{"content", files.at(name)["content"]}, {"path", name + ".mprt"}}; }
};

bool lists(const Json& list, const std::string& part) { return std::find(list.begin(), list.end(), Json(part)) != list.end(); }

}  // namespace

TEST_CASE("an assembly opened with the template open finds its members' files before any is made again") {
  Saved saved;
  Session other("test");
  REQUIRE(errorOf(call(other, "doc.load", {{"content", saved.files.at("Block")["content"]}, {"path", "Block.mprt"}, {"file", true}})).empty());
  const Json opened = call(other, "doc.load", {{"content", saved.files.at("Rig")["content"]}, {"path", "Rig.mprt"}, {"file", true}});
  REQUIRE(errorOf(opened).empty());
  CHECK(opened["unresolved"].size() == 2);
  CHECK_FALSE(opened.contains("regenerated"));
  // The file found is taken, not refused as already open; the member not found is made again.
  const Json resolved = call(other, "doc.resolve", {{"files", {{saved.b10Part, saved.fileOf("B10")}}}, {"regenerate", Json::array({saved.b20Part})}});
  INFO(resolved.dump(1));
  CHECK(resolved["rejected"] == Json::array());
  REQUIRE(resolved["resolved"].size() == 1);
  REQUIRE(resolved["regenerated"].size() == 1);
  CHECK(resolved["regenerated"][0]["part"] == saved.b20Part);
  CHECK(resolved["unresolved"] == Json::array());
  const auto b10 = resolved["resolved"][0]["doc"].get<std::uint32_t>();
  CHECK(stateOfDoc(other, b10)["saved"] == true);
  checkBlock(other, b10, 500.0);
}

TEST_CASE("a member closed on purpose is not made again, and a link keeps what makes it once its part was open") {
  Saved saved;
  REQUIRE(errorOf(call(saved.session, "doc.close", {{"doc", saved.b20}})).empty());
  const Json resolved = call(saved.session, "doc.resolve", {{"regenerate", Json::array({saved.b20Part})}});
  REQUIRE(errorOf(resolved).empty());
  CHECK(resolved["regenerated"] == Json::array());
  CHECK(resolved["unresolved"].size() == 1);

  // Read from its file before the rig, then closed: the rig's link to it still says whose member it is.
  Session other("test");
  const Json member = call(other, "doc.load", {{"content", saved.files.at("B20")["content"]}, {"path", "B20.mprt"}, {"file", true}});
  REQUIRE(errorOf(member).empty());
  const Json rig = call(other, "doc.load", {{"content", saved.files.at("Rig")["content"]}, {"path", "Rig.mprt"}, {"file", true}});
  REQUIRE(errorOf(rig).empty());
  REQUIRE(errorOf(call(other, "doc.close", {{"doc", member["doc"]}})).empty());
  const Json awaited = call(other, "doc.resolve", Json::object());
  REQUIRE(awaited["templates"].size() == 1);
  CHECK(lists(awaited["templates"][0]["members"], saved.b20Part));
  // A save of the rig while the member is not open keeps the link to its template.
  const Json resaved = call(other, "doc.saveFiles", {{"doc", rig["doc"]}});
  REQUIRE(errorOf(resaved).empty());
  const Json rigFile = Json::parse(byName(resaved["files"]).at("Rig")["content"].get<std::string>());
  CHECK(rigFile["links"][saved.b20Part]["member"]["row"] == "B20");
}

TEST_CASE("a member takes edits through every path, and Save never writes it") {
  Saved saved;
  Session& session = saved.session;
  CHECK(errorOf(call(session, "doc.rename", {{"doc", saved.b20}, {"name", "B20"}})).empty());
  CHECK_FALSE(stateOfDoc(session, saved.b20).contains("memberEdited"));
  // Made the work part of the rig, the member takes what the work part takes.
  const Json components = stateOf(session, saved.rig)["components"];
  REQUIRE(errorOf(call(session, "assembly.setWorkPart", {{"doc", saved.rig}, {"occurrence", ids({components[0]["id"].get<std::uint32_t>()})}})).empty());
  REQUIRE(errorOf(call(session, "component.add", {{"doc", saved.rig}, {"part", saved.block}})).empty());
  CHECK(stateOfDoc(session, saved.b10)["memberEdited"] == true);
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", saved.b20}, {"name", "len"}, {"formula", "30"}})).empty());
  checkBlock(session, saved.b20, 1500.0);
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", saved.b20}})).empty());
  checkBlock(session, saved.b20, 1000.0);
  CHECK(stateOfDoc(session, saved.b20)["memberEdited"] == true);
  REQUIRE(errorOf(call(session, "doc.redo", {{"doc", saved.b20}})).empty());

  // Save of the rig leaves both members out, even when they are asked for.
  const Json written = call(session, "doc.saveFiles", {{"doc", saved.rig}, {"only", ids({saved.rig, saved.b10, saved.b20})}});
  REQUIRE(errorOf(written).empty());
  const auto files = byName(written["files"]);
  for (const char* name : {"B10", "B20"}) {
    INFO(name);
    CHECK(files.at(name)["skipped"] == true);
    CHECK(files.at(name)["memberEdited"] == true);
    CHECK_FALSE(files.at(name).contains("content"));
  }
  CHECK(stateOfDoc(session, saved.b20)["saved"] == false);
  CHECK_THAT(errorOf(call(session, "doc.save", {{"doc", saved.rig}, {"file", true}})), Catch::Matchers::ContainsSubstring("is a member of a family with changes"));
  CHECK_THAT(errorOf(call(session, "doc.save", {{"doc", saved.b20}, {"file", true}})), Catch::Matchers::ContainsSubstring("save it under another name"));

  // Closed without saving, the member drops its changes and is made again from its row when the rig asks for it.
  REQUIRE(errorOf(call(session, "doc.close", {{"doc", saved.b20}})).empty());
  Session other("test");
  REQUIRE(errorOf(call(other, "doc.load", {{"content", saved.files.at("Block")["content"]}, {"path", "Block.mprt"}, {"file", true}})).empty());
  REQUIRE(errorOf(call(other, "doc.load", {{"content", saved.files.at("Rig")["content"]}, {"path", "Rig.mprt"}, {"file", true}})).empty());
  const Json resolved = call(other, "doc.resolve", {{"regenerate", Json::array({saved.b10Part, saved.b20Part})}});
  REQUIRE(errorOf(resolved).empty());
  REQUIRE(resolved["regenerated"].size() == 2);
  for (const Json& made : resolved["regenerated"]) {
    checkBlock(other, made["doc"].get<std::uint32_t>(), made["name"] == "B10" ? 500.0 : 1000.0);
  }
}

TEST_CASE("an edited member saved under another name: an ordinary part, the component repointed, the member file untouched") {
  Saved saved;
  Session& session = saved.session;
  std::uint32_t shown = 0;
  const Json before = stateOf(session, saved.rig);
  for (const Json& component : before["components"]) {
    shown = component["part"] == saved.b20Part ? component["id"].get<std::uint32_t>() : shown;
  }
  REQUIRE(shown != 0);
  REQUIRE(errorOf(call(session, "component.update", {{"doc", saved.rig}, {"component", shown}, {"criteria", {{"len", "20"}}}})).empty());
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", saved.b20}, {"name", "len"}, {"formula", "30"}})).empty());
  const Json unique = call(session, "component.makeUnique", {{"doc", saved.rig}, {"components", ids({shown})}, {"name", "B20 long"}});
  REQUIRE(errorOf(unique).empty());
  const auto copy = unique["doc"].get<std::uint32_t>();
  REQUIRE(errorOf(call(session, "family.discard", {{"doc", saved.b20}})).empty());

  const Json copyState = stateOfDoc(session, copy);
  CHECK_FALSE(copyState.contains("member"));
  CHECK(copyState["part"]["name"] == "B20 long");
  checkBlock(session, copy, 1500.0);
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", copy}, {"name", "len"}, {"formula", "35"}})).empty());
  checkBlock(session, copy, 1750.0);
  CHECK_FALSE(stateOfDoc(session, copy).contains("memberEdited"));
  checkBlock(session, saved.b20, 1000.0);
  CHECK(stateOfDoc(session, saved.b20)["saved"] == true);
  const Json after = stateOf(session, saved.rig);
  for (const Json& component : after["components"]) {
    if (component["id"] == shown) {
      CHECK(component["part"] == unique["part"]);
      CHECK_FALSE(component.contains("criteria"));
    }
  }

  // The rig and the new part are written; the member's file is as it was.
  const Json written = call(session, "doc.saveFiles", {{"doc", saved.rig}});
  REQUIRE(errorOf(written).empty());
  const auto files = byName(written["files"]);
  CHECK(files.at("B20 long")["changed"] == true);
  CHECK_FALSE(files.at("B20 long").contains("template"));
  CHECK_FALSE(files.at("B20 long").contains("skipped"));
  CHECK_FALSE(files.contains("B20"));
  const Json member = call(session, "doc.saveFiles", {{"doc", saved.b20}, {"only", Json::array()}});
  REQUIRE(errorOf(member).empty());
  CHECK(member["files"][0]["key"] == saved.files.at("B20")["key"]);
  CHECK(files.at("Rig")["content"].get<std::string>().find(unique["part"].get<std::string>()) != std::string::npos);
}

TEST_CASE("Make Unique of a member gives an ordinary part that takes edits and is saved") {
  Saved saved;
  Session& session = saved.session;
  const auto first = stateOf(session, saved.rig)["components"][0]["id"].get<std::uint32_t>();
  const Json unique = call(session, "component.makeUnique", {{"doc", saved.rig}, {"components", ids({first})}, {"name", "Own block"}});
  REQUIRE(errorOf(unique).empty());
  const auto copy = unique["doc"].get<std::uint32_t>();
  CHECK_FALSE(stateOfDoc(session, copy).contains("member"));
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", copy}, {"name", "len"}, {"formula", "40"}})).empty());
  checkBlock(session, copy, 2000.0);
  CHECK_FALSE(stateOfDoc(session, copy).contains("memberEdited"));
  checkBlock(session, saved.b10, 500.0);
  const Json written = call(session, "doc.saveFiles", {{"doc", saved.rig}});
  REQUIRE(errorOf(written).empty());
  CHECK(byName(written["files"]).at("Own block")["changed"] == true);
  CHECK_FALSE(byName(written["files"]).at("Own block").contains("skipped"));
  CHECK(stateOfDoc(session, copy)["saved"] == true);
}

TEST_CASE("Save Family unchanged and Verify leave the template saved and its revision as it was") {
  Saved saved;
  Session& session = saved.session;
  const Json before = stateOfDoc(session, saved.block);
  REQUIRE(before["saved"] == true);
  REQUIRE(errorOf(call(session, "family.set", {{"doc", saved.block}, {"family", before["family"]}})).empty());
  REQUIRE(errorOf(call(session, "family.verify", {{"doc", saved.block}})).empty());
  const Json after = stateOfDoc(session, saved.block);
  CHECK(after["saved"] == true);
  CHECK(after["revision"] == before["revision"]);
  CHECK(after["canUndo"] == before["canUndo"]);
}

TEST_CASE("Create Parts leaves its members unsaved until their files are written") {
  Session session("test");
  const auto block = blockTemplate(session);
  REQUIRE(errorOf(call(session, "family.set", {{"doc", block}, {"family", table({row("B10", "10")})}})).empty());
  const Json created = call(session, "family.create", {{"doc", block}});
  const auto member = created["members"][0]["doc"].get<std::uint32_t>();
  CHECK(stateOfDoc(session, member)["saved"] == false);
  const Json written = call(session, "doc.saveFiles", {{"doc", member}, {"only", ids({member})}});
  REQUIRE(errorOf(written).empty());
  CHECK(written["files"][0]["file"] == "B10.mprt");
  CHECK(stateOfDoc(session, member)["saved"] == true);
}

TEST_CASE("a family table that cannot be read is left out of the part, which still opens") {
  Session session("test");
  const auto block = blockTemplate(session);
  Json file = Json::parse(call(session, "doc.save", {{"doc", block}})["content"].get<std::string>());
  const Json malformed = Json::array({Json{{"columns", {"len"}}, {"rows", {5}}},
                                      Json{{"columns", {"len"}}, {"rows", {{{"name", "B"}, {"values", "10"}}}}},
                                      Json{{"columns", {7}}, {"rows", Json::array()}},
                                      Json{{"columns", {"twice"}}, {"rows", Json::array()}}});
  for (const Json& family : malformed) {
    file["family"] = family;
    Session other("test");
    const Json opened = call(other, "doc.load", {{"content", file.dump()}});
    INFO(family.dump());
    REQUIRE(errorOf(opened).empty());
    CHECK_FALSE(stateOfDoc(other, opened["doc"].get<std::uint32_t>()).contains("family"));
    CHECK(std::any_of(opened["problems"].begin(), opened["problems"].end(), [](const Json& problem) { return problem.value("type", "") == "family"; }));
    CHECK_THAT(errorOf(call(other, "family.members", {{"doc", opened["doc"]}})), Catch::Matchers::ContainsSubstring("no family table"));
  }
}

TEST_CASE("members stay current when the template is reopened, lightweight or rolled back, and are named whatever the case") {
  Saved saved;
  Session other("test");
  const Json reopened = call(other, "doc.load", {{"content", saved.files.at("Block")["content"]}, {"path", "Block.mprt"}, {"file", true}, {"load", "lightweight"}});
  REQUIRE(errorOf(reopened).empty());
  const auto block = reopened["doc"].get<std::uint32_t>();
  REQUIRE(errorOf(call(other, "doc.load", {{"content", saved.files.at("B10")["content"]}, {"path", "B10.mprt"}, {"file", true}})).empty());
  const Json listed = call(other, "family.members", {{"doc", block}});
  REQUIRE(errorOf(listed).empty());
  const auto rows = byName(listed["rows"]);
  CHECK(rows.at("B10")["current"] == true);
  CHECK(rows.at("B10")["part"] == saved.b10Part);
  CHECK(rows.at("B20")["doc"].is_null());

  // A row asked for in another case is the same member.
  const Json lower = call(other, "family.members", {{"doc", block}, {"rows", Json::array({"b10"})}});
  REQUIRE(errorOf(lower).empty());
  CHECK(lower["rows"][0]["part"] == saved.b10Part);

  // Rolled back before a second body, the template still gives members with every feature.
  Session& session = saved.session;
  const Json second = call(session, "feature.add", {{"doc", saved.block}, {"type", "block"}, {"params", {{"origin", {100.0, 0.0, 0.0}}, {"dx", 1.0}, {"dy", 1.0}, {"dz", 1.0}}}});
  REQUIRE(second.contains("id"));
  REQUIRE(errorOf(call(session, "family.update", {{"doc", saved.block}})).empty());
  CHECK_THAT(volumeOf(session, saved.b20), WithinAbs(1001.0, 1e-6));
  REQUIRE(errorOf(call(session, "feature.makeCurrent", {{"doc", saved.block}, {"id", 1}})).empty());
  CHECK_THAT(volumeOf(session, saved.block), WithinAbs(500.0, 1e-6));
  CHECK(call(session, "family.update", {{"doc", saved.block}})["current"].size() == 2);
  REQUIRE(errorOf(call(session, "family.update", {{"doc", saved.block}, {"rows", Json::array({"B20"})}})).empty());
  CHECK_THAT(volumeOf(session, saved.b20), WithinAbs(1001.0, 1e-6));
}

TEST_CASE("family columns offer no constant that is not a finite number") {
  Session session("test");
  const auto doc = blockTemplate(session);
  const bool added = errorOf(call(session, "expression.add", {{"doc", doc}, {"name", "huge"}, {"formula", "1e999"}, {"unit", "length"}})).empty();
  std::set<std::string> offered;
  const Json columns = call(session, "family.columns", {{"doc", doc}});
  for (const Json& column : columns["columns"]) {
    offered.insert(column["name"].get<std::string>());
  }
  CHECK(offered.contains("len"));
  if (added) {
    CHECK_FALSE(offered.contains("huge"));
  }
}

TEST_CASE("criteria kept on a component choose its member, Part Family Update follows them and the template") {
  Session session("test");
  const auto block = blockTemplate(session);
  REQUIRE(errorOf(call(session, "family.set", {{"doc", block}, {"family", table({row("B10", "10"), row("B20", "20"), row("B30", "30")})}})).empty());
  const auto members = byName(call(session, "family.create", {{"doc", block}})["members"]);
  const auto rig = newPart(session, "Rig");
  REQUIRE(errorOf(call(session, "expression.add", {{"doc", rig}, {"name", "gap"}, {"formula", "25"}, {"unit", "length"}})).empty());

  const auto match = [&](const Json& criteria) { return call(session, "family.match", {{"doc", block}, {"criteria", criteria}, {"assembly", rig}}); };
  CHECK(match({{"len", "Largest(< gap)"}})["chosen"] == "B20");
  CHECK(match({{"len", "Smallest(len > 10)"}})["chosen"] == "B20");
  CHECK(match({{"len", ">= 15 && <= 25"}})["matching"] == Json::array({"B20"}));
  const Json either = match({{"len", "10 || 30"}});
  CHECK(either["matching"] == Json::array({"B10", "B30"}));
  CHECK(either["chosen"].is_null());
  CHECK(match({{"len", "< nothing"}})["problems"].contains("len"));
  CHECK(match({{"len", "< nothing"}})["matching"].empty());

  const auto b20 = members.at("B20")["doc"].get<std::uint32_t>();
  const Json added = call(session, "component.add", {{"doc", rig}, {"part", b20}, {"criteria", {{"len", "Largest(< gap)"}, {"h", ""}}}});
  REQUIRE(errorOf(added).empty());
  CHECK_THAT(errorOf(call(session, "component.add", {{"doc", rig}, {"part", block}, {"criteria", {{"len", "10"}}}})), Catch::Matchers::ContainsSubstring("not a member"));
  const auto component = added["id"].get<std::uint32_t>();
  const Json shown = call(session, "assembly.state", {{"doc", rig}})["components"][0];
  CHECK(shown["criteria"] == Json({{"len", "Largest(< gap)"}}));

  Json report = call(session, "family.report", {{"doc", rig}})["components"];
  REQUIRE(report.size() == 1);
  CHECK(report[0]["state"] == "current");
  CHECK(report[0]["holds"] == true);
  CHECK(report[0]["update"] == false);

  // The gap narrows: the criteria now choose B10; the template grows taller, so B20 is stale too.
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", rig}, {"name", "gap"}, {"formula", "15"}})).empty());
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", block}, {"name", "h"}, {"formula", "6"}})).empty());
  report = call(session, "family.report", {{"doc", rig}})["components"];
  CHECK(report[0]["state"] == "stale");
  CHECK(report[0]["holds"] == false);
  CHECK(report[0]["chosen"] == "B10");
  CHECK(report[0]["update"] == true);

  const Json updated = call(session, "family.updateAssembly", {{"doc", rig}});
  INFO(updated.dump(1));
  REQUIRE(errorOf(updated).empty());
  CHECK(updated["problems"].empty());
  CHECK(updated["regenerated"] == Json::array({"B20"}));
  REQUIRE(updated["replaced"].size() == 1);
  CHECK(updated["replaced"][0]["to"] == "B10");
  CHECK(updated["files"].size() == 2);
  const Json after = call(session, "assembly.state", {{"doc", rig}})["components"][0];
  CHECK(after["id"] == component);
  CHECK(after["part"] == members.at("B10")["part"]);
  CHECK(after["criteria"] == Json({{"len", "Largest(< gap)"}}));
  checkBlock(session, after["doc"].get<std::uint32_t>(), 600.0);
  checkBlock(session, b20, 1200.0);
  report = call(session, "family.report", {{"doc", rig}})["components"];
  CHECK(report[0]["state"] == "current");
  CHECK(report[0]["holds"] == true);

  // Edit Criteria taking them away keeps the member.
  REQUIRE(errorOf(call(session, "component.update", {{"doc", rig}, {"component", component}, {"criteria", nullptr}})).empty());
  CHECK_FALSE(call(session, "assembly.state", {{"doc", rig}})["components"][0].contains("criteria"));
  CHECK(call(session, "family.report", {{"doc", rig}})["components"][0]["holds"].is_null());
}

TEST_CASE("Save As of a member gives an independent part, which can be changed") {
  Session session("test");
  const auto block = blockTemplate(session);
  REQUIRE(errorOf(call(session, "family.set", {{"doc", block}, {"family", table({row("B20", "20")})}})).empty());
  const auto b20 = byName(call(session, "family.create", {{"doc", block}})["members"]).at("B20")["doc"].get<std::uint32_t>();
  CHECK_THAT(errorOf(call(session, "family.independent", {{"doc", block}, {"name", "Copy"}})), Catch::Matchers::ContainsSubstring("not a member"));
  const Json made = call(session, "family.independent", {{"doc", b20}, {"name", "Special"}});
  REQUIRE(errorOf(made).empty());
  const auto copy = made["doc"].get<std::uint32_t>();
  const Json state = stateOfDoc(session, copy);
  CHECK_FALSE(state.contains("member"));
  CHECK(state["part"]["name"] == "Special");
  CHECK(state["part"]["id"] != stateOfDoc(session, b20)["part"]["id"]);
  checkBlock(session, copy, 1000.0);
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", copy}, {"name", "len"}, {"formula", "25"}})).empty());
  checkBlock(session, copy, 1250.0);
  checkBlock(session, b20, 1000.0);
}

TEST_CASE("family.match refuses criteria that are not an object and reports a column the table lacks") {
  Session session("test");
  const auto block = blockTemplate(session);
  REQUIRE(errorOf(call(session, "family.set", {{"doc", block}, {"family", table({row("B10", "10")})}})).empty());
  for (const Json& criteria : {Json("len"), Json::array({"len"})}) {
    CHECK_FALSE(errorOf(call(session, "family.match", {{"doc", block}, {"criteria", criteria}})).empty());
  }
  CHECK(call(session, "family.match", {{"doc", block}, {"criteria", nullptr}})["matching"] == Json::array({"B10"}));
  const Json unknown = call(session, "family.match", {{"doc", block}, {"criteria", {{"nothing", "10"}}}});
  CHECK(errorOf(unknown).empty());
  CHECK(unknown["problems"].contains("nothing"));
  CHECK(errorOf(call(session, "family.match", {{"doc", block}, {"criteria", {{"len", 10}}}})).size() > 0);
}

TEST_CASE("Part Family Update makes a member again where the assembly found its file") {
  Saved saved;
  Session other("test");
  const Json template_ = call(other, "doc.load", {{"content", saved.files.at("Block")["content"]}, {"path", "Block.mprt"}, {"file", true}});
  REQUIRE(errorOf(template_).empty());
  const Json opened = call(other, "doc.load", {{"content", saved.files.at("Rig")["content"]}, {"path", "Rig.mprt"}, {"file", true}});
  REQUIRE(errorOf(opened).empty());
  const Json resolved = call(other, "doc.resolve", {{"files", {{saved.b10Part, {{"content", saved.files.at("B10")["content"]}, {"path", "elsewhere/B10.mprt"}}}}}, {"regenerate", Json::array({saved.b20Part})}});
  REQUIRE(errorOf(resolved).empty());
  REQUIRE(errorOf(call(other, "expression.update", {{"doc", template_["doc"]}, {"name", "h"}, {"formula", "6"}})).empty());
  const Json updated = call(other, "family.updateAssembly", {{"doc", opened["doc"]}});
  INFO(updated.dump(1));
  REQUIRE(errorOf(updated).empty());
  bool seen = false;
  for (const Json& file : updated["files"]) {
    if (file["part"] == saved.b10Part) {
      CHECK(file["file"] == "elsewhere/B10.mprt");
      seen = true;
    }
  }
  CHECK(seen);
}

TEST_CASE("a member component copied and pasted keeps its criteria") {
  Session session("test");
  const auto block = blockTemplate(session);
  REQUIRE(errorOf(call(session, "family.set", {{"doc", block}, {"family", table({row("B20", "20")})}})).empty());
  const auto b20 = byName(call(session, "family.create", {{"doc", block}})["members"]).at("B20")["doc"].get<std::uint32_t>();
  const auto rig = newPart(session, "Rig");
  const Json added = call(session, "component.add", {{"doc", rig}, {"part", b20}, {"criteria", {{"len", "Largest(< 30)"}}}});
  REQUIRE(errorOf(added).empty());
  const Json copied = call(session, "component.copy", {{"doc", rig}, {"components", Json::array({added["id"]})}});
  REQUIRE(copied.contains("clipboard"));
  const Json pasted = call(session, "component.paste", {{"doc", rig}, {"clipboard", copied["clipboard"]}});
  REQUIRE(pasted.contains("components"));
  const Json state = call(session, "assembly.state", {{"doc", rig}});
  REQUIRE(state["components"].size() == 2);
  for (const Json& component : state["components"]) {
    CHECK(component["criteria"] == Json({{"len", "Largest(< 30)"}}));
  }
}

TEST_CASE("a feature column suppresses or keeps a feature per member, and is kept with the template") {
  Session session("test");
  const auto block = blockTemplate(session);
  const Json hole = call(session, "feature.add", {{"doc", block}, {"type", "cylinder"}, {"params", {{"point", {5.0, 5.0, 0.0}}, {"diameter", 4.0}, {"height", 5.0}, {"boolean", "subtract"}}}});
  REQUIRE(hole.contains("id"));
  const auto holeId = hole["id"].get<std::uint32_t>();
  const double bore = std::numbers::pi * 4.0 * 5.0;
  CHECK_THAT(volumeOf(session, block), WithinAbs(500.0 - bore, 1e-6));

  const Json offered = call(session, "family.columns", {{"doc", block}})["features"];
  CHECK(std::any_of(offered.begin(), offered.end(), [&](const Json& feature) { return feature["id"] == holeId && feature["suppressed"] == false; }));

  const auto withFeatures = [&](Json rows) {
    Json family = table(std::move(rows));
    family["features"] = Json::array({holeId});
    return family;
  };
  const auto featureRow = [](const std::string& name, const std::string& len, const std::string& kept) {
    Json made = row(name, len);
    made["features"] = Json::array({kept});
    return made;
  };
  CHECK_THAT(errorOf(call(session, "family.set", {{"doc", block}, {"family", withFeatures({featureRow("B", "10", "Maybe")})}})), Catch::Matchers::ContainsSubstring("Yes or No"));
  Json unknown = withFeatures({featureRow("B", "10", "No")});
  unknown["features"] = Json::array({999});
  CHECK_THAT(errorOf(call(session, "family.set", {{"doc", block}, {"family", unknown}})), Catch::Matchers::ContainsSubstring("names a feature of the part"));
  Json shortRow = withFeatures({row("B", "10")});
  shortRow["rows"][0]["features"] = Json::array();
  CHECK_THAT(errorOf(call(session, "family.set", {{"doc", block}, {"family", shortRow}})), Catch::Matchers::ContainsSubstring("every feature column"));

  // A row without feature cells takes the template's state; "no" is read as No.
  REQUIRE(errorOf(call(session, "family.set", {{"doc", block}, {"family", withFeatures({featureRow("Plain20", "20", "no"), featureRow("Holed20", "20", ""), row("Holed30", "30")})}})).empty());
  const Json kept = stateOfDoc(session, block)["family"];
  CHECK(kept["features"] == Json::array({holeId}));
  CHECK(kept["rows"][0]["features"] == Json::array({"No"}));
  CHECK(kept["rows"][2]["features"] == Json::array({""}));

  const Json created = call(session, "family.create", {{"doc", block}});
  REQUIRE(errorOf(created).empty());
  const auto members = byName(created["members"]);
  const auto plain = members.at("Plain20")["doc"].get<std::uint32_t>();
  const auto holed20 = members.at("Holed20")["doc"].get<std::uint32_t>();
  const auto holed30 = members.at("Holed30")["doc"].get<std::uint32_t>();
  checkBlock(session, plain, 1000.0);
  const Json holedStats = stateOfDoc(session, holed20)["stats"];
  CHECK_THAT(holedStats["volume"].get<double>(), WithinAbs(1000.0 - bore, 1e-6));
  CHECK(holedStats["faces"] == 7);
  CHECK(holedStats["valid"] == true);
  CHECK_THAT(volumeOf(session, holed30), WithinAbs(1500.0 - bore, 1e-6));
  CHECK_THAT(volumeOf(session, block), WithinAbs(500.0 - bore, 1e-6));
  CHECK(call(session, "family.update", {{"doc", block}})["current"].size() == 3);

  // The template suppresses the hole: Yes keeps it in its member, an empty cell follows the template.
  REQUIRE(errorOf(call(session, "feature.suppress", {{"doc", block}, {"id", holeId}, {"suppressed", true}})).empty());
  REQUIRE(errorOf(call(session, "family.set", {{"doc", block}, {"family", withFeatures({featureRow("Plain20", "20", "No"), featureRow("Holed20", "20", "Yes"), row("Holed30", "30")})}})).empty());
  REQUIRE(errorOf(call(session, "family.update", {{"doc", block}})).empty());
  CHECK_THAT(volumeOf(session, holed20), WithinAbs(1000.0 - bore, 1e-6));
  CHECK_THAT(volumeOf(session, holed30), WithinAbs(1500.0, 1e-6));
  checkBlock(session, plain, 1000.0);

  // Saved and opened again, the column holds; with the feature gone from the file, the column is left out with a problem.
  const std::string saved = call(session, "doc.save", {{"doc", block}})["content"].get<std::string>();
  {
    Session other("test");
    const Json opened = call(other, "doc.load", {{"content", saved}});
    REQUIRE(errorOf(opened).empty());
    CHECK(stateOfDoc(other, opened["doc"].get<std::uint32_t>())["family"]["features"] == Json::array({holeId}));
  }
  Json file = Json::parse(saved);
  Json features = Json::array();
  for (const Json& feature : file["features"]) {
    if (feature["id"] != holeId) {
      features.push_back(feature);
    }
  }
  file["features"] = features;
  Session other("test");
  const Json opened = call(other, "doc.load", {{"content", file.dump()}});
  REQUIRE(errorOf(opened).empty());
  const Json reopened = stateOfDoc(other, opened["doc"].get<std::uint32_t>())["family"];
  CHECK_FALSE(reopened.contains("features"));
  CHECK_FALSE(reopened["rows"][0].contains("features"));
  CHECK(reopened["rows"].size() == 3);
  CHECK(std::any_of(opened["problems"].begin(), opened["problems"].end(), [](const Json& problem) { return problem.value("message", "").find("no longer has it") != std::string::npos; }));
}
