// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <set>
#include <tuple>

#include "wireframe_support.hpp"

using namespace support;

namespace {

const char* const top = "extrude:2:end";
const double tan30 = std::tan(pi / 6.0);

Json threadsOf(const Document& document) { return document.state()["bodies"][0]["threads"]; }

// What a groove of the 60 degree basic profile takes from a cylinder of radius `face` over `length`,
// when it runs out past both ends: `length / pitch` turns of 2 pi times the first moment of the part
// of its section inside the material. Round a shaft the groove is 7P/8 wide at the major diameter and
// narrows inwards; in a hole it is P/8 wide at the major diameter and widens inwards.
double grooveVolume(bool internal, double major, double minor, double pitch, double face, double length) {
  const double crest = major / 2.0;
  const auto width = [&](double r) { return internal ? pitch / 8.0 + 2.0 * (crest - r) * tan30 : 7.0 * pitch / 8.0 - 2.0 * (crest - r) * tan30; };
  const double low = internal ? face : minor / 2.0;
  const double high = internal ? crest : std::min(face, crest);
  constexpr int steps = 2000;
  double moment = 0.0;
  for (int k = 0; k < steps; ++k) {
    const double r = low + (high - low) * (k + 0.5) / steps;
    moment += r * width(r) * (high - low) / steps;
  }
  return length / pitch * 2.0 * pi * moment;
}

// How much of the points along a line at `radius` on one side of the Z axis are, a quarter turn
// further round, inside the body exactly when they are a quarter of a pitch further along `shift`:
// a right-handed thread advances as it turns counter-clockwise about +Z.
double screwAgreement(const kernel::Solid& solid, double radius, double from, double to, double shift) {
  int same = 0;
  int count = 0;
  for (int k = 0; from + 0.037 * k < to; ++k) {
    const double z = from + 0.037 * k;
    same += solid.encloses({radius, 0.0, z}) == solid.encloses({0.0, radius, z + shift}) ? 1 : 0;
    ++count;
  }
  return static_cast<double>(same) / count;
}

// What the faces of a solid descend from: their names up to what tells pieces apart.
std::set<std::string> originsOf(const kernel::Solid& solid) {
  std::set<std::string> origins;
  for (const std::string& name : solid.faceNames()) {
    origins.insert(name.substr(0, name.find_first_of(";#")));
  }
  return origins;
}

Document shaft(double diameter, double height) {
  Document document;
  document.add("cylinder", {{"diameter", diameter}, {"height", height}});
  return document;
}

// A block of the given height with a hole drilled through it at its middle.
Document drilled(double diameter, double tall) {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, width, depth));
  document.add("extrude", {{"sketch", 1}, {"end", tall}});
  document.add("sketch", points(faceRef(top), {{20.0, 12.5}}));
  document.add("hole", {{"sketch", 3}, {"diameter", diameter}, {"depthLimit", "throughBody"}});
  return document;
}

}  // namespace

TEST_CASE("a detailed thread cuts the groove of its profile round a shaft: M6x20 and M10x30, both hands", "[thread-detailed]") {
  for (const auto& [size, diameter, pitch, length] : {std::tuple{"M6", 6.0, 1.0, 20.0}, std::tuple{"M10", 10.0, 1.5, 30.0}}) {
    for (const char* hand : {"right", "left"}) {
      CAPTURE(size, hand);
      Document document = shaft(diameter, length);
      const double before = volume(document);
      document.add("thread", {{"face", faceRef("cylinder:1:wall")}, {"type", "detailed"}, {"handedness", hand}});
      REQUIRE(errorOf(document, 2).empty());
      const Json thread = infoOf(document, 2)["thread"];
      CHECK(thread["callout"] == size);
      CHECK(thread["type"] == "detailed");
      CHECK(thread["handedness"] == hand);
      const double minor = diameter - 1.226869 * pitch;
      CHECK_THAT(thread["minorDiameter"].get<double>(), WithinRel(minor, 1e-9));
      const double removed = before - volume(document);
      CHECK_THAT(removed, WithinRel(grooveVolume(false, diameter, minor, pitch, diameter / 2.0, length), 0.01));
      const kernel::ShapeStats stats = document.solid()->stats();
      CHECK(stats.valid);
      CHECK(document.solid()->lumps().size() == 1);
      // The two ends, the helical crest left of the wall, the two flanks and the root, in pieces of half
      // a turn; nothing of the section that stands outside the shaft.
      CHECK(originsOf(*document.solid()) == std::set<std::string>{"cylinder:1:start", "cylinder:1:end", "cylinder:1:wall", "thread:2:flank:1", "thread:2:flank:2", "thread:2:flank:6"});
      const double halfTurns = 2.0 * (length / pitch + 2.0);
      CHECK(stats.faces >= 6);
      CHECK(stats.faces <= 4 + 4 * halfTurns);
      CHECK(stats.edges >= 9);
      // A detailed thread is geometry: no symbolic thread is drawn for it.
      CHECK(threadsOf(document).empty());
      checkSound(document);
    }
  }
}

