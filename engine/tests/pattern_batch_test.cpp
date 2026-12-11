// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <functional>
#include <map>
#include <string>
#include <vector>

#include "kernel/solid.hpp"
#include "stage_timing.hpp"
#include "wireframe_support.hpp"

using namespace support;

namespace {

const char* const top = "extrude:2:end";
const double blockArea = 2.0 * (width * depth + width * height + depth * height);

struct Built {
  kernel::ShapeStats stats;
  std::vector<std::string> names;
  std::map<std::string, std::array<double, 3>> centres;
  int atOnce = 0;
  int oneByOne = 0;
  double ms = 0.0;
};

// Puts back the way copies are applied and the timing target, whatever a build throws.
class Mode {
 public:
  explicit Mode(bool atOnce) : was_(kernel::setCombinedAtOnce(atOnce)) {
    timing::setTarget((std::filesystem::temp_directory_path() / "monge3d-pattern-batch.log").string());
  }
  Mode(const Mode&) = delete;
  Mode& operator=(const Mode&) = delete;
  ~Mode() {
    timing::setTarget("");
    kernel::setCombinedAtOnce(was_);
  }

 private:
  bool was_;
};

using After = std::function<void(Document&)>;

// The part `before` gives with `pattern` added, its copies applied at once or one after the
// other, then `after`, which is built the same way.
Built built(const std::function<Document()>& before, const Json& pattern, bool atOnce, const After& after) {
  Document document = before();
  const Mode mode(atOnce);
  const auto stagesBefore = timing::snapshot();
  const auto start = std::chrono::steady_clock::now();
  document.add("pattern", pattern);
  const auto end = std::chrono::steady_clock::now();
  const auto stagesAfter = timing::snapshot();
  if (after) {
    after(document);
  }
  const auto count = [&](const char* stage) {
    const auto at = [&](const auto& stages) { return stages.contains(stage) ? stages.at(stage).second : 0; };
    return at(stagesAfter) - at(stagesBefore);
  };
  const kernel::Solid& solid = *document.solid();
  Built result{solid.stats(), solid.faceNames(), {}, count("feature.patternBooleanAtOnce"), count("feature.patternBoolean"),
               std::chrono::duration<double, std::milli>(end - start).count()};
  for (std::size_t k = 0; k < result.names.size(); ++k) {
    result.centres[result.names[k]] = solid.faceCentroid(static_cast<std::uint32_t>(k + 1));
  }
  std::sort(result.names.begin(), result.names.end());
  checkSound(document);
  return result;
}

std::string reportPath(const char* name) {
  const std::string logs = "/work/.logs/";
  return (std::ifstream(logs + "engine-tests.log").good() ? logs : std::string()) + name;
}

void logTiming(const std::string& line) {
  std::ofstream(reportPath("pattern-timing.txt"), std::ios::app) << line << " (sanitizers, no optimisation)\n";
}

// A face that is a piece of a face cut by several copies: named by its neighbours.
bool piece(const std::string& name) { return name.find(";(") != std::string::npos || name.find('#') != std::string::npos; }

// Each face named once, none untracked.
void checkNamed(const Built& made) {
  CHECK(std::adjacent_find(made.names.begin(), made.names.end()) == made.names.end());
  CHECK(std::none_of(made.names.begin(), made.names.end(),
                     [](const std::string& name) { return name.find("untracked") != std::string::npos; }));
}

// The pattern built both ways: the same solid, each name on a face at the same place, and how
// many booleans each took. With `touching`, the copies cut faces of one another in pieces, and
// only the whole faces must bear the names of one by one.
Built compared(const char* what, const std::function<Document()>& before, const Json& pattern, const After& after = {},
               bool touching = false) {
  const Built alone = built(before, pattern, false, after);
  const Built together = built(before, pattern, true, after);
  logTiming(std::string(what) + " | one by one " + std::to_string(alone.ms) + " ms | at once " + std::to_string(together.ms) + " ms");
  CHECK(together.stats.valid == alone.stats.valid);
  CHECK_THAT(together.stats.volume, WithinRel(alone.stats.volume, 1e-9));
  CHECK_THAT(together.stats.area, WithinRel(alone.stats.area, 1e-9));
  CHECK(together.stats.faces == alone.stats.faces);
  CHECK(together.stats.edges == alone.stats.edges);
  if (!touching) {
    CHECK(together.names == alone.names);
  }
  checkNamed(alone);
  checkNamed(together);
  for (const auto& [name, centre] : alone.centres) {
    if (touching && piece(name)) {
      continue;
    }
    INFO(name);
    REQUIRE(together.centres.contains(name));
    checkPoint(together.centres.at(name), centre, 1e-7);
  }
  CHECK(together.stats.faces == alone.stats.faces);
  CHECK(together.stats.edges == alone.stats.edges);
  CHECK_THAT(together.stats.volume, WithinRel(alone.stats.volume, 1e-9));
  CHECK_THAT(together.stats.area, WithinRel(alone.stats.area, 1e-9));
  CHECK(alone.atOnce >= 1);
  return together;
}

Document drilledAt(double x, double y, double diameter) {
  Document document = block();
  document.add("sketch", points(faceRef(top), {{x, y}}));
  document.add("hole", {{"sketch", 3}, {"diameter", diameter}, {"depthLimit", "throughBody"}});
  return document;
}

Document bossedAt(double x, double y, double diameter = 2.0) {
  Document document = block();
  document.add("boss", {{"face", faceRef(top)}, {"point", at(x, y, height)}, {"diameter", diameter}, {"height", 3.0}});
  return document;
}

Json grid(std::uint32_t feature, int count = 8, double pitchX = 4.5, double pitchY = 2.8) {
  return {{"features", {feature}},
          {"layout", "linear"},
          {"direction1", {{"direction", axisDatum("X")}, {"count", count}, {"pitch", pitchX}}},
          {"direction2", {{"direction", axisDatum("Y")}, {"count", count}, {"pitch", pitchY}}}};
}

// An n by n grid of bosses of diameter 1, 3 high, 0.8 apart: each overlaps its four neighbours
// by a lens and none its diagonal ones (0.8 * sqrt(2) > 1), leaving a gap between every four.
struct TouchingBosses {
  int n;
  double radius = 0.5;
  double half = std::acos(0.4 / 0.5);
  double lens = 2.0 * (radius * radius * half - 0.4 * std::sqrt(radius * radius - 0.16));
  double pairs() const { return 2.0 * n * (n - 1); }
  double volume() const { return blockVolume + 3.0 * (n * n * pi * radius * radius - pairs() * lens); }
  double area() const { return blockArea + 3.0 * (n * n * 2.0 * pi * radius - pairs() * 4.0 * half * radius); }
  // The block's faces, the floor of each gap, one top for all the bosses, and the walls: each
  // boss wall is cut in as many arcs as it has neighbours.
  int faces() const {
    const int m = n;
    return 6 + (m - 1) * (m - 1) + 1 + 4 * 2 + 4 * (m - 2) * 3 + (m - 2) * (m - 2) * 4;
  }
};

void checkTouching(const Built& made, const TouchingBosses& expected) {
  CHECK(made.stats.valid);
  CHECK_THAT(made.stats.volume, WithinRel(expected.volume(), 1e-9));
  CHECK_THAT(made.stats.area, WithinRel(expected.area(), 1e-9));
  CHECK(made.stats.faces == expected.faces());
}

}  // namespace

