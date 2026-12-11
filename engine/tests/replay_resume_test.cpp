// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <filesystem>
#include <functional>

#include "stage_timing.hpp"
#include "wireframe_support.hpp"

using namespace support;

namespace {

const char* const top = "extrude:2:end";
constexpr double radius = 1.5;
const double blockArea = 2.0 * (width * depth + width * height + depth * height);

// How many prisms the extrusions swept while `change` ran.
int prismsOf(const std::function<void()>& change) {
  timing::setTarget((std::filesystem::temp_directory_path() / "monge3d-replay-resume.log").string());
  const auto count = [] {
    const auto stages = timing::snapshot();
    return stages.contains("extrude.prism") ? stages.at("extrude.prism").second : 0;
  };
  const auto before = count();
  change();
  const int made = static_cast<int>(count() - before);
  timing::setTarget("");
  return made;
}

void checkDrilled(const Document& document, int holes) {
  const auto stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinRel(blockVolume - holes * pi * radius * radius * height, 1e-9));
  CHECK_THAT(stats.area, WithinRel(blockArea + holes * (2.0 * pi * radius * height - 2.0 * pi * radius * radius), 1e-9));
  CHECK(stats.faces == 6 + holes);
  CHECK(stats.edges == 12 + 3 * holes);
}

Json through(std::uint32_t sketch) { return {{"sketch", sketch}, {"diameter", 2.0 * radius}, {"depthLimit", "throughBody"}}; }

}  // namespace

TEST_CASE("A history that only gains features goes on from where its replay stopped") {
  Document document = block();
  const int first = prismsOf([&] {
    document.add("sketch", points(faceRef(top), {{10.0, 10.0}}));
    document.add("hole", through(3));
    document.resolvePlane(faceRef(top));
  });
  CHECK(first == 0);
  checkDrilled(document, 1);

  bool refused = false;
  const int second = prismsOf([&] {
    document.add("sketch", points(faceRef(top), {{25.0, 10.0}}));
    document.resolvePlane(faceRef(top));
    // Refused, and the end of the replay kept all the same.
    try {
      document.add("hole", through(99));
    } catch (const std::exception&) {
      refused = true;
    }
    document.add("hole", through(5));
    document.resolvePlane(faceRef(top));
  });
  CHECK(refused);
  CHECK(second == 0);
  checkDrilled(document, 2);
  checkSound(document);

  // What changes a feature already replayed is replayed whole.
  const int changed = prismsOf([&] { document.update(2, {{"sketch", 1}, {"end", height}, {"start", 0.0}}); });
  CHECK(changed >= 1);
  const int undone = prismsOf([&] { document.undo(); });
  CHECK(undone >= 1);
  document.add("sketch", points(faceRef(top), {{32.0, 15.0}}));
  document.add("hole", through(document.features().back().id));
  checkDrilled(document, 3);
  checkSound(document);
}
