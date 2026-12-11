// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "assembly_support.hpp"
#include "modeling_support.hpp"

// Expressions of one part that read expressions of another part of the session.

using namespace assembled;

namespace {

Json expressionOf(Session& session, std::uint32_t doc, const std::string& name) {
  const Json listed = call(session, "expression.list", {{"doc", doc}});
  for (const Json& entry : listed["expressions"]) {
    if (entry["name"] == name) {
      return entry;
    }
  }
  return {};
}

double volumeOf(Session& session, std::uint32_t doc) {
  const Json state = call(session, "doc.state", {{"doc", doc}});
  return state.contains("stats") ? state["stats"]["volume"].get<double>() : 0.0;
}

Json referenceOf(Session& session, std::uint32_t doc) {
  const Json references = call(session, "doc.state", {{"doc", doc}})["interpart"];
  REQUIRE(references.size() == 1);
  return references[0];
}

Json add(Session& session, std::uint32_t doc, const std::string& name, const std::string& formula) {
  return call(session, "expression.add", {{"doc", doc}, {"name", name}, {"formula", formula}, {"unit", "length"}});
}

// A part "source" holding len = 40, and a part "target" whose block is blockLen long, blockLen reading len.
struct Linked {
  Session session{"test"};
  std::uint32_t source = newPart(session, "source");
  std::uint32_t target = newPart(session, "target");

  Linked() {
    REQUIRE(errorOf(add(session, source, "len", "40")).empty());
    REQUIRE(errorOf(add(session, target, "blockLen", "\"source\"::len")).empty());
    REQUIRE(call(session, "feature.add", {{"doc", target}, {"type", "block"}, {"params", {{"dx", "blockLen"}, {"dy", 10.0}, {"dz", 10.0}}}})
                .contains("id"));
  }

  void setLen(const std::string& formula) {
    REQUIRE(errorOf(call(session, "expression.update", {{"doc", source}, {"name", "len"}, {"formula", formula}})).empty());
  }
};

}  // namespace

TEST_CASE("an expression reading an expression of another part follows it, and drives the model of its part") {
  Linked l;
  CHECK(expressionOf(l.session, l.target, "blockLen")["value"] == 40.0);
  CHECK_THAT(volumeOf(l.session, l.target), WithinAbs(4000.0, 1e-6));
  const Json reference = referenceOf(l.session, l.target);
  CHECK(reference["part"] == "source");
  CHECK(reference["expression"] == "len");
  CHECK(reference["state"] == "upToDate");
  CHECK(expressionOf(l.session, l.target, "blockLen")["usedBy"]["features"] == Json::array({1}));

  l.setLen("60");
  CHECK(expressionOf(l.session, l.target, "blockLen")["value"] == 60.0);
  CHECK_THAT(volumeOf(l.session, l.target), WithinAbs(6000.0, 1e-6));

  // Undo and Redo of the source go through; the part that reads it takes no step of its own.
  const std::size_t targetSteps = call(l.session, "doc.steps", {{"doc", l.target}})["steps"].get<std::size_t>();
  call(l.session, "doc.undo", {{"doc", l.source}});
  CHECK_THAT(volumeOf(l.session, l.target), WithinAbs(4000.0, 1e-6));
  call(l.session, "doc.redo", {{"doc", l.source}});
  CHECK_THAT(volumeOf(l.session, l.target), WithinAbs(6000.0, 1e-6));
  CHECK(call(l.session, "doc.steps", {{"doc", l.target}})["steps"] == targetSteps);

  // A formula that combines it is one step of undo of the part that holds it.
  REQUIRE(errorOf(call(l.session, "expression.update", {{"doc", l.target}, {"name", "blockLen"}, {"formula", "\"source\"::len / 2 + 5"}})).empty());
  CHECK_THAT(volumeOf(l.session, l.target), WithinAbs(3500.0, 1e-6));
  call(l.session, "doc.undo", {{"doc", l.target}});
  CHECK(expressionOf(l.session, l.target, "blockLen")["formula"] == "\"source\"::len");
  CHECK_THAT(volumeOf(l.session, l.target), WithinAbs(6000.0, 1e-6));
  call(l.session, "doc.redo", {{"doc", l.target}});
  CHECK_THAT(volumeOf(l.session, l.target), WithinAbs(3500.0, 1e-6));

  // An undo of the target brings back a formula that reads the source as it is now, not the value it had then.
  call(l.session, "doc.undo", {{"doc", l.target}});
  l.setLen("80");
  call(l.session, "doc.redo", {{"doc", l.target}});
  call(l.session, "doc.undo", {{"doc", l.target}});
  CHECK(expressionOf(l.session, l.target, "blockLen")["value"] == 80.0);
  CHECK_THAT(volumeOf(l.session, l.target), WithinAbs(8000.0, 1e-6));

  // A formula of a part that reads no other part drops the reference.
  REQUIRE(errorOf(call(l.session, "expression.update", {{"doc", l.target}, {"name", "blockLen"}, {"formula", "25"}})).empty());
  CHECK(call(l.session, "doc.state", {{"doc", l.target}})["interpart"].empty());
  CHECK_THAT(volumeOf(l.session, l.target), WithinAbs(2500.0, 1e-6));
}