TEST_CASE("an 8 by 8 pattern of holes is cut in one boolean, its faces named as one by one") {
  const auto one = drilledAt(3.0, 3.0, 2.0).solid()->stats();
  const Built holes = compared("8x8 holes", [] { return drilledAt(3.0, 3.0, 2.0); }, grid(4));
  CHECK(holes.oneByOne == 0);
  CHECK(holes.atOnce >= 1);
  CHECK(holes.stats.valid);
  CHECK_THAT(holes.stats.volume, WithinRel(blockVolume - 64.0 * pi * height, 1e-9));
  CHECK_THAT(holes.stats.area, WithinRel(blockArea + 64.0 * (2.0 * pi * height - 2.0 * pi), 1e-9));
  CHECK(holes.stats.faces == 70);
  CHECK(one.faces == 7);
  CHECK(holes.stats.edges == 12 + 64 * (one.edges - 12));
  CHECK(std::find(holes.names.begin(), holes.names.end(), "pattern:5:7,7:hole:4:1:wall") != holes.names.end());
}

TEST_CASE("an 8 by 8 pattern of bosses is united in one boolean, its faces named as one by one") {
  const auto one = bossedAt(3.0, 3.0).solid()->stats();
  const Built bosses = compared("8x8 bosses", [] { return bossedAt(3.0, 3.0); }, grid(3));
  CHECK(bosses.oneByOne == 0);
  CHECK(bosses.stats.valid);
  CHECK_THAT(bosses.stats.volume, WithinRel(blockVolume + 64.0 * pi * 3.0, 1e-9));
  CHECK_THAT(bosses.stats.area, WithinRel(blockArea + 64.0 * 2.0 * pi * 3.0, 1e-9));
  CHECK(bosses.stats.faces == 134);
  CHECK(one.faces == 8);
  CHECK(bosses.stats.edges == 12 + 64 * (one.edges - 12));
  CHECK(std::find(bosses.names.begin(), bosses.names.end(), "pattern:4:7,7:boss:3:end") != bosses.names.end());
}

