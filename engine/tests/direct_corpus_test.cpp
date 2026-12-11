// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

#include <catch2/matchers/catch_matchers_string.hpp>

#include <chrono>
#include <filesystem>
#include <fstream>
#include <functional>
#include <optional>
#include <set>
#include <sstream>
#include <unistd.h>

#include "kernel/solid.hpp"

// A corpus of direct edits on parts a user meets every day, each answer judged
// against the same part modelled again with the changed size: succeeded,
// refused with a reason, or wrong (invalid, in pieces, a face nobody edited
// moved, or a volume other than the remodelled part's). A wrong answer is never
// allowed, a refusal only where the case says so. Run alone with the tag [direct-corpus]; each group
// writes its table, with the time of each edit, to .logs/direct-corpus/.

using namespace support;

namespace {

const char* const top = "extrude:2:end";

using Ids = std::vector<std::uint32_t>;

kernel::Solid solidOf(const Document& document) {
  REQUIRE(document.solid() != nullptr);
  return document.solid()->copy();
}

Document blockOf(double w, double d, double h) {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, w, d));
  document.add("extrude", {{"sketch", 1}, {"end", h}});
  return document;
}

std::vector<std::string> edgesWith(const Document& document, const std::string& one, const std::string& other) {
  std::vector<std::string> found;
  for (const auto& name : document.solid()->edgeNames()) {
    if (contains(name, one) && contains(name, other)) {
      found.push_back(name);
    }
  }
  REQUIRE(!found.empty());
  return found;
}

std::vector<std::string> sideEdges(const Document& document, bool vertical) {
  std::vector<std::string> found;
  for (const auto& name : document.solid()->edgeNames()) {
    const bool topOrBottom = contains(name, "extrude:2:end") || contains(name, "extrude:2:start");
    if (vertical ? !topOrBottom : contains(name, "extrude:2:end")) {
      found.push_back(name);
    }
  }
  return found;
}

// Block 40 x 25 x h, its vertical edges, top edges or every edge blended or chamfered.
enum class Edges { None, Vertical, Top, All };
Document blendedBlock(double w, double h, Edges edges, double size, bool chamfer = false) {
  Document document = blockOf(w, depth, h);
  std::vector<std::string> chosen;
  if (edges == Edges::All) {
    chosen = document.solid()->edgeNames();
  } else if (edges != Edges::None) {
    chosen = sideEdges(document, edges == Edges::Vertical);
  }
  if (!chosen.empty()) {
    document.add(chamfer ? "chamfer" : "edgeBlend", {{"edges", chosen}, {chamfer ? "distance" : "radius", size}});
  }
  return document;
}

// A rectangular boss on the top of the block, feature 4; a foot blend, feature 5.
Document bossed(double x0, double x1, double h, double foot = 0.0, double blockHeight = height) {
  Document document = blockOf(width, depth, blockHeight);
  document.add("sketch", rectangle(faceRef(top), x0, 5.0, x1, 15.0));
  document.add("extrude", {{"sketch", 3}, {"end", h}, {"boolean", "unite"}});
  if (foot > 0.0) {
    document.add("edgeBlend", {{"edges", edgesWith(document, "extrude:2:end", "extrude:4:")}, {"radius", foot}});
  }
  return document;
}

Document roundBossed(double radius, double h, double foot) {
  Document document = blockOf(width, depth, height);
  document.add("sketch", circle(faceRef(top), 20.0, 12.5, radius));
  document.add("extrude", {{"sketch", 3}, {"end", h}, {"boolean", "unite"}});
  if (foot > 0.0) {
    document.add("edgeBlend", {{"edges", edgesWith(document, "extrude:2:end", "extrude:4:")}, {"radius", foot}});
  }
  return document;
}

Document pocketed(double x1, double floor, double fillet = 0.0) {
  Document document = blockOf(width, depth, height);
  document.add("sketch", rectangle(faceRef(top), 10.0, 5.0, x1, 15.0));
  document.add("extrude", {{"sketch", 3}, {"end", -floor}, {"boolean", "subtract"}});
  if (fillet > 0.0) {
    document.add("edgeBlend", {{"edges", edgesWith(document, "extrude:4:end", "extrude:4:side")}, {"radius", fillet}});
  }
  return document;
}

Document drilledAt(double x, double y, double diameter, bool through) {
  Document document = blockOf(width, depth, height);
  document.add("sketch", points(faceRef(top), {{x, y}}));
  if (through) {
    document.add("hole", {{"sketch", 3}, {"diameter", diameter}, {"depthLimit", "throughBody"}});
  } else {
    document.add("hole", {{"sketch", 3}, {"diameter", diameter}, {"depthLimit", "value"}, {"depth", 10.0}});
  }
  return document;
}

// A plate 40 x 25 x 5 with a rib across it from x0 to x1, h high.
Document ribbed(double x0, double x1, double h) {
  Document document = blockOf(width, depth, 5.0);
  document.add("sketch", rectangle(faceRef(top), x0, 0.0, x1, depth));
  document.add("extrude", {{"sketch", 3}, {"end", h}, {"boolean", "unite"}});
  return document;
}

Document notched(double floor) {
  Document document = blockOf(width, depth, height);
  document.add("sketch", rectangle(faceRef(top), 20.0, -5.0, 45.0, 30.0));
  document.add("extrude", {{"sketch", 3}, {"end", -floor}, {"boolean", "subtract"}});
  return document;
}

Document shaft(double radius, double chamfer) {
  Document document;
  document.add("sketch", circle(datum("XY"), 0.0, 0.0, radius));
  document.add("extrude", {{"sketch", 1}, {"end", 20.0}});
  if (chamfer > 0.0) {
    document.add("chamfer", {{"edges", edgesWith(document, "extrude:2:end", "extrude:2:side")}, {"distance", chamfer}});
  }
  return document;
}

kernel::Solid imported(const kernel::Solid& solid) {
  const auto file = std::filesystem::temp_directory_path() / ("direct-corpus-" + std::to_string(::getpid()) + ".step");
  solid.writeStep(file);
  kernel::Solid read = kernel::Solid::readStep(file);
  std::filesystem::remove(file);
  return read;
}

