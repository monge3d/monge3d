// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <numbers>

#include "modeling_support.hpp"

using namespace support;

namespace {

constexpr double radius = 6.0;
constexpr double length = 30.0;

// A box with a round boss on its top: not the block it replaces, so that a measure tells which stands.
std::string frozenStep() {
  const kernel::Solid box = kernel::Solid::box(10.0, 20.0, 30.0);
  const kernel::Solid boss = kernel::Solid::cylinder({5.0, 10.0, 30.0}, {0.0, 0.0, 1.0}, radius / 2.0, 10.0, "boss");
  return box.united(boss).toStep();
}

const double frozenVolume = 10.0 * 20.0 * 30.0 + std::numbers::pi * (radius / 2.0) * (radius / 2.0) * 10.0;
const double frozenArea = 2.0 * (10.0 * 20.0 + 10.0 * 30.0 + 20.0 * 30.0) + 2.0 * std::numbers::pi * (radius / 2.0) * 10.0;

std::string topFace(const Document& document, const std::string& body) {
  const kernel::Solid& solid = bodyOf(document, body);
  for (const auto& name : solid.faceNames()) {
    const auto frame = solid.planarFaceFrame(solid.faceByName(name).value_or(0));
    if (frame && frame->normal[2] > 0.999 && std::abs(frame->origin[2] - 40.0) < 1e-6) {
      return name;
    }
  }
  FAIL("no top face on the boss");
  return "";
}

}  // namespace

TEST_CASE("a frozen body replaces the body with its stored shape, saved, undone, referred to and kept over upstream changes") {
  Document document = block();
  REQUIRE(document.bodies().size() == 1);
  const std::uint32_t frozen = document.add("frozenBody", {{"format", "step"}, {"content", frozenStep()}});

  REQUIRE(document.bodies().size() == 1);
  const std::string body = document.bodies().front().name;
  CHECK(body == std::to_string(frozen));
  const kernel::ShapeStats stats = bodyOf(document, body).stats();
  CHECK_THAT(stats.volume, WithinRel(frozenVolume, 1e-9));
  CHECK_THAT(stats.area, WithinRel(frozenArea, 1e-9));
  CHECK(stats.faces == 8);
  CHECK(stats.edges == 15);
  CHECK(stats.valid);
  CHECK(infoOf(document, frozen)["replaced"] == Json::array({"2"}));
  CHECK_FALSE(infoOf(document, frozen).contains("upstreamChanged"));
  checkSound(document);

  SECTION("its faces are named after it and a later feature refers to them") {
    const std::string top = topFace(document, body);
    CHECK(top.starts_with("frozen:" + std::to_string(frozen) + "#"));
    const std::uint32_t moved = document.add("moveFace", {{"faces", {top}}, {"motion", {{"type", "deltaXyz"}, {"translation", {0.0, 0.0, 5.0}}}}});
    CHECK(errorOf(document, moved).empty());
    CHECK_THAT(volume(document, body), WithinRel(frozenVolume + std::numbers::pi * (radius / 2.0) * (radius / 2.0) * 5.0, 1e-9));
    CHECK(bodyOf(document, body).stats().faces == 8);
    checkSound(document);

    SECTION("an upstream change keeps its shape, is flagged, and the later feature still builds") {
      document.update(2, {{"sketch", 1}, {"end", height * 2.0}});
      CHECK(infoOf(document, frozen)["upstreamChanged"] == true);
      CHECK(errorOf(document, moved).empty());
      CHECK_THAT(volume(document, body), WithinRel(frozenVolume + std::numbers::pi * (radius / 2.0) * (radius / 2.0) * 5.0, 1e-9));
      document.update(2, {{"sketch", 1}, {"end", height}});
      CHECK_FALSE(infoOf(document, frozen).contains("upstreamChanged"));
    }
  }

  SECTION("save and reopen keep the shape, its basis and its flag") {
    document.update(2, {{"sketch", 1}, {"end", height * 2.0}});
    const Document opened = Document::load(document.save());
    CHECK(opened.loadProblems().empty());
    REQUIRE(opened.bodies().size() == 1);
    const kernel::ShapeStats again = bodyOf(opened, body).stats();
    CHECK_THAT(again.volume, WithinRel(frozenVolume, 1e-9));
    CHECK_THAT(again.area, WithinRel(frozenArea, 1e-9));
    CHECK(again.faces == 8);
    CHECK(again.edges == 15);
    CHECK(infoOf(opened, frozen)["upstreamChanged"] == true);
  }

  SECTION("undo gives the block back; suppressed, the block stands again") {
    document.undo();
    REQUIRE(document.bodies().size() == 1);
    CHECK_THAT(volume(document), WithinRel(width * depth * height, 1e-9));
    document.redo();
    CHECK_THAT(volume(document), WithinRel(frozenVolume, 1e-9));
    document.setSuppressed(frozen, true);
    CHECK_THAT(volume(document), WithinRel(width * depth * height, 1e-9));
  }

  SECTION("placeholders are added several at once, named and suppressed, in one step") {
    const std::size_t before = document.features().size();
    const auto held = document.add("placeholder", std::vector<Json>{Json{{"source", "BLEND"}}, Json{{"source", "CHAMFER"}}}, {"BLEND", "CHAMFER"}, true);
    REQUIRE(held.size() == 2);
    REQUIRE(document.features().size() == before + 2);
    CHECK(document.features().back().name == "CHAMFER");
    CHECK(document.features().back().suppressed);
    CHECK(errorOf(document, held.front()).empty());
    CHECK_THAT(volume(document), WithinRel(frozenVolume, 1e-9));
    CHECK(bodyOf(document, body).stats().faces == 8);
    CHECK(bodyOf(document, body).stats().edges == 15);
    document.undo();
    CHECK(document.features().size() == before);
  }

  SECTION("placeholders after it build nothing, suppressed or not") {
    const std::uint32_t held = document.add("placeholder", {{"source", "SYMBOLIC_THREAD"}});
    document.setSuppressed(held, true);
    CHECK(errorOf(document, held).empty());
    CHECK_THAT(volume(document), WithinRel(frozenVolume, 1e-9));
    document.setSuppressed(held, false);
    CHECK(errorOf(document, held).empty());
    CHECK(bodyOf(document, body).stats().faces == 8);
    CHECK_FALSE(refusal([&] { document.add("placeholder", Json::object()); }).empty());
  }
}