TEST_CASE("an expression of another part renamed is followed; deleted, or renamed while the part is closed, it leaves the last value") {
  Linked l;
  l.setLen("60");
  const auto stepsOf = [&](std::uint32_t doc) { return call(l.session, "doc.steps", {{"doc", doc}})["steps"].get<std::size_t>(); };
  const std::size_t targetSteps = stepsOf(l.target);
  const Json renamed = call(l.session, "expression.rename", {{"doc", l.source}, {"name", "len"}, {"to", "length"}});
  REQUIRE(errorOf(renamed).empty());
  CHECK(renamed["followed"] == 1);
  const auto follows = [&](const std::string& name, double volume) {
    const Json reference = referenceOf(l.session, l.target);
    CHECK(reference["expression"] == name);
    CHECK(reference["state"] == "upToDate");
    const Json blockLen = expressionOf(l.session, l.target, "blockLen");
    CHECK(blockLen["formula"] == "\"source\"::" + name);
    CHECK(!blockLen.contains("outOfDate"));
    CHECK_THAT(volumeOf(l.session, l.target), WithinAbs(volume, 1e-6));
  };
  follows("length", 6000.0);
  CHECK(stepsOf(l.target) == targetSteps + 1);
  REQUIRE(errorOf(call(l.session, "expression.update", {{"doc", l.source}, {"name", "length"}, {"formula", "70"}})).empty());
  follows("length", 7000.0);

  // Undone and redone in the source, the rename takes the part that followed it back and forth, without a step of its own.
  call(l.session, "doc.undo", {{"doc", l.source}});
  follows("length", 6000.0);
  call(l.session, "doc.undo", {{"doc", l.source}});
  follows("len", 6000.0);
  call(l.session, "doc.redo", {{"doc", l.source}});
  follows("length", 6000.0);
  call(l.session, "doc.redo", {{"doc", l.source}});
  follows("length", 7000.0);
  CHECK(stepsOf(l.target) == targetSteps + 1);

  // Deleted in the source: out of date, the value kept.
  REQUIRE(errorOf(call(l.session, "expression.remove", {{"doc", l.source}, {"name", "length"}})).empty());
  Json reference = referenceOf(l.session, l.target);
  CHECK(reference["state"] == "missing");
  CHECK(reference["value"] == 70.0);
  CHECK(reference["message"] == "part source has no expression named length any more: it keeps the value it had");
  CHECK(expressionOf(l.session, l.target, "blockLen")["value"] == 70.0);
  CHECK(expressionOf(l.session, l.target, "blockLen")["outOfDate"] == reference["message"]);
  CHECK(expressionOf(l.session, l.target, "blockLen")["error"] == "");
  CHECK_THAT(volumeOf(l.session, l.target), WithinAbs(7000.0, 1e-6));
  call(l.session, "doc.undo", {{"doc", l.source}});
  follows("length", 7000.0);

  // Renamed while the part that reads it is closed: opened again, it reads the old name, out of date.
  const std::string targetFile = call(l.session, "doc.save", {{"doc", l.target}, {"file", true}})["content"].get<std::string>();
  REQUIRE(call(l.session, "doc.close", {{"doc", l.target}})["closed"] == true);
  const Json unfollowed = call(l.session, "expression.rename", {{"doc", l.source}, {"name", "length"}, {"to", "size"}});
  REQUIRE(errorOf(unfollowed).empty());
  CHECK(unfollowed["followed"] == 0);
  REQUIRE(errorOf(call(l.session, "expression.update", {{"doc", l.source}, {"name", "size"}, {"formula", "80"}})).empty());
  l.target = call(l.session, "doc.load", {{"content", targetFile}, {"file", true}})["doc"].get<std::uint32_t>();
  reference = referenceOf(l.session, l.target);
  CHECK(reference["expression"] == "length");
  CHECK(reference["state"] == "missing");
  CHECK(reference["value"] == 70.0);
  CHECK(expressionOf(l.session, l.target, "blockLen")["outOfDate"] == reference["message"]);
  CHECK_THAT(volumeOf(l.session, l.target), WithinAbs(7000.0, 1e-6));

  // Pointing it at the new name repairs it; the rename undone then takes it back to the old name, now loaded.
  REQUIRE(errorOf(call(l.session, "expression.update", {{"doc", l.target}, {"name", "blockLen"}, {"formula", "\"source\"::size"}})).empty());
  follows("size", 8000.0);
  call(l.session, "doc.undo", {{"doc", l.source}});
  follows("size", 7000.0);
  call(l.session, "doc.undo", {{"doc", l.source}});
  follows("length", 7000.0);
}