double dot(const std::array<double, 3>& a, const std::array<double, 3>& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
std::array<double, 3> minus(const std::array<double, 3>& a, const std::array<double, 3>& b) { return {a[0] - b[0], a[1] - b[1], a[2] - b[2]}; }

Ids facesWhere(const kernel::Solid& solid, const std::function<bool(const kernel::FaceGeometry&)>& keep) {
  Ids found;
  const std::size_t count = solid.faceNames().size();
  for (std::uint32_t id = 1; id <= count; ++id) {
    if (keep(solid.faceGeometry(id, false))) {
      found.push_back(id);
    }
  }
  return found;
}

// The planar faces facing `normal` that lie at `level` along it.
Ids planes(const kernel::Solid& solid, const std::array<double, 3>& normal, double level) {
  return facesWhere(solid, [&](const kernel::FaceGeometry& g) {
    return g.kind == kernel::FaceGeometry::Kind::Plane && dot(g.direction, normal) > 1.0 - 1e-9 && std::abs(dot(g.point, normal) - level) < 1e-6;
  });
}

Ids rounds(const kernel::Solid& solid, kernel::FaceGeometry::Kind kind, double radius) {
  return facesWhere(solid, [&](const kernel::FaceGeometry& g) { return g.kind == kind && std::abs(g.radius - radius) < 1e-6; });
}

Ids cylinders(const kernel::Solid& solid, double radius) { return rounds(solid, kernel::FaceGeometry::Kind::Cylinder, radius); }

// Every face of a hole: the coaxial round faces looking at their axis, and a flat bottom or tip.
Ids holeFaces(const kernel::Solid& solid) {
  return facesWhere(solid, [](const kernel::FaceGeometry& g) {
    return (g.kind == kernel::FaceGeometry::Kind::Cylinder || g.kind == kernel::FaceGeometry::Kind::Cone) && g.inward;
  });
}

kernel::Motion shift(double x, double y, double z) {
  kernel::Motion motion;
  motion.translation = {x, y, z};
  return motion;
}

// Whether `after` lies in the surface of `before`, a plane facing either way.
bool sameSurface(const kernel::FaceGeometry& before, const kernel::FaceGeometry& after) {
  using Kind = kernel::FaceGeometry::Kind;
  if (before.kind != after.kind) {
    return false;
  }
  const double along = std::abs(dot(before.direction, after.direction));
  const auto gap = minus(after.point, before.point);
  if (before.kind == Kind::Plane) {
    return along > 1.0 - 1e-9 && std::abs(dot(gap, before.direction)) < 1e-6;
  }
  if (before.kind == Kind::Cylinder) {
    const double off = dot(gap, before.direction);
    const double square = dot(gap, gap) - off * off;
    return along > 1.0 - 1e-9 && std::abs(after.radius - before.radius) < 1e-6 && square < 1e-10;
  }
  return true;
}

struct Case {
  std::string name;
  std::function<kernel::Solid()> before;
  // The ids of the faces edited on `before`, which with their tangent neighbours may leave their surfaces.
  std::function<Ids(const kernel::Solid&)> faces;
  std::function<kernel::Solid(const kernel::Solid&, const Ids&)> edit;
  // The volume of the part modelled again with the changed size, when it is known.
  std::function<std::optional<double>()> expected = [] { return std::nullopt; };
  // A refusal is the right answer today; a case not so marked that is refused fails the run.
  bool mayRefuse = false;
};

enum class Outcome { Succeeded, Refused, Wrong };

struct Result {
  Outcome outcome = Outcome::Refused;
  double ms = 0.0;
  std::string detail;
};

Result assessed(const Case& c, const kernel::Solid& before, const kernel::Solid& after, const std::set<std::string>& free, double ms) {
  Result result;
  result.ms = ms;
  std::ostringstream wrong;
  const auto stats = after.stats();
  if (!stats.valid) {
    wrong << "invalid; ";
  }
  if (after.lumps().size() != 1) {
    wrong << after.lumps().size() << " pieces; ";
  }
  const auto names = before.faceNames();
  const auto afterNames = after.faceNames();
  for (std::uint32_t id = 1; id <= afterNames.size(); ++id) {
    const std::string& name = afterNames[id - 1];
    const auto at = std::find(names.begin(), names.end(), name);
    if (at == names.end() || free.contains(name)) {
      continue;
    }
    const auto old = before.faceGeometry(static_cast<std::uint32_t>(at - names.begin()) + 1, false);
    if (!sameSurface(old, after.faceGeometry(id, false))) {
      wrong << "moved " << name << "; ";
    }
  }
  const double volume = after.volume();
  if (const auto expected = c.expected()) {
    if (std::abs(volume - *expected) > 1e-6 * std::max(*expected, 1.0)) {
      wrong << "volume " << volume << " for " << *expected << "; ";
    }
  }
  result.detail = wrong.str();
  result.outcome = result.detail.empty() ? Outcome::Succeeded : Outcome::Wrong;
  if (result.outcome == Outcome::Succeeded) {
    std::ostringstream text;
    text << stats.faces << " faces, volume " << volume;
    result.detail = text.str();
  }
  return result;
}

Result judged(const Case& c) {
  const kernel::Solid before = c.before();
  const Ids ids = c.faces(before);
  if (ids.empty()) {
    return {Outcome::Wrong, 0.0, "the corpus picked no face"};
  }
  std::set<std::string> free;
  for (const std::uint32_t id : ids) {
    free.insert(before.faceNames().at(id - 1));
    for (const std::uint32_t tangent : before.tangentFaces(id)) {
      free.insert(before.faceNames().at(tangent - 1));
    }
  }
  const auto start = std::chrono::steady_clock::now();
  const auto elapsed = [&] { return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count(); };
  // Only the edit may refuse: a failure of the judging itself is not a refusal.
  bool edited = false;
  try {
    const kernel::Solid after = c.edit(before, ids);
    const double ms = elapsed();
    edited = true;
    return assessed(c, before, after, free, ms);
  } catch (const std::exception& error) {
    if (edited) {
      throw;
    }
    return {Outcome::Refused, elapsed(), error.what()};
  }
}

std::filesystem::path sourceRoot() { return std::filesystem::path(__FILE__).parent_path().parent_path().parent_path(); }

void judgedAll(const std::string& group, const std::vector<Case>& cases) {
  const auto dir = sourceRoot() / ".logs" / "direct-corpus";
  std::error_code ignored;
  std::filesystem::create_directories(dir, ignored);
  std::ofstream table(dir / (group + ".txt"));
  std::array<int, 3> counts{};
  for (const Case& c : cases) {
    Result result;
    try {
      result = judged(c);
    } catch (const std::exception& error) {
      result = {Outcome::Wrong, 0.0, std::string("the corpus could not judge: ") + error.what()};
    }
    ++counts.at(static_cast<std::size_t>(result.outcome));
    const char* const word = result.outcome == Outcome::Succeeded ? "ok" : result.outcome == Outcome::Refused ? "refused" : "WRONG";
    table << word << "\t" << static_cast<long>(result.ms) << " ms\t" << c.name << "\t" << result.detail << "\n";
    INFO(c.name + ": " + result.detail);
    CHECK(result.outcome != Outcome::Wrong);
    CHECK((result.outcome == Outcome::Succeeded || c.mayRefuse));
  }
  table << "== " << group << ": " << counts[0] << " ok, " << counts[1] << " refused, " << counts[2] << " wrong of " << cases.size() << "\n";
}

Ids topOf(const kernel::Solid& solid) { return planes(solid, {0.0, 0.0, 1.0}, height); }
Ids rightOf(const kernel::Solid& solid) { return planes(solid, {1.0, 0.0, 0.0}, width); }

kernel::Solid movedBy(const kernel::Solid& solid, const Ids& ids, double x, double y, double z) { return solid.facesMoved(ids, shift(x, y, z), false); }

// The captures stay small enough for `std::function` to hold them without allocating.
std::function<kernel::Solid(const kernel::Solid&, const Ids&)> moving(float x, float y, float z) {
  return [x, y, z](const kernel::Solid& solid, const Ids& ids) { return movedBy(solid, ids, x, y, z); };
}

std::function<std::optional<double>()> volumeOf(Document (*remodelled)()) {
  return [remodelled] { return std::optional<double>(volume(remodelled())); };
}

}  // namespace

TEST_CASE("direct edits on blended and chamfered blocks", "[direct-corpus]") {
  std::vector<Case> cases;
  cases.push_back({"vertical edges blended, top up 5", [] { return solidOf(blendedBlock(width, height, Edges::Vertical, 3.0)); }, topOf,
                   moving(0, 0, 5), volumeOf([] { return blendedBlock(width, height + 5, Edges::Vertical, 3.0); })});
  cases.push_back({"top edges blended, top up 5", [] { return solidOf(blendedBlock(width, height, Edges::Top, 3.0)); }, topOf, moving(0, 0, 5),
                   volumeOf([] { return blendedBlock(width, height + 5, Edges::Top, 3.0); })});
  cases.push_back({"top edges blended, top down 8", [] { return solidOf(blendedBlock(width, height, Edges::Top, 3.0)); }, topOf, moving(0, 0, -8),
                   volumeOf([] { return blendedBlock(width, height - 8, Edges::Top, 3.0); })});
  cases.push_back({"top edges chamfered, top up 5", [] { return solidOf(blendedBlock(width, height, Edges::Top, 2.0, true)); }, topOf,
                   moving(0, 0, 5), [] {
                     // The chamfer keeps its plane and grows: the top shrinks by 5 on each side.
                     const double layer = 5.0 / 6.0 * (36.0 * 21.0 + 4.0 * 31.0 * 16.0 + 26.0 * 11.0);
                     return std::optional<double>(volume(blendedBlock(width, height, Edges::Top, 2.0, true)) + layer);
                   }});
  cases.push_back({"top edges chamfered, top down 6", [] { return solidOf(blendedBlock(width, height, Edges::Top, 2.0, true)); }, topOf,
                   moving(0, 0, -6), volumeOf([] { return blockOf(width, depth, height - 6); })});
  cases.push_back({"every edge blended, right side out 6", [] { return solidOf(blendedBlock(width, height, Edges::All, 2.0)); }, rightOf,
                   moving(6, 0, 0), volumeOf([] { return blendedBlock(width + 6, height, Edges::All, 2.0); })});
  cases.push_back({"every edge blended, top up 5", [] { return solidOf(blendedBlock(width, height, Edges::All, 2.0)); }, topOf, moving(0, 0, 5),
                   volumeOf([] { return blendedBlock(width, height + 5, Edges::All, 2.0); })});
  cases.push_back({"top edges blended, right side out 6", [] { return solidOf(blendedBlock(width, height, Edges::Top, 3.0)); }, rightOf,
                   moving(6, 0, 0), volumeOf([] { return blendedBlock(width + 6, height, Edges::Top, 3.0); })});
  cases.push_back({"vertical edges blended, right side in 10", [] { return solidOf(blendedBlock(width, height, Edges::Vertical, 3.0)); }, rightOf,
                   moving(-10, 0, 0), volumeOf([] { return blendedBlock(width - 10, height, Edges::Vertical, 3.0); })});
  cases.push_back({"vertical edges blended, top and right together", [] { return solidOf(blendedBlock(width, height, Edges::Vertical, 3.0)); },
                   [](const kernel::Solid& s) {
                     Ids ids = topOf(s);
                     const Ids side = rightOf(s);
                     ids.insert(ids.end(), side.begin(), side.end());
                     return ids;
                   },
                   moving(5, 0, 5), volumeOf([] { return blendedBlock(width + 5, height + 5, Edges::Vertical, 3.0); })});
  cases.push_back({"top edges blended, offset region of the top up 4", [] { return solidOf(blendedBlock(width, height, Edges::Top, 3.0)); }, topOf,
                   [](const kernel::Solid& s, const Ids& ids) { return s.regionOffset(ids, 4.0); },
                   volumeOf([] { return blendedBlock(width, height + 4, Edges::Top, 3.0); })});
  judgedAll("blocks", cases);
}