TEST_CASE("a circular pattern of holes is cut in one boolean") {
  const Json middle = {{"type", "vector"}, {"point", {20.0, 12.5, 0.0}}, {"direction", {0.0, 0.0, 1.0}}};
  const Json circular = {{"features", {4}}, {"layout", "circular"}, {"axis", middle}, {"angular", {{"count", 8}, {"pitch", 45.0}}}};
  const auto one = drilledAt(28.0, 12.5, 2.0).solid()->stats();
  const Built ring = compared("circular 8 holes", [] { return drilledAt(28.0, 12.5, 2.0); }, circular);
  CHECK(ring.oneByOne == 0);
  CHECK(ring.stats.valid);
  CHECK_THAT(ring.stats.volume, WithinRel(blockVolume - 8.0 * pi * height, 1e-9));
  CHECK_THAT(ring.stats.area, WithinRel(blockArea + 8.0 * (2.0 * pi * height - 2.0 * pi), 1e-9));
  CHECK(ring.stats.faces == 14);
  CHECK(ring.stats.edges == 12 + 8 * (one.edges - 12));
}

TEST_CASE("instances that cut into one another are cut in one boolean") {
  const Json row = {{"features", {4}}, {"layout", "linear"}, {"direction1", {{"direction", axisDatum("X")}, {"count", 4}, {"pitch", 3.0}}}};
  const Built overlapping = compared("overlapping holes", [] { return drilledAt(5.0, 12.5, 4.0); }, row, {}, true);
  CHECK(overlapping.oneByOne == 0);
  CHECK(overlapping.atOnce == 1);
  CHECK(overlapping.stats.valid);
  // Four discs of radius 2 whose centres are 3 apart: each neighbour takes a lens.
  const double half = std::acos(0.75);
  const double lens = 8.0 * half - 1.5 * std::sqrt(7.0);
  const double section = 16.0 * pi - 3.0 * lens;
  const double perimeter = 16.0 * pi - 24.0 * half;
  CHECK_THAT(overlapping.stats.volume, WithinRel(blockVolume - section * height, 1e-9));
  CHECK_THAT(overlapping.stats.area, WithinRel(blockArea - 2.0 * section + perimeter * height, 1e-9));
  // The block's six faces and the six arcs of wall left: one at each end, two between.
  CHECK(overlapping.stats.faces == 12);
}

// The copies run off the side x = width, the last one more off the body than on it.
TEST_CASE("instances that cut into one another across the edge of the body are cut in one boolean") {
  const Json row = {{"features", {4}}, {"layout", "linear"}, {"direction1", {{"direction", axisDatum("X")}, {"count", 3}, {"pitch", 2.5}}}};
  const Built across = compared("overlapping holes off the side", [] { return drilledAt(width - 4.0, 12.5, 4.0); }, row, {}, true);
  CHECK(across.oneByOne == 0);
  CHECK(across.atOnce == 1);
  CHECK(across.stats.valid);
  // Discs of radius 2 centred 4, 1.5 and -1 before the side: the segment of a disc beyond a chord
  // at d from its centre is 4 acos(d / 2) - d sqrt(4 - d^2), and a lens of two discs 2.5 apart is
  // two segments at 1.25.
  const auto segment = [](double d) { return 4.0 * std::acos(d / 2.0) - d * std::sqrt(4.0 - d * d); };
  const double section = 8.0 * pi + segment(1.0) - 4.0 * segment(1.25);
  CHECK_THAT(across.stats.volume, WithinRel(blockVolume - section * height, 1e-9));
}

