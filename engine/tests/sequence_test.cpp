// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <numbers>
#include <stdexcept>
#include <string>
#include <vector>

#include "assembly_support.hpp"
#include "kernel/solid.hpp"
#include "step_parts.hpp"

// Chains of synchronous edits found by the sequence campaign (engine/tools/campaign/seq.mjs) on the
// generated test parts, played through the protocol as the interface adds them: each edit measured,
// and the chain undone, redone, saved and opened again to the same measures.

using namespace assembled;

namespace {

using Catch::Matchers::WithinRel;

std::vector<kernel::Solid> built(const std::string& name) {
  for (const stepparts::Recipe& recipe : stepparts::recipes()) {
    if (recipe.name == name) {
      return recipe.build();
    }
  }
  throw std::invalid_argument("no test part " + name);
}

std::string stepOf(const std::vector<kernel::Solid>& bodies) {
  std::vector<const kernel::Solid*> all;
  all.reserve(bodies.size());
  for (const kernel::Solid& body : bodies) {
    all.push_back(&body);
  }
  return kernel::exportStep(all);
}

std::uint32_t imported(Session& session, const std::string& name) {
  const std::uint32_t doc = call(session, "doc.create")["doc"].get<std::uint32_t>();
  REQUIRE(errorOf(call(session, "doc.importStep", {{"doc", doc}, {"content", stepOf(built(name))}, {"name", name + ".step"}})).empty());
  return doc;
}

struct Measured {
  double volume = 0.0;
  double area = 0.0;
  int faces = 0;
  int edges = 0;
  bool valid = false;
  std::vector<std::string> names;
};

Measured measured(Session& session, std::uint32_t doc) {
  const Json state = call(session, "doc.state", {{"doc", doc}});
  REQUIRE(state.at("bodies").size() == 1);
  const Json& stats = state["bodies"][0]["stats"];
  Measured m{stats["volume"].get<double>(), stats["area"].get<double>(), stats["faces"].get<int>(), stats["edges"].get<int>(), stats["valid"].get<bool>(), {}};
  m.names = call(session, "doc.names", {{"doc", doc}})["faces"].get<std::vector<std::string>>();
  return m;
}

// A refused edit is the error of the call, or of the feature in the state.
std::string featureError(Session& session, std::uint32_t doc, const Json& added) {
  if (!errorOf(added).empty()) {
    return errorOf(added);
  }
  const Json state = call(session, "doc.state", {{"doc", doc}});
  for (const Json& feature : state.at("features")) {
    if (feature.at("id") == added.at("id")) {
      return feature.value("error", "");
    }
  }
  FAIL("no feature " << added.dump());
  return {};
}

void same(const Measured& want, const Measured& got) {
  CHECK(got.valid == want.valid);
  CHECK(got.faces == want.faces);
  CHECK(got.edges == want.edges);
  CHECK_THAT(got.volume, WithinRel(want.volume, 1e-9));
  CHECK_THAT(got.area, WithinRel(want.area, 1e-9));
  CHECK(got.names == want.names);
}

}  // namespace

TEST_CASE("Nine edits on a chamfered block are undone, redone and reopened to the same part", "[sequence]") {
  Session session("test");
  const std::uint32_t doc = imported(session, "blend-chamfer-block");
  const std::vector<Json> chain = {
      {{"type", "offsetRegion"}, {"params", {{"faces", {"imported:1#25"}}, {"distance", 1.0}}}},
      {{"type", "offsetRegion"}, {"params", {{"faces", {"imported:1#25"}}, {"distance", -1.0}}}},
      {{"type", "deleteFace"}, {"params", {{"faces", {"imported:1#25"}}}}},
      {{"type", "deleteFace"}, {"params", {{"faces", {"imported:1#5"}}}}},
      {{"type", "moveFace"},
       {"params", {{"faces", {"imported:1#2"}}, {"motion", {{"type", "angle"}, {"axis", {{"type", "vector"}, {"point", {4.4408920985e-16, 3.0, 37.0}}, {"direction", {-2.61228946971e-17, 0.0, -1.0}}}}, {"angle", 2.0}}}}}},
      {{"type", "offsetRegion"}, {"params", {{"faces", {"imported:1#19"}}, {"distance", 0.5}}}},
      {{"type", "offsetRegion"}, {"params", {{"faces", {"imported:1#9"}}, {"distance", 1.0}}}},
      {{"type", "deleteFace"}, {"params", {{"faces", {"imported:1#7"}}}}},
      {{"type", "deleteFace"}, {"params", {{"faces", {"imported:1#12"}}}}},
  };
  std::vector<Measured> states{measured(session, doc)};
  for (const Json& edit : chain) {
    INFO(edit.dump());
    const Json added = call(session, "feature.add", {{"doc", doc}, {"type", edit["type"]}, {"params", edit["params"]}});
    REQUIRE(errorOf(added).empty());
    states.push_back(measured(session, doc));
    REQUIRE(states.back().valid);
    REQUIRE(states.back().volume > 0.0);
  }
  for (std::size_t i = chain.size(); i >= 1; --i) {
    INFO("undo to " << i - 1);
    REQUIRE(errorOf(call(session, "doc.undo", {{"doc", doc}})).empty());
    same(states[i - 1], measured(session, doc));
  }
  for (std::size_t i = 1; i <= chain.size(); ++i) {
    INFO("redo to " << i);
    REQUIRE(errorOf(call(session, "doc.redo", {{"doc", doc}})).empty());
    same(states[i], measured(session, doc));
  }
  const Json saved = call(session, "doc.save", {{"doc", doc}});
  REQUIRE(errorOf(saved).empty());
  Session other("test");
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  same(states.back(), measured(other, opened["doc"].get<std::uint32_t>()));
}