TEST_CASE("direct edits on bosses, ribs and steps", "[direct-corpus]") {
  const auto bossTop = [](const kernel::Solid& s) { return planes(s, {0.0, 0.0, 1.0}, height + 4.0); };
  const auto bossRight = [](const kernel::Solid& s) { return planes(s, {1.0, 0.0, 0.0}, 15.0); };
  std::vector<Case> cases;
  cases.push_back({"boss top down 4, flush with the block", [] { return solidOf(bossed(5, 15, 4)); }, bossTop, moving(0, 0, -4),
                   volumeOf([] { return blockOf(width, depth, height); })});
  cases.push_back({"boss top down 7, into a pocket 3 deep", [] { return solidOf(bossed(5, 15, 4)); }, bossTop, moving(0, 0, -7), [] {
                     return std::optional<double>(blockVolume - 100.0 * 3.0);
                   }});
  cases.push_back({"boss side out to the block side", [] { return solidOf(bossed(5, 15, 4)); }, bossRight, moving(25, 0, 0),
                   volumeOf([] { return bossed(5, 40, 4); })});
  cases.push_back({"boss side out past the block side by 5", [] { return solidOf(bossed(5, 15, 4)); }, bossRight, moving(30, 0, 0),
                   volumeOf([] { return bossed(5, 45, 4); })});
  cases.push_back({"boss with a blended foot, top up 4", [] { return solidOf(bossed(5, 15, 4, 1.0)); }, bossTop, moving(0, 0, 4),
                   volumeOf([] { return bossed(5, 15, 8, 1.0); })});
  cases.push_back({"boss with a blended foot, side out 3", [] { return solidOf(bossed(5, 15, 4, 1.0)); }, bossRight, moving(3, 0, 0),
                   volumeOf([] { return bossed(5, 18, 4, 1.0); })});
  cases.push_back({"round boss with a blended foot, wall offset 1", [] { return solidOf(roundBossed(5, 6, 1.0)); },
                   [](const kernel::Solid& s) { return cylinders(s, 5.0); }, [](const kernel::Solid& s, const Ids& ids) { return s.regionOffset(ids, 1.0); },
                   volumeOf([] { return roundBossed(6, 6, 1.0); })});
  cases.push_back({"round boss, top up 3", [] { return solidOf(roundBossed(5, 6, 0.0)); }, [](const kernel::Solid& s) { return planes(s, {0, 0, 1}, 26.0); },
                   moving(0, 0, 3), volumeOf([] { return roundBossed(5, 9, 0.0); })});
  cases.push_back({"rib thickened by its side", [] { return solidOf(ribbed(19, 21, 10)); }, [](const kernel::Solid& s) { return planes(s, {1, 0, 0}, 21.0); },
                   moving(1, 0, 0), volumeOf([] { return ribbed(19, 22, 10); })});
  cases.push_back({"rib top up 5", [] { return solidOf(ribbed(19, 21, 10)); }, [](const kernel::Solid& s) { return planes(s, {0, 0, 1}, 15.0); },
                   moving(0, 0, 5), volumeOf([] { return ribbed(19, 21, 15); })});
  cases.push_back({"rib side moved onto the plate end", [] { return solidOf(ribbed(19, 21, 10)); },
                   [](const kernel::Solid& s) { return planes(s, {1, 0, 0}, 21.0); }, moving(19, 0, 0), volumeOf([] { return ribbed(19, 40, 10); })});
  cases.push_back({"notch floor up to the top", [] { return solidOf(notched(10)); }, [](const kernel::Solid& s) { return planes(s, {0, 0, 1}, 10.0); },
                   moving(0, 0, 10), volumeOf([] { return blockOf(width, depth, height); })});
  cases.push_back({"notch riser moved to the block end", [] { return solidOf(notched(10)); }, [](const kernel::Solid& s) { return planes(s, {1, 0, 0}, 20.0); },
                   moving(20, 0, 0), volumeOf([] { return blockOf(width, depth, height); })});
  cases.push_back({"notch floor down 5", [] { return solidOf(notched(10)); }, [](const kernel::Solid& s) { return planes(s, {0, 0, 1}, 10.0); },
                   moving(0, 0, -5), volumeOf([] { return notched(15); })});
  judgedAll("bosses", cases);
}

TEST_CASE("direct edits on round faces and holes", "[direct-corpus]") {
  std::vector<Case> cases;
  cases.push_back({"shaft wall offset 2", [] { return solidOf(shaft(10, 0)); }, [](const kernel::Solid& s) { return cylinders(s, 10.0); },
                   [](const kernel::Solid& s, const Ids& ids) { return s.regionOffset(ids, 2.0); }, volumeOf([] { return shaft(12, 0); })});
  cases.push_back({"chamfered shaft, chamfer offset 0.5", [] { return solidOf(shaft(10, 2)); },
                   [](const kernel::Solid& s) { return facesWhere(s, [](const kernel::FaceGeometry& g) { return g.kind == kernel::FaceGeometry::Kind::Cone; }); },
                   [](const kernel::Solid& s, const Ids& ids) { return s.regionOffset(ids, 0.5); }});
  cases.push_back({"chamfered shaft, wall offset 1", [] { return solidOf(shaft(10, 2)); }, [](const kernel::Solid& s) { return cylinders(s, 10.0); },
                   [](const kernel::Solid& s, const Ids& ids) { return s.regionOffset(ids, 1.0); }});
  cases.push_back({"chamfered shaft, top up 5", [] { return solidOf(shaft(10, 2)); }, [](const kernel::Solid& s) { return planes(s, {0, 0, 1}, 20.0); },
                   moving(0, 0, 5), [] { return std::optional<double>(volume(shaft(10, 2)) + pi * 5.0 / 3.0 * (64.0 + 24.0 + 9.0)); }});
  cases.push_back({"through hole moved", [] { return solidOf(drilledAt(8, 8, 6, true)); }, holeFaces, moving(5, 3, 0),
                   volumeOf([] { return drilledAt(13, 11, 6, true); })});
  cases.push_back({"blind hole moved", [] { return solidOf(drilledAt(8, 8, 6, false)); }, holeFaces, moving(5, 3, 0),
                   volumeOf([] { return drilledAt(13, 11, 6, false); })});
  cases.push_back({"through hole widened by its wall", [] { return solidOf(drilledAt(8, 8, 6, true)); }, holeFaces,
                   [](const kernel::Solid& s, const Ids& ids) { return s.regionOffset(ids, -1.0); }, volumeOf([] { return drilledAt(8, 8, 8, true); })});
  cases.push_back({"blind hole widened by its wall", [] { return solidOf(drilledAt(8, 8, 6, false)); },
                   [](const kernel::Solid& s) { return cylinders(s, 3.0); }, [](const kernel::Solid& s, const Ids& ids) { return s.regionOffset(ids, -1.0); }});
  cases.push_back({"through hole moved to break out of a side", [] { return solidOf(drilledAt(8, 8, 6, true)); }, holeFaces, moving(30, 0, 0),
                   volumeOf([] { return drilledAt(38, 8, 6, true); })});
  cases.push_back({"through hole resized to 8", [] { return solidOf(drilledAt(8, 8, 6, true)); }, holeFaces,
                   [](const kernel::Solid& s, const Ids& ids) {
                     kernel::HoleForm form = s.holeOf(ids);
                     form.diameter = 8.0;
                     return s.holeResized(ids, form, "resizeHole:9");
                   },
                   volumeOf([] { return drilledAt(8, 8, 8, true); })});
  judgedAll("rounds", cases);
}