TEST_CASE("a part that reads a part not loaded keeps the last value, saved in its file") {
  Linked l;
  l.setLen("50");
  const std::string sourceFile = call(l.session, "doc.save", {{"doc", l.source}, {"file", true}})["content"].get<std::string>();
  const std::string targetFile = call(l.session, "doc.save", {{"doc", l.target}, {"file", true}})["content"].get<std::string>();
  CHECK(call(l.session, "doc.close", {{"doc", l.source}})["closed"] == true);
  Json reference = referenceOf(l.session, l.target);
  CHECK(reference["state"] == "notLoaded");
  CHECK(reference["message"] == "part source is not loaded: len keeps the value it had");
  CHECK(reference["value"] == 50.0);
  CHECK_THAT(volumeOf(l.session, l.target), WithinAbs(5000.0, 1e-6));
  // The state of a reference alone does not make the part modified.
  CHECK(call(l.session, "doc.state", {{"doc", l.target}})["saved"] == true);

  // The source opened again is read again.
  const auto again = call(l.session, "doc.load", {{"content", sourceFile}, {"file", true}})["doc"].get<std::uint32_t>();
  CHECK(referenceOf(l.session, l.target)["state"] == "upToDate");
  REQUIRE(errorOf(call(l.session, "expression.update", {{"doc", again}, {"name", "len"}, {"formula", "30"}})).empty());
  CHECK_THAT(volumeOf(l.session, l.target), WithinAbs(3000.0, 1e-6));

  // Another session opens the target alone: the value saved drives its model until the source comes.
  Session other{"test"};
  const auto target = call(other, "doc.load", {{"content", targetFile}, {"file", true}})["doc"].get<std::uint32_t>();
  reference = referenceOf(other, target);
  CHECK(reference["state"] == "notLoaded");
  CHECK(reference["value"] == 50.0);
  CHECK(expressionOf(other, target, "blockLen")["formula"] == "\"source\"::len");
  CHECK_THAT(volumeOf(other, target), WithinAbs(5000.0, 1e-6));
  const auto source = call(other, "doc.load", {{"content", sourceFile}, {"file", true}})["doc"].get<std::uint32_t>();
  CHECK(referenceOf(other, target)["state"] == "upToDate");
  REQUIRE(errorOf(call(other, "expression.update", {{"doc", source}, {"name", "len"}, {"formula", "20"}})).empty());
  CHECK_THAT(volumeOf(other, target), WithinAbs(2000.0, 1e-6));
}

