// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <numbers>

#include "assembly_support.hpp"

using namespace assembled;
using Catch::Matchers::WithinRel;

namespace {

Json bodiesOf(Session& session, std::uint32_t doc) { return call(session, "doc.state", {{"doc", doc}})["bodies"]; }
std::size_t stepsOf(Session& session, std::uint32_t doc) { return call(session, "doc.steps", {{"doc", doc}})["steps"].get<std::size_t>(); }

// A 40 x 20 x 10 block and, beside it as a body of its own, a cylinder of diameter 10 and height 30.
struct Source {
  Session session{"test"};
  std::uint32_t part = blockPart(session, "source", 40.0, 20.0, 10.0);
  Source() { REQUIRE(call(session, "feature.add", {{"doc", part}, {"type", "cylinder"}, {"params", {{"diameter", 10.0}, {"height", 30.0}}}})["id"] == 2); }
};

const double cylinder = std::numbers::pi * 25.0 * 30.0;
const double cylinderArea = 2.0 * std::numbers::pi * 25.0 + std::numbers::pi * 10.0 * 30.0;

}  // namespace

TEST_CASE("a body copied from one part pastes into another as a body without parameters, in one step of undo") {
  Source s;
  REQUIRE(bodiesOf(s.session, s.part).size() == 2);
  const Json copied = call(s.session, "body.copy", {{"doc", s.part}, {"bodies", Json::array({"2"})}});
  INFO(copied.dump().substr(0, 400));
  REQUIRE(copied["clipboard"]["bodies"].size() == 1);

  const std::uint32_t other = blockPart(s.session, "other", 5.0, 5.0, 5.0);
  const std::size_t steps = stepsOf(s.session, other);
  const Json pasted = call(s.session, "body.paste", {{"doc", other}, {"clipboard", copied["clipboard"]}});
  INFO(pasted.dump());
  REQUIRE(pasted["features"].size() == 1);
  CHECK(stepsOf(s.session, other) == steps + 1);

  const Json state = call(s.session, "doc.state", {{"doc", other}});
  REQUIRE(state["bodies"].size() == 2);
  const Json& body = state["bodies"][1];
  CHECK_THAT(body["stats"]["volume"].get<double>(), WithinRel(cylinder, 1e-6));
  CHECK_THAT(body["stats"]["area"].get<double>(), WithinRel(cylinderArea, 1e-6));
  CHECK(body["stats"]["faces"] == 3);
  CHECK(body["stats"]["edges"] == 3);
  CHECK(body["stats"]["valid"] == true);
  const Json& feature = state["features"].back();
  CHECK(feature["type"] == "importedBody");
  CHECK(feature["id"] == pasted["features"][0]);
  // The source is left as it was.
  CHECK(bodiesOf(s.session, s.part).size() == 2);

  call(s.session, "doc.undo", {{"doc", other}});
  CHECK(bodiesOf(s.session, other).size() == 1);
}

TEST_CASE("bodies pasted into their own part are copies where they stand, and a body that is not there is refused") {
  Source s;
  const Json copied = call(s.session, "body.copy", {{"doc", s.part}});
  REQUIRE(copied["clipboard"]["bodies"].size() == 2);
  const Json pasted = call(s.session, "body.paste", {{"doc", s.part}, {"clipboard", copied["clipboard"]}});
  INFO(pasted.dump());
  REQUIRE(pasted["features"].size() == 2);
  const Json state = call(s.session, "doc.state", {{"doc", s.part}});
  REQUIRE(state["bodies"].size() == 4);
  CHECK_THAT(state["bodies"][2]["stats"]["volume"].get<double>(), WithinRel(40.0 * 20.0 * 10.0, 1e-6));
  CHECK(state["bodies"][2]["stats"]["faces"] == 6);
  CHECK(state["bodies"][2]["stats"]["edges"] == 12);
  CHECK(state["bodies"][2]["stats"]["valid"] == true);
  CHECK_THAT(state["bodies"][3]["stats"]["volume"].get<double>(), WithinRel(cylinder, 1e-6));
  CHECK_THAT(state["stats"]["volume"].get<double>(), WithinRel(2.0 * (40.0 * 20.0 * 10.0 + cylinder), 1e-6));

  CHECK(errorOf(call(s.session, "body.copy", {{"doc", s.part}, {"bodies", Json::array({"9"})}})).find("no such body") != std::string::npos);
  CHECK(!errorOf(call(s.session, "body.paste", {{"doc", s.part}, {"clipboard", {{"bodies", Json::array()}}}})).empty());
}

TEST_CASE("the Geometry Linker links a body of a component into the assembly that is its own work part") {
  Session session{"test"};
  const std::uint32_t plate = blockPart(session, "plate", 40.0, 20.0, 10.0);
  const std::uint32_t assembly = newPart(session, "assembly");
  const std::uint32_t lower = addComponent(session, assembly, plate);
  addComponent(session, assembly, plate, at(0.0, 0.0, 10.0));
  const Json linked = call(session, "feature.add", {{"doc", assembly}, {"type", "waveLink"}, {"params", {{"kind", "body"}, {"source", whole(lower)}, {"associative", true}}}});
  INFO(linked.dump());
  REQUIRE(errorOf(linked).empty());
  const Json bodies = bodiesOf(session, assembly);
  REQUIRE(bodies.size() == 1);
  CHECK_THAT(bodies[0]["stats"]["volume"].get<double>(), WithinRel(40.0 * 20.0 * 10.0, 1e-9));
  CHECK(bodies[0]["stats"]["faces"] == 6);
  CHECK(bodies[0]["stats"]["valid"] == true);
  // A plain link leaves the component shown: it is not a promoted body.
  const Json state = stateOf(session, assembly);
  for (const Json& occurrence : state["occurrences"]) {
    if (occurrence["path"] == ids({lower})) {
      CHECK_FALSE(occurrence["bodies"].empty());
    }
  }
  // The link follows its source.
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", plate}, {"id", 1}, {"params", {{"dx", 40.0}, {"dy", 20.0}, {"dz", 15.0}}}})).empty());
  CHECK_THAT(bodiesOf(session, assembly)[0]["stats"]["volume"].get<double>(), WithinRel(40.0 * 20.0 * 15.0, 1e-9));
}