TEST_CASE("direct edits on pockets, blends and imports", "[direct-corpus]") {
  const auto floorOf = [](const kernel::Solid& s) { return planes(s, {0, 0, 1}, height - 5.0); };
  std::vector<Case> cases;
  cases.push_back({"pocket floor down 3", [] { return solidOf(pocketed(20, 5)); }, floorOf, moving(0, 0, -3), volumeOf([] { return pocketed(20, 8); })});
  cases.push_back({"pocket wall out 5", [] { return solidOf(pocketed(20, 5)); }, [](const kernel::Solid& s) { return planes(s, {-1, 0, 0}, -20.0); },
                   moving(5, 0, 0), volumeOf([] { return pocketed(25, 5); })});
  cases.push_back({"pocket with blended floor, floor down 3", [] { return solidOf(pocketed(20, 5, 1.0)); }, floorOf, moving(0, 0, -3),
                   volumeOf([] { return pocketed(20, 8, 1.0); })});
  cases.push_back({"pocket with blended floor, wall out 5", [] { return solidOf(pocketed(20, 5, 1.0)); },
                   [](const kernel::Solid& s) { return planes(s, {-1, 0, 0}, -20.0); }, moving(5, 0, 0), volumeOf([] { return pocketed(25, 5, 1.0); })});
  cases.push_back({"vertical blends resized 3 to 5", [] { return solidOf(blendedBlock(width, height, Edges::Vertical, 3.0)); },
                   [](const kernel::Solid& s) { return cylinders(s, 3.0); }, [](const kernel::Solid& s, const Ids& ids) { return s.blendsResized(ids, 5.0); },
                   volumeOf([] { return blendedBlock(width, height, Edges::Vertical, 5.0); })});
  cases.push_back({"top blends resized 3 to 1", [] { return solidOf(blendedBlock(width, height, Edges::Top, 3.0)); },
                   [](const kernel::Solid& s) { return cylinders(s, 3.0); }, [](const kernel::Solid& s, const Ids& ids) { return s.blendsResized(ids, 1.0); }});
  cases.push_back({"top blends deleted", [] { return solidOf(blendedBlock(width, height, Edges::Top, 3.0)); },
                   [](const kernel::Solid& s) {
                     Ids ids = cylinders(s, 3.0);
                     const Ids corners = rounds(s, kernel::FaceGeometry::Kind::Sphere, 3.0);
                     ids.insert(ids.end(), corners.begin(), corners.end());
                     const Ids tori = facesWhere(s, [](const kernel::FaceGeometry& g) { return g.kind == kernel::FaceGeometry::Kind::Torus; });
                     ids.insert(ids.end(), tori.begin(), tori.end());
                     return ids;
                   },
                   [](const kernel::Solid& s, const Ids& ids) { return s.facesDeleted(ids); }, [] { return std::optional<double>(blockVolume); }});
  cases.push_back({"blind hole deleted", [] { return solidOf(drilledAt(8, 8, 6, false)); }, holeFaces,
                   [](const kernel::Solid& s, const Ids& ids) { return s.facesDeleted(ids); }, [] { return std::optional<double>(blockVolume); }});
  cases.push_back({"boss deleted", [] { return solidOf(bossed(5, 15, 4)); },
                   [](const kernel::Solid& s) {
                     Ids ids = planes(s, {0, 0, 1}, 24.0);
                     for (const auto& [normal, level] : std::vector<std::pair<std::array<double, 3>, double>>{
                              {{1, 0, 0}, 15.0}, {{-1, 0, 0}, -5.0}, {{0, 1, 0}, 15.0}, {{0, -1, 0}, -5.0}}) {
                       const Ids side = facesWhere(s, [&](const kernel::FaceGeometry& g) {
                         return g.kind == kernel::FaceGeometry::Kind::Plane && dot(g.direction, normal) > 1.0 - 1e-9 && std::abs(dot(g.point, normal) - level) < 1e-6;
                       });
                       ids.insert(ids.end(), side.begin(), side.end());
                     }
                     return ids;
                   },
                   [](const kernel::Solid& s, const Ids& ids) { return s.facesDeleted(ids); }, [] { return std::optional<double>(blockVolume); }});
  cases.push_back({"blended top replaced by a plane 5 higher", [] { return solidOf(blendedBlock(width, height, Edges::Vertical, 3.0)); }, topOf,
                   [](const kernel::Solid& s, const Ids& ids) {
                     kernel::Frame plane;
                     plane.origin = {0.0, 0.0, height + 5.0};
                     return s.faceReplaced(ids.front(), plane);
                   },
                   volumeOf([] { return blendedBlock(width, height + 5, Edges::Vertical, 3.0); })});
  cases.push_back({"imported block with blended top, top up 5", [] { return imported(solidOf(blendedBlock(width, height, Edges::Top, 3.0))); }, topOf,
                   moving(0, 0, 5), volumeOf([] { return blendedBlock(width, height + 5, Edges::Top, 3.0); })});
  cases.push_back({"imported block with blended edges, side out 6", [] { return imported(solidOf(blendedBlock(width, height, Edges::All, 2.0))); }, rightOf,
                   moving(6, 0, 0), volumeOf([] { return blendedBlock(width + 6, height, Edges::All, 2.0); })});
  cases.push_back({"imported drilled block, hole moved", [] { return imported(solidOf(drilledAt(8, 8, 6, true))); }, holeFaces, moving(5, 3, 0),
                   volumeOf([] { return drilledAt(13, 11, 6, true); })});
  cases.push_back({"imported boss with a blended foot, top up 4", [] { return imported(solidOf(bossed(5, 15, 4, 1.0))); },
                   [](const kernel::Solid& s) { return planes(s, {0.0, 0.0, 1.0}, height + 4.0); }, moving(0, 0, 4),
                   volumeOf([] { return bossed(5, 15, 8, 1.0); })});
  // The plate of the fixture assembly, its largest piece: its highest face facing up, raised by 2.
  const auto plate = [] {
    const kernel::Solid rig = kernel::Solid::readStep(sourceRoot() / "ui" / "dev" / "fixtures" / "rig.step");
    std::vector<kernel::Solid> lumps = rig.lumps();
    REQUIRE(!lumps.empty());
    return std::move(*std::max_element(lumps.begin(), lumps.end(), [](const kernel::Solid& a, const kernel::Solid& b) { return a.volume() < b.volume(); }));
  };
  const auto highestUp = [](const kernel::Solid& s) {
    const Ids up = facesWhere(s, [](const kernel::FaceGeometry& g) { return g.kind == kernel::FaceGeometry::Kind::Plane && g.direction[2] > 1.0 - 1e-9; });
    Ids best;
    double level = -1e300;
    for (const std::uint32_t id : up) {
      const double z = s.faceGeometry(id, false).point[2];
      if (z > level + 1e-6) {
        best = {id};
        level = z;
      }
    }
    return best;
  };
  cases.push_back({"fixture plate, top up 2", plate, highestUp, moving(0, 0, 2)});
  cases.push_back({"fixture plate, top down 1", plate, highestUp, moving(0, 0, -1)});
  cases.push_back({"fixture plate, holes widened", plate, holeFaces, [](const kernel::Solid& s, const Ids& ids) { return s.regionOffset(ids, -0.5); }});
  judgedAll("pockets", cases);
}