TEST_CASE("interpart expressions refuse a cycle across parts and what cannot be found") {
  Linked l;
  const std::uint32_t third = newPart(l.session, "third");
  REQUIRE(errorOf(add(l.session, third, "width", "\"target\"::blockLen * 2")).empty());
  CHECK(expressionOf(l.session, third, "width")["value"] == 80.0);
  l.setLen("45");
  CHECK(expressionOf(l.session, third, "width")["value"] == 90.0);

  // Directly, or through another part.
  CHECK(errorOf(add(l.session, l.source, "back", "\"target\"::blockLen")) ==
        "part target reads expressions of this part already, directly or through other parts: neither value would settle");
  CHECK(errorOf(add(l.session, l.source, "back", "\"third\"::width")) ==
        "part third reads expressions of this part already, directly or through other parts: neither value would settle");
  CHECK(errorOf(call(l.session, "expression.update", {{"doc", l.source}, {"name", "len"}, {"formula", "\"third\"::width + 1"}})) ==
        "part third reads expressions of this part already, directly or through other parts: neither value would settle");
  CHECK(expressionOf(l.session, l.source, "len")["formula"] == "45");

  CHECK(errorOf(add(l.session, l.target, "x", "\"nowhere\"::len")) ==
        "no part named nowhere is loaded: an expression of another part is read from a part of the session");
  CHECK(errorOf(add(l.session, l.target, "x", "\"source\"::height")) == "part source has no expression named height");
  CHECK(errorOf(add(l.session, l.target, "x", "\"target\"::blockLen")) ==
        "part target is this part: its expression blockLen is written without the part name");
  CHECK(errorOf(add(l.session, l.target, "x", "\"source::len")).starts_with("\"\"source::len\" is not a formula"));
  // A value field of a feature names an expression of its part, not one of another part.
  CHECK(!errorOf(call(l.session, "feature.add", {{"doc", third}, {"type", "block"}, {"params", {{"dx", "\"source\"::len"}, {"dy", 1.0}, {"dz", 1.0}}}})).empty());
  CHECK(call(l.session, "doc.state", {{"doc", l.target}})["expressions"].size() == 1);
}

TEST_CASE("a cycle across parts brought back by an undo keeps the values read last, without replaying") {
  Session session{"test"};
  const std::uint32_t source = newPart(session, "source");
  const std::uint32_t target = newPart(session, "target");
  const std::uint32_t other = newPart(session, "other");
  REQUIRE(errorOf(add(session, source, "len", "40")).empty());
  REQUIRE(errorOf(add(session, target, "blockLen", "25")).empty());
  REQUIRE(call(session, "feature.add", {{"doc", target}, {"type", "block"}, {"params", {{"dx", "blockLen"}, {"dy", 10.0}, {"dz", 10.0}}}})
              .contains("id"));
  REQUIRE(errorOf(add(session, source, "back", "\"target\"::blockLen")).empty());
  // The formula that read the target no longer does: the reference goes, and the target may read the source.
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", source}, {"name", "back"}, {"formula", "5"}})).empty());
  CHECK(call(session, "doc.state", {{"doc", source}})["interpart"].empty());
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", target}, {"name", "blockLen"}, {"formula", "\"source\"::len"}})).empty());
  CHECK_THAT(volumeOf(session, target), WithinAbs(4000.0, 1e-6));

  call(session, "doc.undo", {{"doc", source}});
  const Json back = referenceOf(session, source);
  CHECK(back["state"] == "cycle");
  CHECK(back["value"] == 25.0);
  CHECK(back["message"] == "part target reads expressions of this part, directly or through other parts: blockLen keeps the value it had");
  CHECK(referenceOf(session, target)["state"] == "cycle");
  CHECK(expressionOf(session, source, "back")["outOfDate"] == back["message"]);
  CHECK(expressionOf(session, target, "blockLen").contains("outOfDate"));

  call(session, "doc.save", {{"doc", source}, {"file", true}});
  call(session, "doc.save", {{"doc", target}, {"file", true}});
  for (int k = 0; k < 4; ++k) {
    REQUIRE(errorOf(add(session, other, "v" + std::to_string(k), "1")).empty());
  }
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", source}, {"name", "len"}, {"formula", "70"}})).empty());
  CHECK(expressionOf(session, source, "back")["value"] == 25.0);
  CHECK(expressionOf(session, target, "blockLen")["value"] == 40.0);
  CHECK_THAT(volumeOf(session, target), WithinAbs(4000.0, 1e-6));
  CHECK(call(session, "doc.state", {{"doc", target}})["saved"] == true);

  // Broken by a change of the formula, the target reads the source once more.
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", source}, {"name", "back"}, {"formula", "5"}})).empty());
  CHECK(referenceOf(session, target)["state"] == "upToDate");
  CHECK_THAT(volumeOf(session, target), WithinAbs(7000.0, 1e-6));
}