TEST_CASE("a frozen body of sheets keeps each sheet of the file apart, beside its solids") {
  // The six faces of the block, each a sheet: together they close, and must not be sewn into a second solid.
  Document source = block();
  const std::vector<std::string> faces = bodyOf(source, "2").faceNames();
  REQUIRE(faces.size() == 6);
  for (const std::string& face : faces) {
    source.add("extractBody", {{"body", "2"}, {"type", "face"}, {"faces", {face}}});
  }
  std::vector<const kernel::Solid*> shapes;
  for (const auto& body : source.bodies()) {
    shapes.push_back(&body.solid);
  }
  REQUIRE(shapes.size() == 7);
  const std::string content = kernel::exportStep(shapes);
  const double area = 2.0 * (width * depth + width * height + depth * height);

  Document document = block();
  const std::uint32_t frozen = document.add("frozenBody", {{"content", content}, {"sheets", true}});
  REQUIRE(document.bodies().size() == 7);
  CHECK(infoOf(document, frozen)["replaced"] == Json::array({"2"}));
  int solids = 0;
  double sheetArea = 0.0;
  for (const auto& body : document.bodies()) {
    const kernel::ShapeStats stats = body.solid.stats();
    CHECK(stats.valid);
    if (!body.solid.sheet()) {
      ++solids;
      CHECK_THAT(stats.volume, WithinRel(width * depth * height, 1e-9));
      CHECK(stats.faces == 6);
      CHECK(stats.edges == 12);
      continue;
    }
    CHECK(stats.faces == 1);
    CHECK(stats.edges == 4);
    sheetArea += stats.area;
  }
  CHECK(solids == 1);
  CHECK_THAT(sheetArea, WithinRel(area, 1e-9));
  checkSound(document);

  SECTION("saved and reopened, the sheets stay apart") {
    const Document opened = Document::load(document.save());
    CHECK(opened.loadProblems().empty());
    CHECK(opened.bodies().size() == 7);
    CHECK(std::count_if(opened.bodies().begin(), opened.bodies().end(), [](const auto& body) { return body.solid.sheet(); }) == 6);
  }

  SECTION("a file of sheets alone is refused unless sheets are asked for") {
    const std::vector<const kernel::Solid*> two{shapes[1], shapes[2]};
    const std::string open = kernel::exportStep(two);
    Document plain;
    CHECK(contains(refusal([&] { plain.add("frozenBody", {{"content", open}}); }), "no solid"));
    plain.add("frozenBody", {{"content", open}, {"sheets", true}});
    REQUIRE(plain.bodies().size() == 2);
    CHECK(plain.bodies()[0].solid.sheet());
    CHECK(plain.bodies()[1].solid.sheet());
    CHECK(plain.bodies()[0].solid.stats().faces == 1);
  }
}

TEST_CASE("a frozen body on an empty part stands alone") {
  Document document;
  const std::uint32_t frozen = document.add("frozenBody", {{"content", frozenStep()}});
  REQUIRE(document.bodies().size() == 1);
  CHECK_THAT(volume(document), WithinRel(frozenVolume, 1e-9));
  CHECK(infoOf(document, frozen)["replaced"].empty());
  CHECK_FALSE(refusal([&] { document.add("frozenBody", {{"content", "not a STEP text"}}); }).empty());
}