TEST_CASE("one face of a feature deleted takes what cannot stay without it", "[direct-corpus]") {
  const auto deleting = [](const kernel::Solid& s, const Ids& ids) { return s.facesDeleted(ids); };
  const auto block = [] { return std::optional<double>(blockVolume); };
  const auto bossSide = [](const kernel::Solid& s) { return cylinders(s, 5.0); };
  const auto holeSide = [](const kernel::Solid& s) {
    return facesWhere(s, [](const kernel::FaceGeometry& g) { return g.kind == kernel::FaceGeometry::Kind::Cylinder && g.inward; });
  };
  const auto firstOf = [](const Ids& ids) { return ids.empty() ? Ids{} : Ids{ids.front()}; };
  const auto oneBlend = [firstOf](const kernel::Solid& s) { return firstOf(cylinders(s, 3.0)); };
  const auto oneChamfer = [firstOf](const kernel::Solid& s) {
    return firstOf(facesWhere(s, [](const kernel::FaceGeometry& g) {
      return g.kind == kernel::FaceGeometry::Kind::Plane && std::abs(g.direction[2]) < 1e-9 && std::abs(g.direction[0]) > 1e-3 && std::abs(g.direction[1]) > 1e-3;
    }));
  };
  // Three of the four vertical edges still blended or chamfered.
  const auto threeOfFour = [](bool chamfer) {
    return [chamfer] { return std::optional<double>(blockVolume - 0.75 * (blockVolume - volume(blendedBlock(width, height, Edges::Vertical, 3.0, chamfer)))); };
  };
  std::vector<Case> cases;
  cases.push_back({"round boss, its side deleted", [] { return solidOf(roundBossed(5, 6, 0)); }, bossSide, deleting, block});
  cases.push_back({"round boss with a blended foot, its side deleted", [] { return solidOf(roundBossed(5, 6, 1.0)); }, bossSide, deleting, block});
  cases.push_back({"blind hole, its side deleted", [] { return solidOf(drilledAt(8, 8, 6, false)); }, holeSide, deleting, block});
  cases.push_back({"one vertical blend deleted", [] { return solidOf(blendedBlock(width, height, Edges::Vertical, 3.0)); }, oneBlend, deleting, threeOfFour(false)});
  cases.push_back({"one vertical chamfer deleted", [] { return solidOf(blendedBlock(width, height, Edges::Vertical, 3.0, true)); }, oneChamfer, deleting,
                   threeOfFour(true)});
  cases.push_back({"imported round boss with a blended foot, its side deleted", [] { return imported(solidOf(roundBossed(5, 6, 1.0))); }, bossSide, deleting,
                   block});
  cases.push_back({"imported blind hole, its side deleted", [] { return imported(solidOf(drilledAt(8, 8, 6, false))); }, holeSide, deleting, block});
  cases.push_back({"imported block, one vertical blend deleted", [] { return imported(solidOf(blendedBlock(width, height, Edges::Vertical, 3.0))); }, oneBlend,
                   deleting, threeOfFour(false)});
  cases.push_back({"imported block, one vertical chamfer deleted", [] { return imported(solidOf(blendedBlock(width, height, Edges::Vertical, 3.0, true))); },
                   oneChamfer, deleting, threeOfFour(true)});
  judgedAll("delete", cases);
}

TEST_CASE("a boss, a hole, a blend and a chamfer deleted by one face leave the faces and edges of the part without them", "[direct-corpus]") {
  const auto check = [](const kernel::Solid& after, double expected, int faces, int edges) {
    const auto stats = after.stats();
    CHECK(stats.valid);
    CHECK(after.lumps().size() == 1);
    CHECK_THAT(after.volume(), WithinRel(expected, 1e-9));
    CHECK(stats.faces == faces);
    CHECK(stats.edges == edges);
  };
  const auto inward = [](const kernel::Solid& s) {
    return facesWhere(s, [](const kernel::FaceGeometry& g) { return g.kind == kernel::FaceGeometry::Kind::Cylinder && g.inward; });
  };
  for (const bool fromStep : {false, true}) {
    INFO((fromStep ? "imported" : "modelled"));
    const auto made = [fromStep](const Document& document) { return fromStep ? imported(solidOf(document)) : solidOf(document); };
    const kernel::Solid boss = made(roundBossed(5, 6, 1.0));
    check(boss.facesDeleted(cylinders(boss, 5.0)), blockVolume, 6, 12);
    const kernel::Solid hole = made(drilledAt(8, 8, 6, false));
    check(hole.facesDeleted(inward(hole)), blockVolume, 6, 12);
    for (const bool chamfer : {false, true}) {
      const Document four = blendedBlock(width, height, Edges::Vertical, 3.0, chamfer);
      const kernel::Solid edged = made(four);
      const Ids all = chamfer ? facesWhere(edged, [](const kernel::FaceGeometry& g) {
        return g.kind == kernel::FaceGeometry::Kind::Plane && std::abs(g.direction[0]) > 1e-3 && std::abs(g.direction[1]) > 1e-3;
      })
                              : cylinders(edged, 3.0);
      REQUIRE(all.size() == 4);
      check(edged.facesDeleted(Ids{all.front()}), blockVolume - 0.75 * (blockVolume - volume(four)), 9, 21);
    }
  }
}

TEST_CASE("blends meeting at corners are rebuilt round a face moved, the corners keeping their names", "[direct-corpus]") {
  const kernel::Solid before = solidOf(blendedBlock(width, height, Edges::All, 2.0));
  const kernel::Solid after = movedBy(before, rightOf(before), 6.0, 0.0, 0.0);
  const Document remodelled = blendedBlock(width + 6.0, height, Edges::All, 2.0);
  CHECK_THAT(after.volume(), WithinRel(volume(remodelled), 1e-7));
  const auto stats = after.stats();
  CHECK(stats.valid);
  CHECK(stats.faces == remodelled.solid()->stats().faces);
  CHECK(stats.edges == remodelled.solid()->stats().edges);
  CHECK_THAT(stats.area, WithinRel(remodelled.solid()->stats().area, 1e-7));
  const auto names = after.faceNames();
  for (const std::string& name : before.faceNames()) {
    INFO(name);
    CHECK(std::find(names.begin(), names.end(), name) != names.end());
  }
}

TEST_CASE("the outer wall of a thin tube cannot be deleted, and its bore deleted leaves a rod", "[direct-corpus]") {
  Document tube;
  tube.add("sketch", circle(datum("XY"), 0.0, 0.0, 10.0));
  tube.add("extrude", {{"sketch", 1}, {"end", 20.0}});
  tube.add("sketch", circle(faceRef(top), 0.0, 0.0, 9.5));
  tube.add("extrude", {{"sketch", 3}, {"end", -20.0}, {"boolean", "subtract"}});
  for (const bool fromStep : {false, true}) {
    INFO((fromStep ? "imported" : "modelled"));
    const kernel::Solid solid = fromStep ? imported(solidOf(tube)) : solidOf(tube);
    REQUIRE(solid.stats().faces == 4);
    const auto wall = [&](bool inward) {
      return facesWhere(solid, [inward](const kernel::FaceGeometry& g) { return g.kind == kernel::FaceGeometry::Kind::Cylinder && g.inward == inward; });
    };
    REQUIRE(wall(false).size() == 1);
    REQUIRE(wall(true).size() == 1);
    CHECK_THROWS_WITH(solid.facesDeleted(wall(false)), Catch::Matchers::ContainsSubstring("cannot be deleted"));
    const kernel::Solid rod = solid.facesDeleted(wall(true));
    CHECK(rod.stats().valid);
    CHECK(rod.stats().faces == 3);
    CHECK(rod.stats().edges == 3);
    CHECK_THAT(rod.volume(), WithinRel(pi * 100.0 * 20.0, 1e-9));
  }
}

// The top's neighbours are square sides, a chamfer at 45 degrees and the wall of a through hole, all
// read back from a STEP file: moved, the top keeps every face and edge, the chamfer narrows or widens
// it by one per unit, the hole runs on, and the faces away from it are left as they were.
TEST_CASE("a planar face of an imported part moves with only its neighbours rebuilt", "[direct-corpus]") {
  Document document = drilledAt(8, 8, 6, true);
  document.add("chamfer", {{"edges", edgesWith(document, "extrude:2:end", "extrude:2:side:12")}, {"distance", 10.0}});
  const kernel::Solid before = imported(solidOf(document));
  const double hole = 9.0 * pi;
  REQUIRE_THAT(before.volume(), WithinRel(blockVolume - 50.0 * depth - hole * height, 1e-7));
  const Ids topIds = topOf(before);
  REQUIRE(topIds.size() == 1);
  const auto stats = before.stats();
  const std::string topName = before.faceNames()[topIds.front() - 1];
  const auto areaOf = [](const kernel::Solid& solid, const std::string& name) {
    const auto id = solid.faceByName(name);
    REQUIRE(id.has_value());
    return solid.faceGeometry(id.value(), true).area;
  };
  // The bottom and the right side, below the chamfer, touch no edge of the top.
  std::vector<std::pair<std::string, double>> away;
  for (const Ids& ids : {planes(before, {0.0, 0.0, -1.0}, 0.0), rightOf(before)}) {
    REQUIRE(ids.size() == 1);
    const std::string name = before.faceNames()[ids.front() - 1];
    away.emplace_back(name, areaOf(before, name));
  }
  for (const double rise : {3.0, -4.0}) {
    INFO(rise);
    const kernel::Solid after = movedBy(before, topIds, 0.0, 0.0, rise);
    const double gained = depth * (30.0 * rise - rise * rise / 2.0) - hole * rise;
    CHECK_THAT(after.volume(), WithinRel(before.volume() + gained, 1e-7));
    const auto now = after.stats();
    CHECK(now.valid);
    CHECK(now.faces == stats.faces);
    CHECK(now.edges == stats.edges);
    CHECK(now.vertices == stats.vertices);
    const std::uint32_t top = after.faceByName(topName).value_or(0);
    REQUIRE(top != 0);
    CHECK_THAT(after.faceGeometry(top, false).point[2], WithinAbs(height + rise, 1e-9));
    CHECK_THAT(areaOf(after, topName), WithinRel((30.0 - rise) * depth - hole, 1e-7));
    for (const auto& [name, area] : away) {
      INFO(name);
      CHECK_THAT(areaOf(after, name), WithinRel(area, 1e-9));
    }
    const auto names = after.faceNames();
    const auto known = before.faceNames();
    CHECK(std::set<std::string>(names.begin(), names.end()) == std::set<std::string>(known.begin(), known.end()));
  }
}