// A circular pattern past a full turn puts its eighth and ninth copies on the original and the first: one by
// one leaves them out, and so do the copies at once, by falling back.
TEST_CASE("a copy lying on an earlier copy is left out naming it, whichever way the copies go") {
  const Json middle = {{"type", "vector"}, {"point", {20.0, 12.5, 0.0}}, {"direction", {0.0, 0.0, 1.0}}};
  const Json circular = {{"features", {4}}, {"layout", "circular"}, {"axis", middle}, {"angular", {{"count", 10}, {"pitch", 45.0}}}};
  std::vector<Json> failures;
  std::vector<double> volumes;
  for (const bool atOnce : {false, true}) {
    Document document = drilledAt(28.0, 12.5, 2.0);
    const Mode mode(atOnce);
    document.add("pattern", circular);
    failures.push_back(infoOf(document, 5)["failed"]);
    volumes.push_back(document.solid()->stats().volume);
    CHECK(document.solid()->stats().valid);
  }
  REQUIRE(failures.front().is_array());
  CHECK_FALSE(failures.front().empty());
  CHECK(contains(failures.front()[0]["reason"].get<std::string>(), "cannot be built"));
  CHECK(failures.back() == failures.front());
  CHECK_THAT(volumes.back(), WithinRel(volumes.front(), 1e-9));
  CHECK_THAT(volumes.front(), WithinRel(blockVolume - 8.0 * pi * height, 1e-9));
}

TEST_CASE("an edge blend on an instance of an 8 by 8 pattern finds its edge whichever way the copies went") {
  const auto blended = [](Document& document) {
    const std::string rim = edgeBetween(document, "pattern:4:3,5:boss:3:end", "pattern:4:3,5:boss:3:wall");
    document.add("edgeBlend", {{"edges", {rim}}, {"radius", 0.3}});
  };
  const Built bosses = compared("8x8 bosses, a blend on one", [] { return bossedAt(3.0, 3.0); }, grid(3), blended);
  CHECK(bosses.stats.valid);
  CHECK(bosses.stats.faces == 135);
  CHECK(bosses.stats.volume < blockVolume + 64.0 * pi * 3.0);
  CHECK(bosses.stats.volume > blockVolume + 63.5 * pi * 3.0);
}

TEST_CASE("an instance off the body is left out and reported, the others made, whichever way the copies go") {
  const Json row = {{"features", {4}}, {"layout", "linear"}, {"direction1", {{"direction", axisDatum("X")}, {"count", 3}, {"pitch", 20.0}}}};
  for (const bool atOnce : {false, true}) {
    Document document = drilledAt(3.0, 3.0, 2.0);
    const Mode mode(atOnce);
    document.add("pattern", row);
    const Json failed = infoOf(document, 5)["failed"];
    REQUIRE(failed.size() == 1);
    CHECK(failed[0]["instance"] == "2,0");
    CHECK(failed[0]["feature"] == 4);
    CHECK(contains(failed[0]["reason"].get<std::string>(), "instance (2,0) cannot be built"));
    const auto stats = document.solid()->stats();
    CHECK(stats.valid);
    CHECK_THAT(stats.volume, WithinRel(blockVolume - 2.0 * pi * height, 1e-9));
    CHECK(stats.faces == 6 + 2);
    CHECK(stats.edges == 12 + 2 * 3);
    // The drilling of the instance left out goes with it.
    CHECK(document.bodies().front().drills.size() == 2);
  }
  // Every instance off the body: the pattern would add nothing, and is refused.
  Document document = drilledAt(3.0, 3.0, 2.0);
  CHECK(contains(refusal([&] { document.add("pattern", {{"features", {4}}, {"layout", "linear"},
                                                         {"direction1", {{"direction", axisDatum("X")}, {"count", 2}, {"pitch", 60.0}}}}); }),
                 "instance (1,0) cannot be built"));
}

TEST_CASE("an 8 by 8 pattern of bosses that overlap is united in one boolean") {
  const Built bosses = compared("8x8 overlapping bosses", [] { return bossedAt(3.0, 3.0, 1.0); }, grid(3, 8, 0.8, 0.8), {}, true);
  CHECK(bosses.oneByOne == 0);
  CHECK(bosses.atOnce == 1);
  checkTouching(bosses, TouchingBosses{8});
  CHECK(std::find(bosses.names.begin(), bosses.names.end(), "boss:3:end") != bosses.names.end());
}

// Through holes that overlap in both directions would leave a pillar apart between every four,
// or nothing of the walls inside: the rows overlap, the columns stand apart.
TEST_CASE("an 8 by 8 pattern of holes that overlap is cut in one boolean") {
  const Built holes = compared("8x8 overlapping holes", [] { return drilledAt(3.0, 3.0, 1.0); }, grid(4, 8, 0.8, 1.5), {}, true);
  CHECK(holes.oneByOne == 0);
  CHECK(holes.atOnce == 1);
  CHECK(holes.stats.valid);
  const TouchingBosses lenses{8};
  const double section = 64.0 * pi * 0.25 - 56.0 * lenses.lens;
  CHECK_THAT(holes.stats.volume, WithinRel(blockVolume - section * height, 1e-9));
}

