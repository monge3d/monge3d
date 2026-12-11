// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <vector>

#include "assembly_support.hpp"

using namespace assembled;

namespace {

struct Pair {
  Session session{"test"};
  std::uint32_t brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  std::uint32_t other = blockPart(session, "other", 5.0, 5.0, 5.0);
  std::uint32_t pair = newPart(session, "pair");
  std::uint32_t first = addComponent(session, pair, brick);
  std::uint32_t second = addComponent(session, pair, brick, at(50.0, 0.0, 0.0));
};

}  // namespace

TEST_CASE("the assembly of a state is sent again only when its revision moved") {
  Pair p;
  const Json full = call(p.session, "doc.state", {{"doc", p.pair}});
  REQUIRE(full.contains("assemblyRevision"));
  const Json& revision = full["assemblyRevision"];
  CHECK(full["assembly"]["assemblyRevision"] == revision);
  CHECK(full["assembly"]["counts"]["components"] == 2);

  // Read again by a caller that holds it: the revision alone.
  const Json light = call(p.session, "doc.state", {{"doc", p.pair}, {"assemblySince", revision}});
  CHECK(light["assemblyRevision"] == revision);
  CHECK(!light.contains("assembly"));
  CHECK(light["features"] == full["features"]);
  const Json unchanged = call(p.session, "assembly.state", {{"doc", p.pair}, {"since", revision}});
  CHECK(unchanged == Json{{"unchanged", true}, {"assemblyRevision", revision}});
  Json described = call(p.session, "assembly.state", {{"doc", p.pair}});
  CHECK(described == full["assembly"]);

  // Readings and a change that leaves the tree as it was keep the revision.
  call(p.session, "doc.names", {{"doc", p.brick}});
  call(p.session, "session.save", {{"history", true}});
  call(p.session, "doc.rename", {{"doc", p.other}, {"name", "renamed"}});
  CHECK(call(p.session, "assembly.state", {{"doc", p.pair}, {"since", revision}})["unchanged"] == true);

  // A component moved, then a change of a part it shows: a new revision each time, with the new tree.
  call(p.session, "component.setTransform", {{"doc", p.pair}, {"component", p.second}, {"transform", at(80.0, 0.0, 0.0)}});
  const Json moved = call(p.session, "doc.state", {{"doc", p.pair}, {"assemblySince", revision}});
  REQUIRE(moved.contains("assembly"));
  CHECK(moved["assemblyRevision"] != revision);
  // Held by the caller, the revision before is followed by what changed: the moved occurrence alone.
  REQUIRE(moved["assembly"].contains("delta"));
  CHECK(moved["assembly"]["delta"]["base"] == revision);
  CHECK(moved["assembly"]["delta"]["items"]["occurrences"]["changed"].empty());
  REQUIRE(moved["assembly"]["delta"]["items"]["occurrences"]["patched"].size() == 1U);
  CHECK(moved["assembly"]["delta"]["items"]["occurrences"]["patched"][0][1].contains("matrix"));
  CHECK(!moved["assembly"]["delta"]["items"]["occurrences"]["patched"][0][1].contains("part"));
  CHECK(call(p.session, "doc.state", {{"doc", p.pair}})["assembly"] == call(p.session, "assembly.state", {{"doc", p.pair}}));
  const Json& afterMove = moved["assemblyRevision"];
  call(p.session, "feature.update", {{"doc", p.brick}, {"id", 1}, {"params", {{"dx", 12.0}, {"dy", 20.0}, {"dz", 30.0}}}});
  CHECK(!call(p.session, "assembly.state", {{"doc", p.pair}, {"since", afterMove}}).contains("unchanged"));

  // Saving the part to a file changes what the tree says of it.
  const Json beforeSave = call(p.session, "assembly.state", {{"doc", p.pair}})["assemblyRevision"];
  call(p.session, "doc.save", {{"doc", p.brick}, {"file", true}});
  CHECK(call(p.session, "assembly.state", {{"doc", p.pair}})["assemblyRevision"] != beforeSave);

  // A revision another engine gave is never one this one gives.
  Session fresh("test");
  const auto doc = newPart(fresh, "pair");
  const auto part = blockPart(fresh, "brick", 10.0, 20.0, 30.0);
  addComponent(fresh, doc, part);
  CHECK(call(fresh, "doc.state", {{"doc", doc}})["assemblyRevision"] != call(p.session, "doc.state", {{"doc", p.pair}})["assemblyRevision"]);
}