// The front right corner of the top is all that is left of the vertical edge there once the block is
// trimmed by a plane through it and two points 10 from the foot of that edge: the trimmed face meets
// the top at that corner alone. Moved down, the top gains an edge on that face, which gains one too.
TEST_CASE("a planar face moves past a corner where two edges leave it, an edge added on the face between them", "[direct-corpus]") {
  constexpr double cut = 10.0;
  Document document = blockOf(width, depth, height);
  document.add("datumPlane", {{"type", "threePoints"}, {"points", {at(width, depth, height), at(width, depth - cut, 0.0), at(width - cut, depth, 0.0)}}});
  document.add("trimBody", {{"plane", featureRef(3)}});
  const kernel::Solid before = imported(solidOf(document));
  const double corner = cut * cut * height / 6.0;
  REQUIRE_THAT(before.volume(), WithinRel(blockVolume - corner, 1e-7));
  const Ids topIds = topOf(before);
  REQUIRE(topIds.size() == 1);
  const std::string topName = before.faceNames()[topIds.front() - 1];
  const auto stats = before.stats();
  REQUIRE(stats.faces == 7);
  for (const double rise : {-3.0, -8.0}) {
    INFO(rise);
    const kernel::Solid after = movedBy(before, topIds, 0.0, 0.0, rise);
    // What stays trimmed is the corner below the new top: the whole tetrahedron less its tip above.
    const double low = height + rise;
    const double tip = cut * (-rise) / height;
    CHECK_THAT(after.volume(), WithinRel(width * depth * low - corner + tip * tip * (-rise) / 6.0, 1e-7));
    const auto now = after.stats();
    CHECK(now.valid);
    CHECK(now.faces == stats.faces);
    CHECK(now.edges == stats.edges + 1);
    CHECK(now.vertices == stats.vertices + 1);
    const std::uint32_t top = after.faceByName(topName).value_or(0);
    REQUIRE(top != 0);
    CHECK_THAT(after.faceGeometry(top, false).point[2], WithinAbs(low, 1e-9));
    CHECK_THAT(after.faceGeometry(top, true).area, WithinRel(width * depth - tip * tip / 2.0, 1e-7));
  }
}

// The rim of a through hole chamfered at 45 degrees: the cone around it is extended or cut short by
// the top moved, its circle growing or shrinking by the distance.
TEST_CASE("a planar face moves with the cone round a closed edge of it extended or cut short", "[direct-corpus]") {
  constexpr double radius = 3.0;
  constexpr double rim = 1.0;
  Document document = drilledAt(20, 12.5, 2.0 * radius, true);
  document.add("chamfer", {{"edges", edgesWith(document, "extrude:2:end", "hole:4")}, {"distance", rim}});
  const kernel::Solid before = imported(solidOf(document));
  const double wide = radius + rim;
  const double countersink = pi * rim / 3.0 * (wide * wide + wide * radius + radius * radius);
  REQUIRE_THAT(before.volume(), WithinRel(blockVolume - pi * radius * radius * (height - rim) - countersink, 1e-7));
  const Ids topIds = topOf(before);
  REQUIRE(topIds.size() == 1);
  const std::string topName = before.faceNames()[topIds.front() - 1];
  const auto stats = before.stats();
  for (const double rise : {2.0, -0.5}) {
    INFO(rise);
    const kernel::Solid after = movedBy(before, topIds, 0.0, 0.0, rise);
    const double now = wide + rise;
    const double gained = width * depth * rise - pi * rise / 3.0 * (wide * wide + wide * now + now * now);
    CHECK_THAT(after.volume(), WithinRel(before.volume() + gained, 1e-7));
    const auto counted = after.stats();
    CHECK(counted.valid);
    CHECK(counted.faces == stats.faces);
    CHECK(counted.edges == stats.edges);
    CHECK(counted.vertices == stats.vertices);
    const std::uint32_t top = after.faceByName(topName).value_or(0);
    REQUIRE(top != 0);
    CHECK_THAT(after.faceGeometry(top, true).area, WithinRel(width * depth - pi * now * now, 1e-7));
  }
}

// Moved out past the walls that rise from it, a floor takes them through and they come back beyond
// in their own planes, facing the other way: a notch floor raised above the top leaves a step up,
// a pocket floor raised above the top a boss on the same outline.
TEST_CASE("a floor moved out past its walls takes them through to the other side", "[direct-corpus]") {
  const auto areaOf = [](const kernel::Solid& solid, const std::string& name) {
    const auto id = solid.faceByName(name);
    REQUIRE(id.has_value());
    return solid.faceGeometry(id.value(), true).area;
  };
  const auto nameAt = [](const kernel::Solid& solid, const Ids& ids) {
    REQUIRE(ids.size() == 1);
    return solid.faceNames()[ids.front() - 1];
  };
  SECTION("a notch floor raised 4 above the top") {
    const kernel::Solid before = imported(solidOf(notched(10)));
    REQUIRE_THAT(before.volume(), WithinRel(blockVolume - 20.0 * depth * 10.0, 1e-7));
    const std::string floor = nameAt(before, planes(before, {0.0, 0.0, 1.0}, 10.0));
    const std::string riser = nameAt(before, planes(before, {1.0, 0.0, 0.0}, 20.0));
    const std::string upper = nameAt(before, planes(before, {0.0, 0.0, 1.0}, height));
    const auto stats = before.stats();
    const kernel::Solid after = movedBy(before, planes(before, {0.0, 0.0, 1.0}, 10.0), 0.0, 0.0, 14.0);
    CHECK_THAT(after.volume(), WithinRel(blockVolume + 20.0 * depth * 4.0, 1e-7));
    const auto now = after.stats();
    CHECK(now.valid);
    CHECK(now.faces == stats.faces);
    CHECK(now.edges == stats.edges);
    CHECK(now.vertices == stats.vertices);
    CHECK(nameAt(after, planes(after, {0.0, 0.0, 1.0}, height + 4.0)) == floor);
    CHECK(nameAt(after, planes(after, {-1.0, 0.0, 0.0}, -20.0)) == riser);
    CHECK_THAT(areaOf(after, riser), WithinRel(4.0 * depth, 1e-7));
    CHECK_THAT(areaOf(after, floor), WithinRel(20.0 * depth, 1e-7));
    CHECK_THAT(areaOf(after, upper), WithinRel(20.0 * depth, 1e-7));
    const kernel::Solid back = imported(after);
    CHECK_THAT(back.volume(), WithinRel(after.volume(), 1e-7));
    CHECK(back.stats().faces == stats.faces);
  }
  SECTION("a pocket floor raised 2 above the top") {
    const kernel::Solid before = imported(solidOf(pocketed(30, 4)));
    REQUIRE_THAT(before.volume(), WithinRel(blockVolume - 200.0 * 4.0, 1e-7));
    const Ids floorIds = planes(before, {0.0, 0.0, 1.0}, height - 4.0);
    const std::string floor = nameAt(before, floorIds);
    const std::string upper = nameAt(before, planes(before, {0.0, 0.0, 1.0}, height));
    const std::string wall = nameAt(before, planes(before, {-1.0, 0.0, 0.0}, -30.0));
    const auto stats = before.stats();
    const kernel::Solid after = movedBy(before, floorIds, 0.0, 0.0, 6.0);
    CHECK_THAT(after.volume(), WithinRel(blockVolume + 200.0 * 2.0, 1e-7));
    const auto now = after.stats();
    CHECK(now.valid);
    CHECK(now.faces == stats.faces);
    CHECK(now.edges == stats.edges);
    CHECK(now.vertices == stats.vertices);
    CHECK(nameAt(after, planes(after, {0.0, 0.0, 1.0}, height + 2.0)) == floor);
    CHECK(nameAt(after, planes(after, {1.0, 0.0, 0.0}, 30.0)) == wall);
    CHECK_THAT(areaOf(after, wall), WithinRel(2.0 * 10.0, 1e-7));
    CHECK_THAT(areaOf(after, floor), WithinRel(200.0, 1e-7));
    CHECK_THAT(areaOf(after, upper), WithinRel(width * depth - 200.0, 1e-7));
    const kernel::Solid back = imported(after);
    CHECK_THAT(back.volume(), WithinRel(after.volume(), 1e-7));
    CHECK(back.stats().edges == stats.edges);
  }
  SECTION("a round pocket floor raised 2 above the top") {
    Document document = blockOf(width, depth, height);
    document.add("sketch", circle(faceRef(top), 20.0, 12.5, 5.0));
    document.add("extrude", {{"sketch", 3}, {"end", -4.0}, {"boolean", "subtract"}});
    const kernel::Solid before = imported(solidOf(document));
    const double disc = pi * 25.0;
    REQUIRE_THAT(before.volume(), WithinRel(blockVolume - disc * 4.0, 1e-7));
    const Ids floorIds = planes(before, {0.0, 0.0, 1.0}, height - 4.0);
    const std::string floor = nameAt(before, floorIds);
    const std::string wall = nameAt(before, cylinders(before, 5.0));
    const auto stats = before.stats();
    const kernel::Solid after = movedBy(before, floorIds, 0.0, 0.0, 6.0);
    CHECK_THAT(after.volume(), WithinRel(blockVolume + disc * 2.0, 1e-7));
    const auto now = after.stats();
    CHECK(now.valid);
    CHECK(now.faces == stats.faces);
    CHECK(now.edges == stats.edges);
    CHECK(now.vertices == stats.vertices);
    CHECK(nameAt(after, planes(after, {0.0, 0.0, 1.0}, height + 2.0)) == floor);
    const Ids round = cylinders(after, 5.0);
    CHECK(nameAt(after, round) == wall);
    CHECK_FALSE(after.faceGeometry(round.front(), true).inward);
    CHECK_THAT(areaOf(after, wall), WithinRel(2.0 * pi * 5.0 * 2.0, 1e-7));
    CHECK_THAT(areaOf(after, floor), WithinRel(disc, 1e-7));
  }
}