// The loft narrows to a circle of radius 10 at z = 100: its top offset down by 1 takes away the loft
// above z = 99, at least the top's area. Seen at 0.36 of it.
TEST_CASE("The top of a loft offset inwards takes away the slab above the new plane", "[sequence]") {
  Session session("test");
  const std::uint32_t doc = imported(session, "free-loft");
  const double top = call(session, "measure.area", {{"doc", doc}, {"entity", {{"type", "face"}, {"name", "imported:1#3"}}}})["area"].get<double>();
  REQUIRE_THAT(top, WithinRel(std::numbers::pi * 100.0, 1e-6));
  const std::vector<kernel::Solid> loft = built("free-loft");
  const double slab = loft[0].intersected(kernel::Solid::box({-50.0, -50.0, 99.0}, 100.0, 100.0, 2.0, "slab")).volume();
  const Measured before = measured(session, doc);
  const Json added = call(session, "feature.add", {{"doc", doc}, {"type", "offsetRegion"}, {"params", {{"faces", {"imported:1#3"}}, {"distance", -1.0}}}});
  REQUIRE(featureError(session, doc, added).empty());
  const Measured after = measured(session, doc);
  CHECK(after.valid);
  CHECK(after.faces == before.faces);
  CHECK(after.edges == before.edges);
  std::vector<std::string> namesBefore = before.names;
  std::vector<std::string> namesAfter = after.names;
  std::sort(namesBefore.begin(), namesBefore.end());
  std::sort(namesAfter.begin(), namesAfter.end());
  CHECK(namesAfter == namesBefore);
  CHECK_THAT(before.volume - after.volume, WithinRel(slab, 1e-3));
}

// Seen refused with the geometry library's own message (NCollection_DataMap::Find) in place of the
// reason: a refusal names the faces and the cause, never a class of the library.
TEST_CASE("A shoulder of a turned part offset inwards is offset or refused for a reason", "[sequence]") {
  Session session("test");
  const std::uint32_t doc = imported(session, "turn-tiny-shoulders");
  const Measured before = measured(session, doc);
  const Json added = call(session, "feature.add", {{"doc", doc}, {"type", "offsetRegion"}, {"params", {{"faces", {"imported:1#9"}}, {"distance", -0.5}}}});
  const std::string refused = featureError(session, doc, added);
  INFO(refused);
  CHECK(refused.find("NCollection") == std::string::npos);
  CHECK(refused.find("::") == std::string::npos);
  if (refused.empty()) {
    const Measured after = measured(session, doc);
    CHECK(after.valid);
    CHECK(after.volume < before.volume);
  }
}

// The floor of a box shelled to 0.5 mm, turned by 2 degrees about its edge, lies 0.5 mm above the
// outside there: lowered by 1 mm along its normal it would come out through the bottom. Seen
// accepted as a solid crossing itself, with the volume of a move through material.
TEST_CASE("A floor lowered through the bottom of a thin shell is refused and the part kept", "[sequence]") {
  Session session("test");
  const std::uint32_t doc = imported(session, "thin-shell-0.5");
  const Json turn = {{"faces", {"imported:1#14"}},
                     {"motion", {{"type", "angle"}, {"axis", {{"type", "vector"}, {"point", {92.0, 0.5, 0.5}}, {"direction", {1.0, 0.0, 0.0}}}}, {"angle", 2.0}}}};
  REQUIRE(featureError(session, doc, call(session, "feature.add", {{"doc", doc}, {"type", "moveFace"}, {"params", turn}})).empty());
  const Measured turned = measured(session, doc);
  REQUIRE(turned.valid);
  const Json lower = {{"faces", {"imported:1#14"}},
                      {"motion", {{"type", "distance"}, {"direction", {0.0, -0.0348994950722, 0.999390827076}}, {"distance", -1.0}}}};
  const Json throughBottom = call(session, "feature.add", {{"doc", doc}, {"type", "moveFace"}, {"params", lower}});
  const std::string refused = featureError(session, doc, throughBottom);
  INFO(refused);
  CHECK(refused.find("pass through the body") != std::string::npos);
  if (errorOf(throughBottom).empty()) {
    REQUIRE(errorOf(call(session, "doc.undo", {{"doc", doc}})).empty());
  }
  same(turned, measured(session, doc));
  // Lowered by a quarter of a millimetre the floor stays in the wall: the floor's area times the distance.
  const Json less = {{"faces", {"imported:1#14"}},
                     {"motion", {{"type", "distance"}, {"direction", {0.0, -0.0348994950722, 0.999390827076}}, {"distance", -0.25}}}};
  const double floor = call(session, "measure.area", {{"doc", doc}, {"entity", {{"type", "face"}, {"name", "imported:1#14"}}}})["area"].get<double>();
  REQUIRE(featureError(session, doc, call(session, "feature.add", {{"doc", doc}, {"type", "moveFace"}, {"params", less}})).empty());
  const Measured lowered = measured(session, doc);
  CHECK(lowered.valid);
  CHECK(lowered.faces == turned.faces);
  CHECK_THAT(turned.volume - lowered.volume, WithinRel(0.25 * floor, 1e-3));
}