TEST_CASE("an assembly opened again as copies links the copies of its parts' expressions") {
  Linked l;
  REQUIRE(call(l.session, "feature.add", {{"doc", l.source}, {"type", "block"}, {"params", {{"dx", "len"}, {"dy", 1.0}, {"dz", 1.0}}}}).contains("id"));
  const std::uint32_t assembly = newPart(l.session, "assembly");
  addComponent(l.session, assembly, l.source);
  addComponent(l.session, assembly, l.target);
  const std::string file = call(l.session, "doc.save", {{"doc", assembly}, {"file", true}})["content"].get<std::string>();
  const Json loaded = call(l.session, "doc.load", {{"content", file}, {"file", true}});
  INFO(loaded.dump());
  std::uint32_t source = 0;
  std::uint32_t target = 0;
  for (const Json& one : loaded["documents"]) {
    const std::string name = call(l.session, "doc.state", {{"doc", one}})["part"]["name"].get<std::string>();
    if (name == "source") {
      source = one.get<std::uint32_t>();
    } else if (name == "target") {
      target = one.get<std::uint32_t>();
    }
  }
  REQUIRE(source != 0);
  REQUIRE(target != 0);
  REQUIRE(source != l.source);
  REQUIRE(errorOf(call(l.session, "expression.update", {{"doc", source}, {"name", "len"}, {"formula", "70"}})).empty());
  CHECK_THAT(volumeOf(l.session, target), WithinAbs(7000.0, 1e-6));
  CHECK_THAT(volumeOf(l.session, l.target), WithinAbs(4000.0, 1e-6));
}

TEST_CASE("a value field of a feature refuses an expression of another part even when the part holds it") {
  Linked l;
  const std::string refused = "a value of a feature or a sketch dimension does not take an expression of another part";
  CHECK(errorOf(call(l.session, "feature.add", {{"doc", l.target}, {"type", "block"}, {"params", {{"dx", "\"source\"::len"}, {"dy", 1.0}, {"dz", 1.0}}}}))
            .starts_with(refused));
  CHECK(errorOf(call(l.session, "feature.update", {{"doc", l.target}, {"id", 1}, {"params", {{"dx", "\"source\"::len"}, {"dy", 1.0}, {"dz", 1.0}}}}))
            .starts_with(refused));
  REQUIRE(errorOf(call(l.session, "expression.update", {{"doc", l.target}, {"name", "blockLen"}, {"formula", "40"}})).empty());
  CHECK(call(l.session, "doc.state", {{"doc", l.target}})["interpart"].empty());
}

TEST_CASE("a part that reads a new value as it opens is modified") {
  Linked l;
  l.setLen("50");
  const std::string targetFile = call(l.session, "doc.save", {{"doc", l.target}, {"file", true}})["content"].get<std::string>();
  REQUIRE(call(l.session, "doc.close", {{"doc", l.target}})["closed"] == true);
  l.setLen("30");
  const auto target = call(l.session, "doc.load", {{"content", targetFile}, {"file", true}})["doc"].get<std::uint32_t>();
  CHECK_THAT(volumeOf(l.session, target), WithinAbs(3000.0, 1e-6));
  CHECK(call(l.session, "doc.state", {{"doc", target}})["saved"] == false);
  CHECK(call(l.session, "doc.close", {{"doc", target}, {"ifSaved", true}})["closed"] == false);

  Json broken = Json::parse(targetFile);
  REQUIRE(broken.contains("interpart"));
  broken["interpart"][0]["value"] = "x";
  CHECK(errorOf(call(l.session, "doc.load", {{"content", broken.dump()}, {"file", true}})) ==
        "a reference to an expression of another part cannot be read: it needs a part, an id, an expression and a value");
}