namespace {

// A prism 20 deep of a closed polygon drawn on XY, its corners in order.
Document prismOf(const std::vector<std::array<double, 2>>& corners) {
  Json sketch = emptySketch(datum("XY"));
  const auto count = static_cast<std::uint32_t>(corners.size());
  for (std::uint32_t k = 0; k < count; ++k) {
    sketch["entities"].push_back(point(k + 1, corners[k][0], corners[k][1]));
  }
  for (std::uint32_t k = 0; k < count; ++k) {
    sketch["entities"].push_back(line(k + 101, k + 1, (k + 1) % count + 1));
  }
  Document document;
  document.add("sketch", sketch);
  document.add("extrude", {{"sketch", 1}, {"end", 20.0}});
  return document;
}

}  // namespace

// The neighbours of the face deleted, prolonged, close past faces that are not theirs: a tooth hanging
// into the corner they make, a groove whose walls meet under its floor.
TEST_CASE("a face deleted where its neighbours close past other faces adds or cuts the column they bound", "[direct-corpus]") {
  const auto check = [](const kernel::Solid& after, double expected, int faces, int edges) {
    const auto stats = after.stats();
    CHECK(stats.valid);
    CHECK(after.lumps().size() == 1);
    CHECK_THAT(after.volume(), WithinRel(expected, 1e-7));
    CHECK(stats.faces == faces);
    CHECK(stats.edges == edges);
  };
  // The corner of the wall x = 60 and the top y = 20 is cut by the face from (60, 10) to (40, 20); a
  // tooth 2 wide hangs from an overhang to y = 17 inside the corner, short of the face. The corner comes
  // back, 100 x 20, less the 6 x 20 of the tooth already there, and leaves a tunnel under the overhang.
  const Document toothed = prismOf({{0, 0}, {60, 0}, {60, 10}, {40, 20}, {35, 20}, {35, 26}, {50, 26}, {50, 17}, {52, 17}, {52, 26},
                                    {58, 26}, {58, 30}, {32, 30}, {32, 20}, {0, 20}});
  // A groove with walls from (40, 30) and (20, 30) down to a floor 8 wide at y = 18: deleted, the floor
  // gives way to the walls meeting at (30, 10).
  const Document grooved = prismOf({{0, 0}, {60, 0}, {60, 30}, {40, 30}, {34, 18}, {26, 18}, {20, 30}, {0, 30}});
  for (const bool fromStep : {false, true}) {
    INFO((fromStep ? "imported" : "modelled"));
    const kernel::Solid tooth = fromStep ? imported(solidOf(toothed)) : solidOf(toothed);
    REQUIRE_THAT(tooth.volume(), WithinRel(1240.0 * 20.0, 1e-9));
    const Ids slanted = facesWhere(tooth, [](const kernel::FaceGeometry& g) {
      return g.kind == kernel::FaceGeometry::Kind::Plane && std::abs(g.direction[0]) > 0.1 && std::abs(g.direction[1]) > 0.1;
    });
    REQUIRE(slanted.size() == 1);
    check(tooth.facesDeleted(slanted), (1240.0 + 100.0 - 6.0) * 20.0, 16, 42);
    const kernel::Solid groove = fromStep ? imported(solidOf(grooved)) : solidOf(grooved);
    const Ids floor = facesWhere(groove, [](const kernel::FaceGeometry& g) {
      return g.kind == kernel::FaceGeometry::Kind::Plane && std::abs(g.direction[1]) > 0.99 && std::abs(g.point[1] - 18.0) < 1e-6;
    });
    REQUIRE(floor.size() == 1);
    check(groove.facesDeleted(floor), (1632.0 - 32.0) * 20.0, 9, 21);
  }
}

// Where the neighbours of the face deleted rise on one side and fall on the other, or the face is a
// cylinder, the column they bound is taken on the one side where they close it.
TEST_CASE("a face deleted between neighbours both ways, or curved, takes the side its neighbours close", "[direct-corpus]") {
  const auto check = [](const kernel::Solid& after, double expected, int faces, int edges) {
    const auto stats = after.stats();
    CHECK(stats.valid);
    CHECK(after.lumps().size() == 1);
    CHECK_THAT(after.volume(), WithinRel(expected, 1e-7));
    CHECK(stats.faces == faces);
    CHECK(stats.edges == edges);
  };
  // The floor y = 20 from x = 40 to 50 falls at x = 40 to (38, 10) and rises at x = 50 under an overhang
  // to (42, 40), a tooth 2 high hanging from it at y = 28. Deleted, the two meet at (130/3, 110/3) over
  // the floor: the triangle of 250/3 comes back less the 4.8 of the tooth, a profile of 7 sides.
  const Document stepped = prismOf({{0, 0}, {60, 0}, {60, 40}, {42, 40}, {46, 30}, {44, 30}, {44, 28}, {46.8, 28}, {50, 20}, {40, 20},
                                    {38, 10}, {0, 10}});
  // The tooth case with the slanted face replaced by a quarter circle about (55, 25) from (40, 20) to
  // (60, 10), dipping under the chord: the corner comes back as with the slanted face.
  Json sketch = emptySketch(datum("XY"));
  const std::vector<std::array<double, 2>> corners{{0, 0},  {60, 0},  {60, 10}, {40, 20}, {35, 20}, {35, 26}, {50, 26}, {50, 17},
                                                   {52, 17}, {52, 26}, {58, 26}, {58, 30}, {32, 30}, {32, 20}, {0, 20}};
  const auto count = static_cast<std::uint32_t>(corners.size());
  for (std::uint32_t k = 0; k < count; ++k) {
    sketch["entities"].push_back(point(k + 1, corners[k][0], corners[k][1]));
  }
  sketch["entities"].push_back(point(100, 55, 25));
  for (std::uint32_t k = 0; k < count; ++k) {
    if (k == 2) {
      sketch["entities"].push_back({{"id", 103}, {"type", "arc"}, {"center", 100}, {"p1", 4}, {"p2", 3}});
    } else {
      sketch["entities"].push_back(line(k + 101, k + 1, (k + 1) % count + 1));
    }
  }
  Document rounded;
  rounded.add("sketch", sketch);
  rounded.add("extrude", {{"sketch", 1}, {"end", 20.0}});
  const double segment = 125.0 * (std::numbers::pi / 2.0 - 1.0);
  for (const bool fromStep : {false, true}) {
    INFO((fromStep ? "imported" : "modelled"));
    const kernel::Solid step = fromStep ? imported(solidOf(stepped)) : solidOf(stepped);
    REQUIRE_THAT(step.volume(), WithinRel(1094.8 * 20.0, 1e-9));
    const Ids floor = facesWhere(step, [](const kernel::FaceGeometry& g) {
      return g.kind == kernel::FaceGeometry::Kind::Plane && std::abs(g.direction[1]) > 0.99 && std::abs(g.point[1] - 20.0) < 1e-6;
    });
    REQUIRE(floor.size() == 1);
    check(step.facesDeleted(floor), 3520.0 / 3.0 * 20.0, 9, 21);
    const kernel::Solid round = fromStep ? imported(solidOf(rounded)) : solidOf(rounded);
    REQUIRE_THAT(round.volume(), WithinRel((1240.0 - segment) * 20.0, 1e-9));
    const Ids arc = facesWhere(round, [](const kernel::FaceGeometry& g) { return g.kind == kernel::FaceGeometry::Kind::Cylinder; });
    REQUIRE(arc.size() == 1);
    check(round.facesDeleted(arc), (1240.0 + 100.0 - 6.0) * 20.0, 16, 42);
  }
}