TEST_CASE("a detailed thread cuts the groove of its profile in a hole: M6x20 and M10x30, both hands", "[thread-detailed]") {
  for (const auto& [size, tapDrill, pitch, tall] : {std::tuple{"M6", 5.0, 1.0, 20.0}, std::tuple{"M10", 8.5, 1.5, 30.0}}) {
    for (const char* hand : {"right", "left"}) {
      CAPTURE(size, hand);
      Document document = drilled(tapDrill, tall);
      const double before = volume(document);
      document.add("thread", {{"face", faceRef("hole:4:1:wall")}, {"type", "detailed"}, {"handedness", hand}});
      REQUIRE(errorOf(document, 5).empty());
      const Json thread = infoOf(document, 5)["thread"];
      CHECK(thread["callout"] == size);
      CHECK(thread["internal"] == true);
      const double major = std::stod(std::string(size).substr(1));
      CHECK_THAT(before - volume(document), WithinRel(grooveVolume(true, major, major - 1.082532 * pitch, pitch, tapDrill / 2.0, tall), 0.01));
      const kernel::ShapeStats stats = document.solid()->stats();
      CHECK(stats.valid);
      CHECK(document.solid()->lumps().size() == 1);
      // The six faces of the block, the helical crest left of the bore, the two flanks and the root.
      const std::set<std::string> origins = originsOf(*document.solid());
      for (const char* name : {"hole:4:1:wall", "thread:5:flank:3", "thread:5:flank:4", "thread:5:flank:5"}) {
        CHECK(origins.contains(name));
      }
      CHECK(!origins.contains("thread:5:flank:1"));
      const double halfTurns = 2.0 * (tall / pitch + 2.0);
      CHECK(stats.faces >= 10);
      CHECK(stats.faces <= 8 + 4 * halfTurns);
      CHECK(threadsOf(document).empty());
      checkSound(document);
    }
  }
}

TEST_CASE("a left-handed detailed thread turns the other way, and refusals say why", "[thread-detailed]") {
  Document right = shaft(10.0, 10.0);
  right.add("thread", {{"face", faceRef("cylinder:1:wall")}, {"type", "detailed"}});
  Document left = shaft(10.0, 10.0);
  left.add("thread", {{"face", faceRef("cylinder:1:wall")}, {"type", "detailed"}, {"handedness", "left"}});
  REQUIRE(errorOf(left, 2).empty());
  CHECK(infoOf(left, 2)["thread"]["handedness"] == "left");
  CHECK_THAT(volume(left), WithinRel(volume(right), 1e-4));
  CHECK(left.solid()->stats().valid);
  // Between the root and the crest, a quarter turn about +Z is a quarter pitch along +Z on a right-handed
  // thread, along -Z on a left-handed one.
  const double radius = (10.0 - 1.226869 * 1.5 + 10.0) / 4.0;
  CHECK(screwAgreement(*right.solid(), radius, 3.0, 7.0, 1.5 / 4.0) > 0.95);
  CHECK(screwAgreement(*right.solid(), radius, 3.0, 7.0, -1.5 / 4.0) < 0.6);
  CHECK(screwAgreement(*left.solid(), radius, 3.0, 7.0, -1.5 / 4.0) > 0.95);
  CHECK(screwAgreement(*left.solid(), radius, 3.0, 7.0, 1.5 / 4.0) < 0.6);

  CHECK(contains(refusal([&] { right.update(2, {{"face", faceRef("cylinder:1:wall")}, {"type", "detailed"}, {"starts", 2}}); }), "one start"));
  CHECK(contains(refusal([&] { right.update(2, {{"face", faceRef("cylinder:1:wall")}, {"type", "detailed"}, {"majorDiameter", 10.0}, {"pitch", 2.0}, {"form", "trapezoidal"}}); }),
                 "60 degree profile"));
  CHECK(contains(refusal([&] { right.update(2, {{"face", faceRef("cylinder:1:wall")}, {"type", "detailed"}, {"majorDiameter", 10.0}, {"pitch", 1.0}, {"minorDiameter", 7.0}}); }),
                 "too far under the major diameter"));
  CHECK(contains(refusal([&] { right.update(2, {{"face", faceRef("cylinder:1:wall")}, {"method", "drawn"}}); }), "cut, rolled, milled or ground"));
  CHECK(contains(refusal([&] { right.update(2, {{"face", faceRef("cylinder:1:wall")}, {"type", "cosmetic"}}); }), "unknown type of thread"));
}