TEST_CASE("a session save leaves out the documents whose revision the caller holds, and the merged save restores every document") {
  Pair p;
  const Json all = call(p.session, "session.save", {{"history", true}});
  REQUIRE(all.contains("instance"));
  REQUIRE(all["documents"].size() == 3);
  Json revisions = Json::object();
  for (const Json& entry : all["documents"]) {
    REQUIRE(entry.contains("revision"));
    revisions[std::to_string(entry["doc"].get<std::uint32_t>())] = entry["revision"];
  }
  const Json since = {{"instance", all["instance"]}, {"revisions", revisions}};

  // Nothing changed: every document is named, none is written.
  const Json none = call(p.session, "session.save", {{"history", true}, {"since", since}});
  REQUIRE(none["documents"].size() == 3);
  for (const Json& entry : none["documents"]) {
    CHECK(entry["unchanged"] == true);
    CHECK(!entry.contains("content"));
  }

  // One part changed: it alone is written.
  call(p.session, "feature.update", {{"doc", p.other}, {"id", 1}, {"params", {{"dx", 7.0}, {"dy", 5.0}, {"dz", 5.0}}}});
  const Json one = call(p.session, "session.save", {{"history", true}, {"since", since}});
  Json merged = one;
  int written = 0;
  for (std::size_t index = 0; index < one["documents"].size(); ++index) {
    const Json& entry = one["documents"][index];
    if (entry.value("unchanged", false)) {
      merged["documents"][index] = all["documents"][index];
    } else {
      ++written;
      CHECK(entry["doc"] == p.other);
      CHECK(entry["undo"].size() == 2);
    }
  }
  CHECK(written == 1);

  // Another engine, another save without history or kept views: the caller's revisions are ignored.
  Json elsewhere = since;
  elsewhere["instance"] = all["instance"].get<std::uint64_t>() + 1;
  std::vector<Json> asked;
  asked.push_back({{"history", true}, {"since", elsewhere}});
  asked.push_back({{"history", true}, {"kept", false}, {"since", since}});
  asked.push_back({{"since", since}});
  for (const Json& params : asked) {
    const Json saved = call(p.session, "session.save", params);
    for (const Json& entry : saved["documents"]) {
      CHECK(entry.contains("content"));
    }
  }

  // The engine restarted: the merged save brings every document back, as it stands.
  Session restarted("test");
  CHECK(call(restarted, "session.restore", merged)["documents"] == ids({p.brick, p.other, p.pair}));
  CHECK_THAT(call(restarted, "doc.state", {{"doc", p.other}})["stats"]["volume"].get<double>(), WithinAbs(7.0 * 5.0 * 5.0, 1e-6));
  CHECK_THAT(call(restarted, "doc.state", {{"doc", p.brick}})["stats"]["volume"].get<double>(), WithinAbs(10.0 * 20.0 * 30.0, 1e-6));
  CHECK(call(restarted, "assembly.state", {{"doc", p.pair}})["counts"]["components"] == 2);
  call(restarted, "doc.undo", {{"doc", p.other}});
  CHECK_THAT(call(restarted, "doc.state", {{"doc", p.other}})["stats"]["volume"].get<double>(), WithinAbs(125.0, 1e-6));
}

namespace {

// The revisions a save gives of each document, under the caller's `since`.
Json sinceOf(const Json& saved) {
  Json revisions = Json::object();
  for (const Json& entry : saved["documents"]) {
    revisions[std::to_string(entry["doc"].get<std::uint32_t>())] = entry["revision"];
  }
  return {{"instance", saved["instance"]}, {"revisions", revisions}};
}

// The documents a save under `since` wrote again.
std::vector<std::uint32_t> rewritten(Session& session, const Json& since) {
  std::vector<std::uint32_t> written;
  const Json saved = call(session, "session.save", {{"history", true}, {"since", since}});
  for (const Json& entry : saved["documents"]) {
    if (!entry.value("unchanged", false)) {
      written.push_back(entry["doc"].get<std::uint32_t>());
    }
  }
  return written;
}

}  // namespace