// Neighbours all square to the face deleted run along its normal up to the first faces they meet.
TEST_CASE("a face deleted between square neighbours takes its prism up to the faces they meet", "[direct-corpus]") {
  const auto check = [](const kernel::Solid& after, double expected, int faces, int edges) {
    const auto stats = after.stats();
    CHECK(stats.valid);
    CHECK(after.lumps().size() == 1);
    CHECK_THAT(after.volume(), WithinRel(expected, 1e-7));
    CHECK(stats.faces == faces);
    CHECK(stats.edges == edges);
  };
  // A frame round a cavity whose only opening is a gap from x = 15 to 20 in its top; the end x = 20 of
  // the top bar faces the tongue x = 15 across it. Deleted, the bar runs on to the tongue, closing the
  // cavity into an L-shaped tunnel along z: 825 + 25 in section.
  const Document gapped = prismOf({{0, 0}, {60, 0}, {60, 30}, {20, 30}, {20, 25}, {55, 25}, {55, 5}, {5, 5}, {5, 20}, {15, 20}, {15, 30}, {0, 30}});
  for (const bool fromStep : {false, true}) {
    INFO((fromStep ? "imported" : "modelled"));
    const auto made = [fromStep](const Document& document) { return fromStep ? imported(solidOf(document)) : solidOf(document); };
    // The floor of a blind pocket 20 x 10, 6 deep: deleted, the pocket goes through the block.
    const kernel::Solid pocket = made(pocketed(30.0, 6.0));
    const Ids floor = planes(pocket, {0, 0, 1}, height - 6.0);
    REQUIRE(floor.size() == 1);
    check(pocket.facesDeleted(floor), blockVolume - 20.0 * 10.0 * height, 10, 24);
    // The top of the block: its sides prolonged never meet.
    CHECK_THROWS_WITH(pocket.facesDeleted(planes(pocket, {0, 0, 1}, height)), Catch::Matchers::ContainsSubstring("never meet"));
    const kernel::Solid frame = made(gapped);
    REQUIRE_THAT(frame.volume(), WithinRel(825.0 * 20.0, 1e-9));
    const Ids end = planes(frame, {-1, 0, 0}, -20.0);
    REQUIRE(end.size() == 1);
    check(frame.facesDeleted(end), 850.0 * 20.0, 12, 30);
  }
}

// A cap closes the wound the neighbours alone never close: blends tangent to a flat top are trimmed
// to it, the walls of a groove prolonged down to it, the sides of a block up to it.
TEST_CASE("a face deleted with a cap is closed by the cap", "[direct-corpus]") {
  const auto check = [](const kernel::Solid& after, double expected, int faces, int edges) {
    const auto stats = after.stats();
    CHECK(stats.valid);
    CHECK(after.lumps().size() == 1);
    CHECK_THAT(after.volume(), WithinRel(expected, 1e-7));
    CHECK(stats.faces == faces);
    CHECK(stats.edges == edges);
  };
  const auto at = [](std::array<double, 3> origin, std::array<double, 3> normal) {
    kernel::Frame frame;
    frame.origin = origin;
    frame.normal = normal;
    return std::optional<kernel::Frame>(frame);
  };
  const auto flatTop = [](const kernel::Solid& solid, double z) {
    return facesWhere(solid, [z](const kernel::FaceGeometry& g) {
      return g.kind == kernel::FaceGeometry::Kind::Plane && g.direction[2] > 0.99 && std::abs(g.point[2] - z) < 1e-6;
    });
  };
  // Block 40 x 25 x 10, its four top edges blended 3: the blends run from z = 7 to the flat top.
  const double r = 3.0;
  const Document blended = blendedBlock(40.0, 10.0, Edges::Top, r);
  // Cut at z = 8, the section at 7 + t is 40 x 25 narrowed by e = r - sqrt(r^2 - t^2) on each side;
  // s is the integral of sqrt(r^2 - t^2) over t in [0, 1].
  const double s = 0.5 * std::sqrt(8.0) + 4.5 * std::asin(1.0 / 3.0);
  const double band = 1000.0 - 130.0 * (r - s) + 4.0 * (2.0 * r * r - 2.0 * r * s - 1.0 / 3.0);
  // A groove with walls from (40, 30) and (20, 30) down to a floor 8 wide at y = 18.
  const Document grooved = prismOf({{0, 0}, {60, 0}, {60, 30}, {40, 30}, {34, 18}, {26, 18}, {20, 30}, {0, 30}});
  const Document block = blockOf(40.0, 25.0, 10.0);
  for (const bool fromStep : {false, true}) {
    INFO((fromStep ? "imported" : "modelled"));
    const kernel::Solid rounded = fromStep ? imported(solidOf(blended)) : solidOf(blended);
    const Ids flat = flatTop(rounded, 10.0);
    REQUIRE(flat.size() == 1);
    CHECK_THROWS(rounded.facesDeleted(flat));
    // At the blends' far tangency they go whole: the block 7 high is left.
    check(rounded.facesDeleted(flat, at({0, 0, 7}, {0, 0, 1})), 40.0 * 25.0 * 7.0, 6, 12);
    // Through the blends, a band of them stays under the cap.
    check(rounded.facesDeleted(flat, at({5, 5, 8}, {0, 0, -1})), 7000.0 + band, 10, 20);
    // A cap in the plane of the face closes nothing.
    CHECK_THROWS(rounded.facesDeleted(flat, at({0, 0, 10}, {0, 0, 1})));
    // The walls of the groove meet at y = 10 under the floor; a cap at y = 14 ends them 4 apart.
    const kernel::Solid groove = fromStep ? imported(solidOf(grooved)) : solidOf(grooved);
    const Ids floor = facesWhere(groove, [](const kernel::FaceGeometry& g) {
      return g.kind == kernel::FaceGeometry::Kind::Plane && std::abs(g.direction[1]) > 0.99 && std::abs(g.point[1] - 18.0) < 1e-6;
    });
    REQUIRE(floor.size() == 1);
    check(groove.facesDeleted(floor, at({0, 14, 0}, {0, 1, 0})), (1632.0 - 24.0) * 20.0, 10, 24);
    // A cap 2 above the floor fills the groove up to it, 10 wide there.
    check(groove.facesDeleted(floor, at({0, 20, 0}, {0, 1, 0})), (1632.0 + 18.0) * 20.0, 10, 24);
    // The top of a block, its sides square to it, prolonged up to a cap at z = 12 or trimmed at z = 8.
    const kernel::Solid box = fromStep ? imported(solidOf(block)) : solidOf(block);
    const Ids lid = flatTop(box, 10.0);
    REQUIRE(lid.size() == 1);
    check(box.facesDeleted(lid, at({0, 0, 12}, {0, 0, 1})), 40.0 * 25.0 * 12.0, 6, 12);
    check(box.facesDeleted(lid, at({0, 0, 8}, {0, 0, 1})), 40.0 * 25.0 * 8.0, 6, 12);
  }
  // As a feature, the cap a datum plane 7 above the base.
  Document feature = blendedBlock(40.0, 10.0, Edges::Top, r);
  feature.add("datumPlane", {{"type", "xcyc"}, {"distance", 7.0}});
  feature.add("deleteFace", {{"faces", {top}}, {"cap", featureRef(4)}});
  check(solidOf(feature), 7000.0, 6, 12);
}
