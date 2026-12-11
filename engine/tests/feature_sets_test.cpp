// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "modeling_support.hpp"

#include <catch2/matchers/catch_matchers_string.hpp>

using namespace support;

namespace {

const std::string frontRight = "edge(extrude:2:side:11|extrude:2:side:12)";
const std::string backRight = "edge(extrude:2:side:12|extrude:2:side:13)";
const std::string backLeft = "edge(extrude:2:side:13|extrude:2:side:14)";
const double blockArea = 2.0 * (width * depth + width * height + depth * height);

// What a symmetric chamfer of a vertical edge of the block changes in its area.
double chamferArea(double d) { return -d * d - 2.0 * d * height + d * std::numbers::sqrt2 * height; }

// A vertical edge of the block chamfered by `a` on one face and `b` on the other.
double asymmetricArea(double a, double b) { return -(a + b) * height - a * b + std::hypot(a, b) * height; }

void checkStats(const Document& document, double volumeWanted, double areaWanted, int faces, int edges) {
  const auto stats = document.solid()->stats();
  CHECK_THAT(stats.volume, WithinRel(volumeWanted, 1e-9));
  CHECK_THAT(stats.area, WithinRel(areaWanted, 1e-9));
  CHECK(stats.faces == faces);
  CHECK(stats.edges == edges);
  CHECK(stats.valid);
  checkSound(document);
}

}  // namespace

TEST_CASE("a chamfer holds several sets of edges, each with its distances, in one feature") {
  Document document = block();
  document.add("chamfer", {{"sets", {{{"edges", {frontRight}}, {"distance", 2.0}}, {{"edges", {backLeft}}, {"distance", "1 + 2"}}}}});
  checkStats(document, blockVolume - (2.0 + 4.5) * height, blockArea + chamferArea(2.0) + chamferArea(3.0), 8, 18);
  CHECK(hasFace(document, "chamfer:3:" + frontRight));
  CHECK(hasFace(document, "chamfer:3:" + backLeft));
  CHECK(infoOf(document, 3)["values"]["sets.1.distance"] == 3.0);

  // The cross section is the feature's; each set has its own distances.
  document.update(3, {{"crossSection", "asymmetric"},
                      {"sets", {{{"edges", {frontRight}}, {"distance", 1.0}, {"distance2", 2.0}},
                                {{"edges", {backLeft, backRight}}, {"distance", 2.0}, {"distance2", 3.0}}}}});
  checkStats(document, blockVolume - (1.0 + 3.0 + 3.0) * height, blockArea + asymmetricArea(1.0, 2.0) + 2.0 * asymmetricArea(2.0, 3.0), 9, 21);

  // Offset and angle: the distance and the angle are the set's.
  document.update(3, {{"crossSection", "offsetAndAngle"},
                      {"sets", {{{"edges", {frontRight}}, {"distance", 2.0}, {"angle", 30.0}}, {{"edges", {backLeft}}, {"distance", 3.0}, {"angle", 45.0}}}}});
  const double thirty = std::tan(30.0 * pi / 180.0);
  checkStats(document, blockVolume - (2.0 * 2.0 * thirty / 2.0 + 4.5) * height, blockArea + asymmetricArea(2.0, 2.0 * thirty) + chamferArea(3.0), 8, 18);

  const std::string refused = refusal([&] {
    document.update(3, {{"sets", {{{"edges", {frontRight}}, {"distance", 2.0}}, {{"edges", {backLeft}}, {"distance", 30.0}}}}});
  });
  CHECK(contains(refused, "set 2:"));
  CHECK(contains(refused, "could not be built"));

  const std::string shared = refusal([&] {
    document.update(3, {{"crossSection", "symmetric"},
                        {"sets", {{{"edges", {frontRight}}, {"distance", 2.0}}, {{"edges", {backLeft, frontRight}}, {"distance", 1.0}}}}});
  });
  CHECK(contains(shared, "an edge is in two sets: " + frontRight));
  CHECK(contains(shared, "sets 1 and 2"));
}