TEST_CASE("interpart names: case, renamed source, duplicate names, a part of the same name, out of date through the part") {
  Linked l;
  REQUIRE(errorOf(add(l.session, l.target, "upper", "\"source\"::LEN + 1")).empty());
  CHECK(expressionOf(l.session, l.target, "upper")["value"] == 41.0);
  l.setLen("45");
  CHECK(expressionOf(l.session, l.target, "upper")["value"] == 46.0);

  REQUIRE(errorOf(add(l.session, l.target, "twice", "blockLen * 2")).empty());
  REQUIRE(errorOf(call(l.session, "expression.rename", {{"doc", l.source}, {"name", "len"}, {"to", "length"}})).empty());
  CHECK(expressionOf(l.session, l.target, "upper")["formula"] == "\"source\"::length + 1");
  CHECK(expressionOf(l.session, l.target, "upper")["value"] == 46.0);
  CHECK(!expressionOf(l.session, l.target, "twice").contains("outOfDate"));
  call(l.session, "doc.undo", {{"doc", l.source}});
  CHECK(expressionOf(l.session, l.target, "blockLen")["formula"] == "\"source\"::len");
  CHECK(expressionOf(l.session, l.target, "upper")["value"] == 46.0);
  CHECK(!expressionOf(l.session, l.target, "twice").contains("outOfDate"));

  // Renamed, the source is still found by its identity, for a formula edited too.
  call(l.session, "doc.rename", {{"doc", l.source}, {"name", "renamed"}});
  l.setLen("55");
  CHECK(expressionOf(l.session, l.target, "blockLen")["value"] == 55.0);
  REQUIRE(errorOf(call(l.session, "expression.update", {{"doc", l.target}, {"name", "blockLen"}, {"formula", "\"source\"::len + 1"}})).empty());
  CHECK(expressionOf(l.session, l.target, "blockLen")["value"] == 56.0);

  // Another part given the name the source had: the name now reads it.
  const std::uint32_t impostor = newPart(l.session, "source");
  REQUIRE(errorOf(add(l.session, impostor, "len", "99")).empty());
  REQUIRE(errorOf(add(l.session, l.target, "y", "\"source\"::len")).empty());
  CHECK(expressionOf(l.session, l.target, "y")["value"] == 99.0);

  const std::uint32_t twin = newPart(l.session, "source");
  REQUIRE(errorOf(add(l.session, twin, "len", "1")).empty());
  const std::uint32_t third = newPart(l.session, "third");
  CHECK(errorOf(add(l.session, third, "z", "\"source\"::len")) == "two parts loaded are named source: the reference to one of them cannot be read");
}

TEST_CASE("a sketch dimension driven by an expression that reads another part follows it") {
  Linked l;
  const std::uint32_t part = newPart(l.session, "sketched");
  REQUIRE(errorOf(add(l.session, part, "w", "\"source\"::len")).empty());
  Json sketch = support::rectangle(support::datum("XY"), 0.0, 0.0, 40.0, 25.0);
  sketch["constraints"] = {{{"id", 1}, {"type", "horizontal"}, {"refs", {11}}},
                           {{"id", 2}, {"type", "horizontal"}, {"refs", {13}}},
                           {{"id", 3}, {"type", "vertical"}, {"refs", {12}}},
                           {{"id", 4}, {"type", "vertical"}, {"refs", {14}}},
                           {{"id", 5}, {"type", "coincident"}, {"refs", {1, 0}}},
                           {{"id", 6}, {"type", "length"}, {"refs", {11}}, {"value", "w"}},
                           {{"id", 7}, {"type", "length"}, {"refs", {12}}, {"value", 25.0}}};
  REQUIRE(call(l.session, "feature.add", {{"doc", part}, {"type", "sketch"}, {"params", sketch}}).contains("id"));
  REQUIRE(call(l.session, "feature.add", {{"doc", part}, {"type", "extrude"}, {"params", {{"sketch", 1}, {"end", 10.0}}}}).contains("id"));
  CHECK_THAT(volumeOf(l.session, part), WithinAbs(10000.0, 1e-6));
  l.setLen("60");
  CHECK_THAT(volumeOf(l.session, part), WithinAbs(15000.0, 1e-6));
}

TEST_CASE("the assembly state says a part reads another part and is out of date while that part is not loaded") {
  Linked l;
  const auto assembly = newPart(l.session, "assembly");
  addComponent(l.session, assembly, l.target);
  const auto entry = [&] {
    const Json state = call(l.session, "assembly.state", {{"doc", assembly}});
    for (const Json& part : state["parts"]) {
      if (part["doc"] == l.target) {
        return part;
      }
    }
    return Json();
  };
  CHECK(entry()["links"] == 1);
  CHECK(entry()["outOfDate"] == Json::array());
  const std::string sourceFile = call(l.session, "doc.save", {{"doc", l.source}, {"file", true}})["content"].get<std::string>();
  call(l.session, "doc.close", {{"doc", l.source}});
  REQUIRE(entry()["outOfDate"].size() == 1);
  CHECK(entry()["outOfDate"][0] == "part source is not loaded: len keeps the value it had");
  call(l.session, "doc.load", {{"content", sourceFile}, {"file", true}});
  CHECK(entry()["outOfDate"] == Json::array());
}