TEST_CASE("readings move neither the tree nor the documents a session save writes") {
  Pair p;
  const Json revision = call(p.session, "assembly.state", {{"doc", p.pair}})["assemblyRevision"];
  const Json since = sinceOf(call(p.session, "session.save", {{"history", true}}));
  CHECK_THAT(call(p.session, "measure.body", {{"doc", p.pair}, {"assembly", true}})["volume"].get<double>(), WithinAbs(2.0 * 6000.0, 1e-6));
  CHECK_THAT(call(p.session, "measure.body", {{"doc", p.pair}, {"occurrence", ids({p.first})}})["volume"].get<double>(), WithinAbs(6000.0, 1e-6));
  CHECK(call(p.session, "doc.steps", {{"doc", p.brick}}).contains("steps"));
  CHECK(call(p.session, "wcs.get", {{"doc", p.brick}}).contains("wcs"));
  CHECK(!call(p.session, "doc.wireframe", {{"doc", p.brick}}).contains("error"));
  CHECK(call(p.session, "assembly.state", {{"doc", p.pair}, {"since", revision}})["unchanged"] == true);
  CHECK(rewritten(p.session, since).empty());
}

TEST_CASE("every change of a document moves its revision, so that a session save writes it again") {
  Pair p;
  Json since = sinceOf(call(p.session, "session.save", {{"history", true}}));
  const auto changes = [&](const std::string& method, const Json& params, std::uint32_t doc) {
    INFO(method);
    REQUIRE(!call(p.session, method, params).contains("error"));
    const std::vector<std::uint32_t> written = rewritten(p.session, since);
    CHECK(std::find(written.begin(), written.end(), doc) != written.end());
    since = sinceOf(call(p.session, "session.save", {{"history", true}}));
  };
  changes("feature.update", {{"doc", p.brick}, {"id", 1}, {"params", {{"dx", 12.0}, {"dy", 20.0}, {"dz", 30.0}}}}, p.brick);
  changes("doc.undo", {{"doc", p.brick}}, p.brick);
  changes("doc.redo", {{"doc", p.brick}}, p.brick);
  changes("doc.rename", {{"doc", p.other}, {"name", "renamed"}}, p.other);
  changes("component.setTransform", {{"doc", p.pair}, {"component", p.second}, {"transform", at(90.0, 0.0, 0.0)}}, p.pair);
  changes("constraint.add", {{"doc", p.pair}, {"type", "fix"}, {"a", whole(p.first)}}, p.pair);
  changes("doc.undo", {{"doc", p.pair}}, p.pair);

  // Undone, then saved to a file: the save of the session still holds the undone state.
  call(p.session, "doc.undo", {{"doc", p.brick}});
  call(p.session, "doc.save", {{"doc", p.brick}, {"file", true}});
  const std::vector<std::uint32_t> written = rewritten(p.session, since);
  CHECK(std::find(written.begin(), written.end(), p.brick) != written.end());
}

TEST_CASE("an assembly change other than a move gives the tree a new revision") {
  Pair p;
  Json revision = call(p.session, "assembly.state", {{"doc", p.pair}})["assemblyRevision"];
  const auto moves = [&](const std::string& method, const Json& params) {
    INFO(method);
    REQUIRE(!call(p.session, method, params).contains("error"));
    const Json state = call(p.session, "doc.state", {{"doc", p.pair}, {"assemblySince", revision}});
    CHECK(state.contains("assembly"));
    CHECK(state["assemblyRevision"] != revision);
    revision = state["assemblyRevision"];
  };
  moves("constraint.add", {{"doc", p.pair}, {"type", "fix"}, {"a", whole(p.first)}});
  moves("assembly.setWorkPart", {{"doc", p.pair}, {"occurrence", ids({p.first})}});
  moves("doc.close", {{"doc", p.brick}});
}