TEST_CASE("a 20 by 20 pattern of bosses that overlap is united in one boolean") {
  const Built bosses = built([] { return bossedAt(3.0, 3.0, 1.0); }, grid(3, 20, 0.8, 0.8), true, {});
  logTiming("20x20 overlapping bosses | at once " + std::to_string(bosses.ms) + " ms");
  CHECK(bosses.oneByOne == 0);
  CHECK(bosses.atOnce == 1);
  checkTouching(bosses, TouchingBosses{20});
  checkNamed(bosses);
}

namespace {

// A hole feature at `columns` by `rows` points spread over the top.
Built drilledGrid(int columns, int rows, double diameter, bool atOnce) {
  std::vector<std::array<double, 2>> places;
  for (int row = 0; row < rows; ++row) {
    for (int column = 0; column < columns; ++column) {
      places.push_back({width * (column + 0.5) / columns, depth * (row + 0.5) / rows});
    }
  }
  Document document = block();
  document.add("sketch", points(faceRef(top), places));
  const Mode mode(atOnce);
  const auto stagesBefore = timing::snapshot();
  const auto start = std::chrono::steady_clock::now();
  document.add("hole", {{"sketch", 3}, {"diameter", diameter}, {"depthLimit", "throughBody"}});
  const auto end = std::chrono::steady_clock::now();
  const auto stagesAfter = timing::snapshot();
  const auto count = [&](const char* stage) {
    const auto at = [&](const auto& stages) { return stages.contains(stage) ? stages.at(stage).second : 0; };
    return at(stagesAfter) - at(stagesBefore);
  };
  const kernel::Solid& solid = *document.solid();
  Built result{solid.stats(), solid.faceNames(), {}, count("feature.booleanAtOnce"), count("feature.booleanOneByOne"),
               std::chrono::duration<double, std::milli>(end - start).count()};
  for (std::size_t k = 0; k < result.names.size(); ++k) {
    result.centres[result.names[k]] = solid.faceCentroid(static_cast<std::uint32_t>(k + 1));
  }
  std::sort(result.names.begin(), result.names.end());
  checkSound(document);
  return result;
}

void checkDrilled(const Built& made, int holes, double diameter) {
  const double r = diameter / 2.0;
  CHECK(made.stats.valid);
  CHECK_THAT(made.stats.volume, WithinRel(blockVolume - holes * pi * r * r * height, 1e-9));
  CHECK_THAT(made.stats.area, WithinRel(blockArea + holes * (2.0 * pi * r * height - 2.0 * pi * r * r), 1e-9));
  CHECK(made.stats.faces == 6 + holes);
  // A through hole: its two rims and the seam of its wall.
  CHECK(made.stats.edges == 12 + 3 * holes);
  checkNamed(made);
}

}  // namespace

TEST_CASE("the holes of one hole feature are cut in one boolean, their faces named as one by one") {
  const Built alone = drilledGrid(8, 4, 1.5, false);
  const Built together = drilledGrid(8, 4, 1.5, true);
  logTiming("hole feature of 32 holes | one by one " + std::to_string(alone.ms) + " ms | at once " + std::to_string(together.ms) + " ms");
  CHECK(alone.oneByOne == 1);
  CHECK(together.atOnce == 1);
  CHECK(together.oneByOne == 0);
  checkDrilled(alone, 32, 1.5);
  checkDrilled(together, 32, 1.5);
  CHECK(together.names == alone.names);
  for (const auto& [name, centre] : alone.centres) {
    INFO(name);
    REQUIRE(together.centres.contains(name));
    checkPoint(together.centres.at(name), centre, 1e-7);
  }
}

TEST_CASE("a hole feature grows with its number of holes, not its square", "[scale]") {
  // One Boolean per hole on an ever larger body took 5 s for 100 holes, 290 s for 600 in Release.
  const Built few = drilledGrid(16, 4, 0.8, true);
  const Built many = drilledGrid(16, 16, 0.8, true);
  logTiming("hole feature at once | 64 holes " + std::to_string(few.ms) + " ms | 256 holes " + std::to_string(many.ms) + " ms");
  INFO(few.ms << " ms for 64 holes, " << many.ms << " ms for 256");
  CHECK(many.atOnce == 1);
  CHECK(many.oneByOne == 0);
  checkDrilled(few, 64, 0.8);
  checkDrilled(many, 256, 0.8);
  // Four times the holes: about four times the time when linear, sixteen when quadratic.
  CHECK(many.ms < 12.0 * few.ms + 2000.0);
}