TEST_CASE("a detailed thread on a boss stops short of the shoulder; a chamfer is cut at the free end", "[thread-detailed]") {
  Document document = block();
  document.add("boss", {{"face", faceRef(top)}, {"point", at(20.0, 12.5, 20.0)}, {"diameter", 10.0}, {"height", 12.0}});
  const double before = volume(document);
  document.add("thread", {{"face", faceRef("boss:3:wall")}, {"type", "detailed"}, {"startFace", faceRef("boss:3:end")}, {"chamfer", true}});
  REQUIRE(errorOf(document, 4).empty());
  const double minor = 10.0 - 1.226869 * 1.5;
  const double depth = 5.0 - minor / 2.0;
  // The chamfer: a cone 45 degrees from the face down to the root at the end of the boss.
  const double chamfer = pi * depth * depth * (5.0 - depth / 3.0);
  // The chamfer and the groove overlap within `depth` of the free end; the groove covers the boss fully
  // from there to a pitch short of the shoulder, and stops before it.
  const double removed = before - volume(document);
  CHECK(removed < chamfer + grooveVolume(false, 10.0, minor, 1.5, 5.0, 12.0));
  CHECK(removed > chamfer + grooveVolume(false, 10.0, minor, 1.5, 5.0, 12.0 - depth - 1.5));
  CHECK(document.solid()->stats().valid);
  // Nothing of the shoulder is cut, nor the boss just above it.
  for (int k = 0; k < 8; ++k) {
    CHECK(document.solid()->encloses({20.0 + 4.6 * std::cos(k * pi / 4.0), 12.5 + 4.6 * std::sin(k * pi / 4.0), 20.05}));
  }
  checkSound(document);
}

TEST_CASE("a symbolic thread keeps its method, its chamfer, and is saved and opened again", "[thread]") {
  Document document = shaft(10.0, 30.0);
  // From the face: a shaft turned a little under its nominal diameter takes the nearest size.
  document.update(1, {{"diameter", 9.8}, {"height", 30.0}});
  document.add("thread", {{"face", faceRef("cylinder:1:wall")}, {"method", "rolled"}, {"length", 15.0}, {"reverse", true}, {"chamfer", true}});
  REQUIRE(errorOf(document, 2).empty());
  Json thread = infoOf(document, 2)["thread"];
  CHECK(thread["callout"] == "M10");
  CHECK(thread["method"] == "rolled");
  CHECK(thread["type"] == "symbolic");
  CHECK(thread["chamfer"] == true);
  const double minor = 10.0 - 1.226869 * 1.5;
  const double depth = 4.9 - minor / 2.0;
  const double chamfer = pi * depth * depth * (4.9 - depth / 3.0);
  CHECK_THAT(pi * 4.9 * 4.9 * 30.0 - volume(document), WithinRel(chamfer, 1e-6));
  REQUIRE(threadsOf(document).size() == 1);
  CHECK(threadsOf(document)[0]["method"] == "rolled");

  const Document reopened = Document::load(document.save());
  CHECK(threadsOf(reopened) == threadsOf(document));
  CHECK_THAT(volume(reopened), WithinRel(volume(document), 1e-12));

  // A chamfer needs a free end: a boss stands on its block.
  Document boss = block();
  boss.add("boss", {{"face", faceRef(top)}, {"point", at(20.0, 12.5, 20.0)}, {"diameter", 10.0}, {"height", 12.0}});
  CHECK(contains(refusal([&] { boss.add("thread", {{"face", faceRef("boss:3:wall")}, {"startFace", faceRef(top)}, {"chamfer", true}}); }), "free end"));
}

TEST_CASE("a symbolic thread is put on the face of a body built without a history", "[thread]") {
  const kernel::Solid screw = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 4.0, 20.0, "screw");
  Json thread = model::symbolicThread(screw, "screw:wall", {{"size", "M8"}, {"length", 12.0}, {"startPoint", {0.0, 0.0, 20.0}}});
  CHECK(thread["callout"] == "M8");
  CHECK(thread["internal"] == false);
  CHECK(thread["type"] == "symbolic");
  CHECK_THAT(thread["pitch"].get<double>(), WithinRel(1.25, 1e-12));
  CHECK_THAT(thread["length"].get<double>(), WithinRel(12.0, 1e-12));
  CHECK_THAT(thread["start"][2].get<double>(), WithinAbs(20.0, 1e-9));
  CHECK_THAT(thread["end"][2].get<double>(), WithinAbs(8.0, 1e-9));
  CHECK(thread["faces"] == Json::array({"screw:wall"}));
  thread = model::symbolicThread(screw, "screw:wall", {{"majorDiameter", 8.0}, {"pitch", 1.0}, {"callout", "M8x1"}, {"handedness", "left"}});
  CHECK(thread["callout"] == "M8x1");
  CHECK(thread["handedness"] == "left");
  CHECK(thread["full"] == true);
  CHECK(contains(refusal([&] { (void)model::symbolicThread(screw, "screw:start", {{"size", "M8"}}); }), "cylindrical face"));
  CHECK(contains(refusal([&] { (void)model::symbolicThread(screw, "screw:nothing", {{"size", "M8"}}); }), "no face"));
}