TEST_CASE("a refusal of a set is numbered over the whole feature when its sets lie on several bodies") {
  Document document;
  document.add("block", {{"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  document.add("block", {{"origin", {5.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  const std::string one = "edge(box:1:xmax|box:1:zmax)";
  const std::string two = "edge(box:2:xmax|box:2:zmax)";
  const std::string three = "edge(box:2:xmin|box:2:zmax)";
  // The body 2 holds the sets 2 and 3 of the feature, which it counts 1 and 2.
  const auto blend = [&](double second, double third) {
    return Json{{"sets", {{{"edges", {one}}, {"radius", 1.0}}, {{"edges", {two}}, {"radius", second}}, {{"edges", {three}}, {"radius", third}}}}};
  };
  CHECK(contains(refusal([&] { document.add("edgeBlend", blend(1.0, 200.0)); }), "set 3:"));
  CHECK(contains(refusal([&] { document.add("edgeBlend", blend(200.0, 1.0)); }), "set 2:"));
  // The body 2 is given the set 2 alone, which it counts 1.
  CHECK(contains(refusal([&] {
                   document.add("edgeBlend", {{"sets", {{{"edges", {one}}, {"radius", 1.0}}, {{"edges", {two}}, {"radius", 200.0}}}}});
                 }),
                 "set 2:"));
  CHECK(contains(refusal([&] {
                   document.add("chamfer", {{"sets", {{{"edges", {one}}, {"distance", 1.0}}, {{"edges", {two}}, {"distance", 1.0}}, {{"edges", {three}}, {"distance", 200.0}}}}});
                 }),
                 "set 3:"));
  document.add("chamfer", {{"sets", {{{"edges", {one}}, {"distance", 1.0}}, {{"edges", {two}}, {"distance", 1.0}}, {{"edges", {three}}, {"distance", 2.0}}}}});
  CHECK_THAT(volume(document, "1"), WithinRel(1000.0 - 0.5 * 10.0, 1e-9));
  CHECK_THAT(volume(document, "2"), WithinRel(1000.0 - (0.5 + 2.0) * 10.0, 1e-9));
  checkSound(document);
}

TEST_CASE("an edge blend that fails names the set that fails, counted over the whole feature") {
  Document document = block();
  document.add("edgeBlend", {{"sets", {{{"edges", {frontRight}}, {"radius", 2.0}}, {{"edges", {backLeft}}, {"radius", 3.0}}}}});
  const auto blend = [](double r) { return -2.0 * (r * r - pi * r * r / 4.0) - 2.0 * r * height + pi * r / 2.0 * height; };
  checkStats(document, blockVolume - (4.0 + 9.0) * (1.0 - pi / 4.0) * height, blockArea + blend(2.0) + blend(3.0), 8, 18);
  const std::string refused = refusal([&] {
    document.update(3, {{"sets", {{{"edges", {frontRight}}, {"radius", 2.0}}, {{"edges", {backLeft}}, {"radius", 200.0}}}}});
  });
  CHECK(contains(refused, "set 2:"));

  const std::string shared = refusal([&] {
    document.update(3, {{"sets", {{{"edges", {frontRight, backLeft}}, {"radius", 2.0}}, {{"edges", {backLeft}}, {"radius", 3.0}}}}});
  });
  CHECK(contains(shared, "an edge is in two sets: " + backLeft));
  CHECK(contains(shared, "sets 1 and 2"));
}

TEST_CASE("a shell gives faces of alternate thickness sets their own wall") {
  Document document = block();
  document.add("shell", {{"faces", {"extrude:2:end"}},
                         {"thickness", 2.0},
                         {"alternate", {{{"faces", {"extrude:2:start"}}, {"thickness", 4.0}}, {{"faces", {"extrude:2:side:12"}}, {"thickness", "1.5 * 2"}}}}});
  // The cavity runs from x = 2 to 37, y = 2 to 23, z = 4 to the open top.
  const double cavity = 35.0 * 21.0 * 16.0;
  const double area = (blockArea - width * depth) + (width * depth - 35.0 * 21.0) + 35.0 * 21.0 + 2.0 * (35.0 + 21.0) * 16.0;
  checkStats(document, blockVolume - cavity, area, 11, 24);
  checkPoint(faceCentre(document, "shell:3:offset:extrude:2:start"), {19.5, 12.5, 4.0});
  checkPoint(faceCentre(document, "shell:3:offset:extrude:2:side:12"), {37.0, 12.5, 12.0});
  CHECK(infoOf(document, 3)["values"]["alternate.1.thickness"] == 3.0);

  // Closed all round.
  document.update(3, {{"type", "shellAllFaces"}, {"thickness", 2.0}, {"alternate", {{{"faces", {"extrude:2:start"}}, {"thickness", 4.0}}}}});
  checkStats(document, blockVolume - 36.0 * 21.0 * 14.0, blockArea + 2.0 * (36.0 * 21.0 + 36.0 * 14.0 + 21.0 * 14.0), 12, 24);

  // Outward: the wall grows from the faces of the body, the bottom one by 4.
  document.update(3, {{"faces", {"extrude:2:end"}},
                      {"thickness", 2.0},
                      {"direction", "outward"},
                      {"alternate", {{{"faces", {"extrude:2:start"}}, {"thickness", 4.0}}}}});
  const double outer = 44.0 * 29.0;
  checkStats(document, 44.0 * 29.0 * 24.0 - blockVolume,
             outer + 2.0 * (44.0 + 29.0) * 24.0 + (outer - width * depth) + width * depth + 2.0 * (width + depth) * height, 11, 24);
  checkPoint(faceCentre(document, "shell:3:offset:extrude:2:start"), {20.0, 12.5, -4.0});
  CHECK(contains(refusal([&] {
                   document.update(3, {{"faces", {"extrude:2:end"}}, {"thickness", 2.0}, {"alternate", {{{"faces", {"extrude:2:start"}}, {"thickness", 0.0}}}}});
                 }),
                 "an alternate thickness of a shell must be strictly positive"));
  CHECK(contains(refusal([&] {
                   document.update(3, {{"faces", {"extrude:2:end"}}, {"thickness", 2.0}, {"alternate", {{{"faces", {"extrude:2:end"}}, {"thickness", 4.0}}}}});
                 }),
                 "a face removed by the shell cannot have an alternate thickness"));
  CHECK(contains(refusal([&] {
                   document.update(3, {{"faces", {"extrude:2:end"}},
                                       {"thickness", 2.0},
                                       {"alternate", {{{"faces", {"extrude:2:start"}}, {"thickness", 4.0}}, {{"faces", {"extrude:2:start"}}, {"thickness", 3.0}}}}});
                 }),
                 "a face is in two sets: extrude:2:start"));
}

TEST_CASE("a draft holds sets of faces, each with its angle") {
  Document document = block();
  const double k1 = std::tan(5.0 * pi / 180.0);
  const double k2 = std::tan(10.0 * pi / 180.0);
  document.add("draft", {{"plane", datum("XY")},
                         {"sets", {{{"faces", {"extrude:2:side:11", "extrude:2:side:13"}}, {"angle", 5.0}},
                                   {{"faces", {"extrude:2:side:12", "extrude:2:side:14"}}, {"angle", 10.0}}}}});
  // The section at height z is (40 - 2 k2 z) by (25 - 2 k1 z).
  const double wanted = width * depth * height - (width * 2.0 * k1 + depth * 2.0 * k2) * 200.0 + 4.0 * k1 * k2 * 8000.0 / 3.0;
  const double topX = width - 40.0 * k2;
  const double topY = depth - 40.0 * k1;
  const double area = width * depth + topX * topY + (width + topX) * height / std::cos(5.0 * pi / 180.0) +
                      (depth + topY) * height / std::cos(10.0 * pi / 180.0);
  checkStats(document, wanted, area, 6, 12);
  CHECK(contains(refusal([&] {
                   document.update(3, {{"plane", datum("XY")},
                                       {"sets", {{{"faces", {"extrude:2:side:11"}}, {"angle", 5.0}}, {{"faces", {"extrude:2:side:11"}}, {"angle", 10.0}}}}});
                 }),
                 "a face is in two sets"));
}

TEST_CASE("a draft of one set is written flat and measured") {
  Document document = block();
  const double k = std::tan(5.0 * pi / 180.0);
  document.add("draft", {{"plane", datum("XY")}, {"faces", {"extrude:2:side:11"}}, {"angle", 5.0}});
  const double top = depth - height * k;
  const double area = width * depth + width * top + width * height + width * height / std::cos(5.0 * pi / 180.0) + 2.0 * (depth + top) / 2.0 * height;
  checkStats(document, width * (depth * height - k * height * height / 2.0), area, 6, 12);
  const std::string saved = document.save();
  CHECK(saved.find("\"sets\"") == std::string::npos);
  CHECK_THAT(volume(Document::load(saved)), WithinRel(volume(document), 1e-12));
}

TEST_CASE("a shell or a draft that cannot be built names the faces in the way and why") {
  Document document = block();
  // The block is 25 deep: walls of 13 from its front and back faces would cross.
  const std::string shell = refusal([&] { document.add("shell", {{"faces", {"extrude:2:end"}}, {"thickness", 13.0}}); });
  CHECK_THAT(shell, Catch::Matchers::ContainsSubstring("the face extrude:2:side:11"));
  CHECK(contains(shell, "the face extrude:2:side:13"));
  CHECK(contains(shell, " are 25 apart, less than twice the thickness, and their walls would cross"));
  CHECK(contains(refusal([&] { document.add("draft", {{"plane", datum("XY")}, {"faces", {"extrude:2:end"}}, {"angle", 5.0}}); }),
                 "the face extrude:2:end is square to the draw direction"));
  const std::string steep = refusal([&] { document.add("draft", {{"plane", datum("XY")}, {"faces", {"extrude:2:side:11"}}, {"angle", 80.0}}); });
  CHECK(contains(steep, "the draft could not be built with this angle: the face extrude:2:"));
  CHECK((contains(steep, "would no longer meet") || contains(steep, "cannot be tilted so far")));
  checkStats(document, blockVolume, blockArea, 6, 12);
}

TEST_CASE("an offset face holds sets of faces, each with its distance") {
  Document document = block();
  document.add("offsetFace", {{"sets", {{{"faces", {"extrude:2:side:12"}}, {"distance", 2.0}}, {{"faces", {"extrude:2:side:13"}}, {"distance", -3.0}}}}});
  checkStats(document, 42.0 * 22.0 * height, 2.0 * (42.0 * 22.0 + 42.0 * height + 22.0 * height), 6, 12);
  CHECK(contains(refusal([&] {
                   document.update(3, {{"sets", {{{"faces", {"extrude:2:side:12"}}, {"distance", 2.0}}, {{"faces", {"extrude:2:side:13"}}, {"distance", 0.0}}}}});
                 }),
                 "set 2: an offset of zero changes nothing"));
}

TEST_CASE("a part saved with single-set chamfer and shell opens, then takes more sets") {
  Document written = block();
  written.add("chamfer", {{"edges", {frontRight}}, {"distance", 2.0}});
  written.add("shell", {{"faces", {"extrude:2:end"}}, {"thickness", 2.0}});
  const std::string saved = written.save();
  REQUIRE(saved.find("\"sets\"") == std::string::npos);
  Document document = Document::load(saved);
  CHECK(errorOf(document, 3).empty());
  CHECK(errorOf(document, 4).empty());
  CHECK_THAT(volume(document), WithinRel(volume(written), 1e-12));

  document.update(3, {{"sets", {{{"edges", {frontRight}}, {"distance", 2.0}}, {{"edges", {backLeft}}, {"distance", 3.0}}}}});
  CHECK(errorOf(document, 4).empty());
  CHECK(hasFace(document, "chamfer:3:" + backLeft));
  CHECK(volume(document) < volume(written));
  checkSound(document);
}
