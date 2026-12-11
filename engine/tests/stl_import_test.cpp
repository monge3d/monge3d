// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <chrono>
#include <cstring>

#include "facets.hpp"
#include "kernel_internal.hpp"
#include "modeling_support.hpp"

using namespace support;

namespace {

using Triangle = std::array<std::array<float, 3>, 3>;

// The 12 triangles of a box of 10 by 20 by 30 from the origin, each counterclockwise seen from outside;
// `open` leaves out the last two, the top.
std::vector<Triangle> boxTriangles(bool open = false) {
  const float x = 10.0F;
  const float y = 20.0F;
  const float z = 30.0F;
  std::vector<Triangle> all = {
      {{{0, 0, 0}, {0, y, 0}, {x, y, 0}}}, {{{0, 0, 0}, {x, y, 0}, {x, 0, 0}}},  // bottom, facing -z
      {{{0, 0, 0}, {x, 0, 0}, {x, 0, z}}}, {{{0, 0, 0}, {x, 0, z}, {0, 0, z}}},  // front, facing -y
      {{{x, 0, 0}, {x, y, 0}, {x, y, z}}}, {{{x, 0, 0}, {x, y, z}, {x, 0, z}}},  // right, facing +x
      {{{x, y, 0}, {0, y, 0}, {0, y, z}}}, {{{x, y, 0}, {0, y, z}, {x, y, z}}},  // back, facing +y
      {{{0, y, 0}, {0, 0, 0}, {0, 0, z}}}, {{{0, y, 0}, {0, 0, z}, {0, y, z}}},  // left, facing -x
      {{{0, 0, z}, {x, 0, z}, {x, y, z}}}, {{{0, 0, z}, {x, y, z}, {0, y, z}}},  // top, facing +z
  };
  if (open) {
    all.resize(10);
  }
  return all;
}

std::string binaryStl(const std::vector<Triangle>& triangles) {
  std::string bytes(80, ' ');
  const auto count = static_cast<std::uint32_t>(triangles.size());
  bytes.append(reinterpret_cast<const char*>(&count), 4);
  for (const Triangle& triangle : triangles) {
    const std::array<float, 3> normal{0.0F, 0.0F, 0.0F};
    bytes.append(reinterpret_cast<const char*>(normal.data()), 12);
    for (const auto& corner : triangle) {
      bytes.append(reinterpret_cast<const char*>(corner.data()), 12);
    }
    bytes.append(2, '\0');
  }
  return bytes;
}

std::string textStl(const std::vector<Triangle>& triangles) {
  std::string text = "solid box\n";
  for (const Triangle& triangle : triangles) {
    text += "  facet normal 0 0 0\n    outer loop\n";
    for (const auto& corner : triangle) {
      text += "      vertex " + std::to_string(corner[0]) + " " + std::to_string(corner[1]) + " " + std::to_string(corner[2]) + "\n";
    }
    text += "    endloop\n  endfacet\n";
  }
  return text + "endsolid box\n";
}

Json stlParams(const std::string& bytes, const std::string& units = "mm", bool convert = false) {
  return {{"format", "stl"}, {"content", kernel::base64Of(bytes)}, {"units", units}, {"convert", convert}, {"bodies", "each"}};
}

std::uint32_t countOf(const std::vector<std::byte>& stl) {
  std::uint32_t count = 0;
  std::memcpy(&count, stl.data() + 80, 4);
  return count;
}

// Small meshes take the paths of large ones under these limits; the release tool `import-timing --stl`
// times the real sizes.
struct SmallLimits {
  static constexpr std::size_t display = 1000;
  SmallLimits() { kernel::facetLimits() = {display, 2000}; }
  SmallLimits(const SmallLimits&) = delete;
  SmallLimits& operator=(const SmallLimits&) = delete;
  ~SmallLimits() { kernel::facetLimits() = {}; }
};

}  // namespace

TEST_CASE("the facet limits in force are those of the product") {
  STATIC_REQUIRE(kernel::facetDisplayLimit == 200000);
  STATIC_REQUIRE(kernel::convertibleFacets == 20000);
  CHECK(kernel::facetLimits().display == kernel::facetDisplayLimit);
  CHECK(kernel::facetLimits().convertible == kernel::convertibleFacets);
}

TEST_CASE("an STL box, binary or ASCII, is a facet body measured on its triangles") {
  for (const std::string& file : {binaryStl(boxTriangles()), textStl(boxTriangles())}) {
    Document document;
    document.add("importedBody", stlParams(file));
    REQUIRE(document.bodies().size() == 1);
    const model::Body& body = document.bodies().front();
    CHECK(body.facet);
    CHECK(body.solid.faceNames().size() == 12);
    CHECK(body.solid.vertexNames().size() == 8);
    CHECK(document.state()["features"][0]["info"]["triangles"] == 12);
    const Json measured = document.measure("body", Json::object());
    CHECK(measured["kind"] == "facet");
    CHECK(measured["closed"] == true);
    CHECK(measured["triangles"] == 12);
    CHECK_THAT(measured["volume"].get<double>(), WithinRel(6000.0, 1e-9));
    CHECK_THAT(measured["area"].get<double>(), WithinRel(2200.0, 1e-9));
    CHECK_THAT(measured["box"][1][2].get<double>(), WithinAbs(30.0, 1e-9));
    // The exact shape agrees with the formulas of the mesh.
    CHECK_THAT(body.solid.volume(), WithinRel(6000.0, 1e-6));
  }
}

TEST_CASE("the units of an STL file scale its lengths") {
  Document document;
  document.add("importedBody", stlParams(binaryStl(boxTriangles()), "in"));
  const Json measured = document.measure("body", Json::object());
  CHECK_THAT(measured["box"][1][0].get<double>(), WithinRel(254.0, 1e-9));
  CHECK_THAT(measured["volume"].get<double>(), WithinRel(6000.0 * 25.4 * 25.4 * 25.4, 1e-9));
  Document metres;
  metres.add("importedBody", stlParams(binaryStl(boxTriangles()), "m"));
  CHECK_THAT(metres.measure("body", Json::object())["box"][1][1].get<double>(), WithinRel(20000.0, 1e-9));
  CHECK(contains(refusal([&] { Document().add("importedBody", stlParams(binaryStl(boxTriangles()), "ft")); }), "mm, in or m"));
}

TEST_CASE("a closed STL converted is a valid solid of six faces, its coplanar triangles merged") {
  Document document;
  document.add("importedBody", stlParams(binaryStl(boxTriangles()), "mm", true));
  REQUIRE(document.bodies().size() == 1);
  const model::Body& body = document.bodies().front();
  CHECK_FALSE(body.facet);
  CHECK(body.solid.faceNames().size() == 6);
  CHECK(body.solid.edgeNames().size() == 12);
  CHECK(body.solid.vertexNames().size() == 8);
  CHECK_THAT(body.solid.volume(), WithinRel(6000.0, 1e-9));
  CHECK(document.measure("body", Json::object())["kind"] == "solid");
  // A solid takes modeling operations.
  document.add("edgeBlend", {{"edgeIds", {1}}, {"radius", 2.0}});
  CHECK(document.bodies().front().solid.volume() < 6000.0);
}

TEST_CASE("an open STL mesh has no volume and is refused for conversion") {
  const std::string open = binaryStl(boxTriangles(true));
  Document document;
  document.add("importedBody", stlParams(open));
  const Json measured = document.measure("body", Json::object());
  CHECK(measured["closed"] == false);
  CHECK_FALSE(measured.contains("volume"));
  CHECK_THAT(measured["area"].get<double>(), WithinRel(2200.0 - 200.0, 1e-9));
  CHECK(document.bodies().front().solid.sheet());
  CHECK(contains(refusal([&] { Document().add("importedBody", stlParams(open, "mm", true)); }), "not closed"));
  CHECK(contains(refusal([&] { Document().add("importedBody", stlParams("not an STL file at all")); }), "not an STL file"));
}

TEST_CASE("an STL exported again keeps its triangles, and is written in the unit asked") {
  Document document;
  document.add("importedBody", stlParams(textStl(boxTriangles())));
  const std::vector<const kernel::Solid*> solids = {&document.bodies().front().solid};
  const auto exported = kernel::exportStl(solids, 0.1, true);
  CHECK(countOf(exported) == 12);
  Document again;
  again.add("importedBody", stlParams(std::string(reinterpret_cast<const char*>(exported.data()), exported.size())));
  CHECK(again.state()["features"][0]["info"]["triangles"] == 12);
  CHECK_THAT(again.measure("body", Json::object())["volume"].get<double>(), WithinRel(6000.0, 1e-6));

  // In inches: the same box read back as inches is the box again.
  const auto inches = kernel::exportStl(solids, 0.1, true, 25.4);
  Document read;
  read.add("importedBody", stlParams(std::string(reinterpret_cast<const char*>(inches.data()), inches.size()), "in"));
  CHECK_THAT(read.measure("body", Json::object())["box"][1][2].get<double>(), WithinRel(30.0, 1e-6));

  // Saved, the part opens alone with its mesh.
  const Document reopened = Document::load(document.save());
  REQUIRE(reopened.bodies().size() == 1);
  CHECK(reopened.bodies().front().facet);
  CHECK(reopened.bodies().front().solid.faceNames().size() == 12);
}

TEST_CASE("a facet body draws only the edges where its surface folds") {
  Document document;
  document.add("importedBody", stlParams(binaryStl(boxTriangles())));
  const auto& body = document.bodies().front();
  const std::vector<bool> folds = body.solid.foldEdges(kernel::facetFeatureAngle);
  REQUIRE(folds.size() == 18 + 1);
  CHECK(std::count(folds.begin() + 1, folds.end(), true) == 12);
  const kernel::Mesh mesh = model::meshOf(document.bodies(), 0.1);
  CHECK(mesh.edgeRanges.size() == 36U);
  CHECK(mesh.edgePositions.size() == 72U);
  CHECK(mesh.bodyRanges == std::vector<std::uint32_t>{1, 12, 1, 18});
  CHECK(mesh.faceRanges.size() == 36U);
}

namespace {

// A ring whose surface ripples, `around` by `across` cells of two triangles, counterclockwise seen from outside.
std::vector<Triangle> rippledRing(int around, int across) {
  const auto at = [&](int i, int j) {
    const double u = 2.0 * std::numbers::pi * (i % around) / around;
    const double v = 2.0 * std::numbers::pi * (j % across) / across;
    const double r = 12.0 * (1.0 + 0.35 * std::sin(8.0 * u) * std::sin(6.0 * v));
    return std::array{static_cast<float>((40.0 + r * std::cos(v)) * std::cos(u)), static_cast<float>((40.0 + r * std::cos(v)) * std::sin(u)),
                      static_cast<float>(r * std::sin(v))};
  };
  std::vector<Triangle> triangles;
  for (int i = 0; i < around; ++i) {
    for (int j = 0; j < across; ++j) {
      triangles.push_back({{at(i, j), at(i + 1, j), at(i + 1, j + 1)}});
      triangles.push_back({{at(i, j), at(i + 1, j + 1), at(i, j + 1)}});
    }
  }
  return triangles;
}

// The measures of a facet body as its faces give them, on a copy that holds none of what the triangles said.
void checkMeasuredByFaces(const std::string& what, const kernel::FacetMesh& mesh) {
  CAPTURE(what);
  const kernel::ShapeStats given = kernel::Solid::facets(mesh, "facet:t").stats();
  const kernel::ShapeStats integrated = kernel::Solid::facets(mesh, "facet:t").detached().stats();
  CHECK_THAT(given.volume, WithinAbs(integrated.volume, 1e-9 * std::max(1.0, integrated.volume)));
  CHECK_THAT(given.area, WithinRel(integrated.area, 1e-9));
  CHECK(given.faces == integrated.faces);
  CHECK(given.edges == integrated.edges);
  CHECK(given.vertices == integrated.vertices);
  CHECK(given.valid == integrated.valid);
}

void checkMeasuredByFaces(const std::string& what, const std::vector<Triangle>& triangles) {
  checkMeasuredByFaces(what, kernel::readStl(binaryStl(triangles), 1.0));
}

std::vector<Triangle> shifted(std::vector<Triangle> triangles, float dx, float dy = 0.0F, float dz = 0.0F) {
  for (Triangle& triangle : triangles) {
    for (auto& corner : triangle) {
      corner[0] += dx;
      corner[1] += dy;
      corner[2] += dz;
    }
  }
  return triangles;
}

std::vector<Triangle> joined(std::vector<Triangle> first, const std::vector<Triangle>& second) {
  first.insert(first.end(), second.begin(), second.end());
  return first;
}

}  // namespace

TEST_CASE("a facet body is drawn from its triangles and measured on them as its faces would be") {
  const std::vector<Triangle> ring = rippledRing(50, 40);
  Document document;
  document.add("importedBody", stlParams(binaryStl(ring)));
  const kernel::Solid& solid = document.bodies().front().solid;
  CHECK(solid.drawnFromFacets());
  CHECK_FALSE(solid.simplifiedDisplay());
  const kernel::Mesh mesh = model::meshOf(document.bodies(), 0.08);
  // A triangle for each face, and the edges drawn are those where the faces fold.
  REQUIRE(mesh.indices.size() == 12000U);
  std::vector<std::uint32_t> faces;
  for (std::size_t k = 0; k + 2 < mesh.faceRanges.size(); k += 3) {
    CHECK(mesh.faceRanges[k + 2] == 3U);
    faces.push_back(mesh.faceRanges[k]);
  }
  std::sort(faces.begin(), faces.end());
  CHECK(faces.front() == 1U);
  CHECK(faces.back() == 4000U);
  CHECK(std::adjacent_find(faces.begin(), faces.end()) == faces.end());
  const std::vector<bool> folds = solid.foldEdges(kernel::facetFeatureAngle);
  std::vector<std::uint32_t> folded;
  for (std::uint32_t id = 1; id < folds.size(); ++id) {
    if (folds[id]) {
      folded.push_back(id);
    }
  }
  std::vector<std::uint32_t> drawn;
  for (std::size_t k = 0; k + 2 < mesh.edgeRanges.size(); k += 3) {
    drawn.push_back(mesh.edgeRanges[k]);
  }
  std::sort(drawn.begin(), drawn.end());
  CHECK(!folded.empty());
  CHECK(folded.size() < 6000U);
  CHECK(drawn == folded);
  const kernel::ShapeStats stats = solid.stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 4000);
  CHECK(stats.edges == 6000);
  CHECK(stats.vertices == 2000);
  checkMeasuredByFaces("ring", ring);
}

TEST_CASE("the validity of a facet body is that of its faces, open, folded the wrong way or with three triangles on an edge") {
  checkMeasuredByFaces("box", boxTriangles());
  checkMeasuredByFaces("open box", boxTriangles(true));
  std::vector<Triangle> flipped = boxTriangles();
  std::swap(flipped[3][1], flipped[3][2]);
  checkMeasuredByFaces("flipped", flipped);
  std::vector<Triangle> openFlipped = boxTriangles(true);
  std::swap(openFlipped[3][1], openFlipped[3][2]);
  checkMeasuredByFaces("open flipped", openFlipped);
  // A fin on the bottom edge of the open box: three triangles on one edge.
  std::vector<Triangle> fin = boxTriangles(true);
  fin.push_back({{{0, 0, 0}, {10, 0, 0}, {5, -10, -10}}});
  checkMeasuredByFaces("fin", fin);
  // Two separate boxes in one file.
  std::vector<Triangle> two = boxTriangles();
  for (Triangle triangle : boxTriangles()) {
    for (auto& corner : triangle) {
      corner[0] += 50.0F;
    }
    two.push_back(triangle);
  }
  checkMeasuredByFaces("two", two);
  std::vector<Triangle> twoOpen = boxTriangles(true);
  for (Triangle triangle : boxTriangles(true)) {
    for (auto& corner : triangle) {
      corner[0] += 50.0F;
    }
    twoOpen.push_back(triangle);
  }
  checkMeasuredByFaces("two open", twoOpen);
  checkMeasuredByFaces("a triangle twice", joined(boxTriangles(), {boxTriangles()[4]}));
  checkMeasuredByFaces("a hole and a triangle flipped", [] {
    std::vector<Triangle> box = boxTriangles();
    box.erase(box.begin() + 6);
    std::swap(box[0][1], box[0][2]);
    return box;
  }());
  // The right face cut in two at mid-height: its new points lie on the edges of the front and back faces.
  checkMeasuredByFaces("T-junctions", [] {
    std::vector<Triangle> box = boxTriangles();
    box.erase(box.begin() + 4, box.begin() + 6);
    for (const float z0 : {0.0F, 15.0F}) {
      const float z1 = z0 + 15.0F;
      box.push_back({{{10, 0, z0}, {10, 20, z0}, {10, 20, z1}}});
      box.push_back({{{10, 0, z0}, {10, 20, z1}, {10, 0, z1}}});
    }
    return box;
  }());
  checkMeasuredByFaces("on a shared edge", joined(boxTriangles(), shifted(boxTriangles(), 10.0F, 20.0F)));
  checkMeasuredByFaces("on a shared corner", joined(boxTriangles(), shifted(boxTriangles(), 10.0F, 20.0F, 30.0F)));
  checkMeasuredByFaces("a box in a box", [] {
    std::vector<Triangle> inner = shifted(boxTriangles(), 1.0F, 1.0F, 1.0F);
    for (Triangle& triangle : inner) {
      for (auto& corner : triangle) {
        for (std::size_t axis = 0; axis < 3; ++axis) {
          corner[axis] = 1.0F + (corner[axis] - 1.0F) * 0.5F;
        }
      }
    }
    std::vector<Triangle> outer = boxTriangles();
    for (Triangle& triangle : outer) {
      for (auto& corner : triangle) {
        corner[0] *= 2.0F;
        corner[1] *= 2.0F;
        corner[2] *= 2.0F;
      }
    }
    return joined(outer, inner);
  }());
}

TEST_CASE("a closed facet body with a triangle thinner than its tolerance is left to the check of its faces") {
  // The bottom of the box, its diagonal pushed out to a point 1e-8 off it, by a sliver between the two halves.
  kernel::FacetMesh mesh = kernel::readStl(binaryStl(boxTriangles()), 1.0);
  const auto at = [&](double x, double y, double z) {
    const auto found = std::find(mesh.points.begin(), mesh.points.end(), std::array{x, y, z});
    REQUIRE(found != mesh.points.end());
    return static_cast<std::uint32_t>(found - mesh.points.begin());
  };
  const std::uint32_t a = at(0, 0, 0);
  const std::uint32_t c = at(10, 20, 0);
  const std::uint32_t d = at(10, 0, 0);
  REQUIRE(mesh.triangles[1] == std::array{a, c, d});
  const auto m = static_cast<std::uint32_t>(mesh.points.size());
  mesh.points.push_back({5.0 + 2e-8, 10.0 - 1e-8, 0.0});
  mesh.triangles[1] = {a, c, m};
  mesh.triangles.push_back({m, c, d});
  mesh.triangles.push_back({a, m, d});
  REQUIRE(kernel::facetMeasures(mesh).closed);
  CHECK_THAT(kernel::facetMeasures(mesh).volume, WithinRel(6000.0, 1e-9));
  checkMeasuredByFaces("sliver", mesh);
}

TEST_CASE("the edges and vertices of a facet body are named after the faces around them, and the same once reopened") {
  Document document;
  document.add("importedBody", stlParams(binaryStl(boxTriangles())));
  const kernel::Solid& solid = document.bodies().front().solid;
  const std::vector<std::string> faces = solid.faceNames();
  REQUIRE(faces.size() == 12U);
  const auto face = [&](std::size_t k) { return faces[k - 1]; };
  const std::vector<std::string> edges = solid.edgeNames();
  const std::vector<std::string> vertices = solid.vertexNames();
  CHECK(edges.size() == 18U);
  CHECK(vertices.size() == 8U);
  // Joined in the order of the text of the names: the tenth face before the second.
  for (const std::string& name : {"edge(" + face(1) + "|" + face(2) + ")", "edge(" + face(2) + "|" + face(3) + ")",
                                  "edge(" + face(10) + "|" + face(12) + ")"}) {
    CAPTURE(name);
    CHECK(std::ranges::count(edges, name) == 1);
  }
  for (const std::string& name : {"vertex(" + face(1) + "|" + face(2) + "|" + face(3) + "|" + face(4) + "|" + face(9) + ")",
                                  "vertex(" + face(10) + "|" + face(11) + "|" + face(12) + "|" + face(4) + "|" + face(9) + ")"}) {
    CAPTURE(name);
    CHECK(std::ranges::count(vertices, name) == 1);
  }
  // Worked out again on a copy that keeps none of them.
  const kernel::Solid copy = solid.detached();
  const auto sorted = [](std::vector<std::string> names) {
    std::sort(names.begin(), names.end());
    return names;
  };
  CHECK(sorted(copy.edgeNames()) == sorted(edges));
  CHECK(sorted(copy.vertexNames()) == sorted(vertices));
  CHECK(solid.edgeNames() == edges);
  const Json names = model::namesOf(document.bodies());
  const Document reopened = Document::load(document.save());
  CHECK(model::namesOf(reopened.bodies()) == names);
  CHECK(names["edges"].get<std::vector<std::string>>() == edges);
}

TEST_CASE("an STL of more triangles than the display takes keeps them all in the body, drawn from fewer") {
  const SmallLimits limits;
  constexpr std::size_t limit = SmallLimits::display;
  // A flat square of 39 by 39 cells, two triangles each, facing +z.
  constexpr int cells = 39;
  std::vector<Triangle> triangles;
  triangles.reserve(std::size_t{2} * cells * cells);
  for (int i = 0; i < cells; ++i) {
    for (int j = 0; j < cells; ++j) {
      const auto x = static_cast<float>(i);
      const auto y = static_cast<float>(j);
      triangles.push_back({{{x, y, 0}, {x + 1, y, 0}, {x + 1, y + 1, 0}}});
      triangles.push_back({{{x, y, 0}, {x + 1, y + 1, 0}, {x, y + 1, 0}}});
    }
  }
  REQUIRE(triangles.size() == 3042);
  const kernel::FacetMesh read = kernel::readStl(binaryStl(triangles), 1.0);
  CHECK(read.triangles.size() == 3042);
  CHECK(read.points.size() == std::size_t{40} * 40U);
  const kernel::FacetMesh fewer = kernel::decimated(read, limit);
  CHECK(fewer.triangles.size() <= limit);
  CHECK(fewer.triangles.size() > limit / 4);

  Document document;
  document.add("importedBody", stlParams(binaryStl(triangles)));
  const Json info = document.state()["features"][0]["info"];
  CHECK(info["triangles"] == 3042);
  CHECK(info["displaySimplified"] == true);
  const kernel::Solid& solid = document.bodies().front().solid;
  CHECK(solid.faceNames().size() == 3042);
  const kernel::FacetMeasures measures = kernel::facetMeasures(solid.facetMesh());
  CHECK(measures.triangles == 3042);
  CHECK_THAT(measures.area, WithinRel(1521.0, 1e-12));
  CHECK(measures.box == std::array{std::array{0.0, 0.0, 0.0}, std::array{39.0, 39.0, 0.0}});
  const kernel::Mesh mesh = model::meshOf(document.bodies(), 0.1);
  CHECK(mesh.indices.size() / 3 <= limit);
  CHECK(mesh.indices.size() / 3 == fewer.triangles.size());
  // The border of the open square is drawn, the flat cells are not.
  CHECK(mesh.edgeRanges.size() / 3 >= 4U);
  CHECK(mesh.edgeRanges.size() / 3 < fewer.triangles.size() / 4);
  CHECK(contains(refusal([&] { Document().add("importedBody", stlParams(binaryStl(triangles), "mm", true)); }), "at most 2000"));
}

TEST_CASE("a closed STL of more triangles than the display takes keeps its exact volume and exports whole") {
  const SmallLimits limits;
  constexpr std::size_t limit = SmallLimits::display;
  // A cube of 16 cells a side, each cell two triangles: 3072 triangles.
  constexpr int cells = 16;
  const auto n = static_cast<float>(cells);
  std::vector<Triangle> triangles;
  for (std::size_t axis = 0; axis < 3; ++axis) {
    const std::size_t u = (axis + 1) % 3;
    const std::size_t v = (axis + 2) % 3;
    for (const float side : {0.0F, n}) {
      for (int i = 0; i < cells; ++i) {
        for (int j = 0; j < cells; ++j) {
          const auto at = [&](int du, int dv) {
            std::array<float, 3> point{};
            point[axis] = side;
            point[u] = static_cast<float>(i + du);
            point[v] = static_cast<float>(j + dv);
            return point;
          };
          if (side > 0.0F) {
            triangles.push_back({at(0, 0), at(1, 0), at(1, 1)});
            triangles.push_back({at(0, 0), at(1, 1), at(0, 1)});
          } else {
            triangles.push_back({at(0, 0), at(1, 1), at(1, 0)});
            triangles.push_back({at(0, 0), at(0, 1), at(1, 1)});
          }
        }
      }
    }
  }
  REQUIRE(triangles.size() == 3072);
  Document document;
  document.add("importedBody", stlParams(binaryStl(triangles)));
  const Json info = document.state()["features"][0]["info"];
  CHECK(info["triangles"] == 3072);
  CHECK(info["closed"] == true);
  CHECK(info["displaySimplified"] == true);
  const kernel::Solid& solid = document.bodies().front().solid;
  CHECK(solid.faceNames().size() == 3072);
  CHECK(solid.edgeCount() == 4608);
  CHECK(!solid.sheet());

  const Json measured = document.measure("body", Json::object());
  CHECK(measured["kind"] == "facet");
  CHECK(measured["triangles"] == 3072);
  CHECK(measured["closed"] == true);
  CHECK_THAT(measured["volume"].get<double>(), WithinRel(16.0 * 16.0 * 16.0, 1e-9));
  CHECK_THAT(measured["area"].get<double>(), WithinRel(6.0 * 16.0 * 16.0, 1e-12));

  const kernel::Mesh mesh = model::meshOf(document.bodies(), 0.1);
  const std::size_t drawn = mesh.indices.size() / 3;
  CHECK(drawn <= limit);
  CHECK(drawn > limit / 4);
  // Each drawn triangle and edge names a face and an edge of the body.
  bool named = true;
  for (std::size_t k = 0; k < mesh.faceRanges.size(); k += 3) {
    named = named && mesh.faceRanges[k] >= 1 && mesh.faceRanges[k] <= 3072;
  }
  for (std::size_t k = 0; k < mesh.edgeRanges.size(); k += 3) {
    named = named && mesh.edgeRanges[k] >= 1 && mesh.edgeRanges[k] <= 4608;
  }
  CHECK(named);
  // The cube's 12 edges are drawn, the flat cells are not.
  CHECK(mesh.edgeRanges.size() / 3 >= 12U);
  CHECK(mesh.edgeRanges.size() / 3 < drawn / 4);
  // Placed, the body is drawn from the same triangles, moved.
  kernel::Placement place;
  place.origin = {100.0, 0.0, 0.0};
  const kernel::Solid moved = solid.placed(place);
  const kernel::Mesh placed = moved.tessellate(0.1);
  CHECK(placed.indices.size() / 3 == drawn);
  CHECK_THAT(static_cast<double>(placed.positions[0]), WithinAbs(static_cast<double>(mesh.positions[0]) + 100.0, 1e-3));

  const std::array<const kernel::Solid*, 1> solids{&solid};
  const std::vector<std::byte> stl = kernel::exportStl(solids, 0.1, true);
  CHECK(countOf(stl) == 3072);
  const kernel::FacetMeasures back = kernel::facetMeasures(kernel::readStl(std::string_view(reinterpret_cast<const char*>(stl.data()), stl.size()), 1.0));
  CHECK(back.triangles == 3072);
  CHECK(back.closed);
  CHECK_THAT(back.volume, WithinRel(16.0 * 16.0 * 16.0, 1e-9));
}

TEST_CASE("a facet body is refused by modeling operations") {
  Document document;
  document.add("importedBody", stlParams(binaryStl(boxTriangles())));
  const auto facet = [](const std::string& message) { return contains(message, "is a facet body"); };
  CHECK(facet(refusal([&] { document.add("edgeBlend", {{"edgeIds", {1}}, {"radius", 1.0}}); })));
  CHECK(facet(refusal([&] { document.add("block", {{"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}, {"boolean", "unite"}}); })));
  // Beside it a block is a body of its own, and the two cannot be united.
  document.add("block", {{"origin", {2.0, 2.0, 2.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}});
  REQUIRE(document.bodies().size() == 2);
  const std::string block = document.bodies().back().name;
  CHECK(facet(refusal([&] { document.add("unite", {{"target", block}, {"tools", {"1"}}}); })));
  CHECK(facet(refusal([&] { document.add("unite", {{"target", "1"}, {"tools", {block}}}); })));
  // Nor can its faces be offset.
  CHECK(facet(refusal([&] { document.add("offsetFace", {{"faceIds", {1}}, {"distance", 1.0}}); })));
}

TEST_CASE("an STL export follows the angular tolerance asked, and stays closed") {
  // A cylinder of radius 10 and height 10, the chordal tolerance too coarse to
  // matter: a finer angle gives more triangles round it; read back, each file
  // is a closed mesh of about the volume.
  Document document;
  document.add("cylinder", {{"diameter", 20.0}, {"height", 10.0}});
  const std::vector<const kernel::Solid*> solids = {&document.bodies().front().solid};
  const auto coarse = kernel::exportStl(solids, 10.0, true, 1.0, 0.5);
  const auto fine = kernel::exportStl(solids, 10.0, true, 1.0, 0.05);
  CHECK(countOf(fine) > 2 * countOf(coarse));
  for (const auto* file : {&coarse, &fine}) {
    Document again;
    again.add("importedBody", stlParams(std::string(reinterpret_cast<const char*>(file->data()), file->size())));
    const Json measured = again.measure("body", Json::object());
    CHECK(measured["closed"] == true);
    CHECK_THAT(measured["volume"].get<double>(), WithinRel(1000.0 * pi, file == &fine ? 2e-3 : 0.1));
  }
  CHECK_THROWS_AS(kernel::exportStl(solids, 0.1, true, 1.0, 0.0), std::invalid_argument);
  CHECK_THROWS_AS(kernel::exportStl(solids, 0.1, true, 1.0, 2.0), std::invalid_argument);
}

namespace {

void checkSameMass(const kernel::MassProperties& given, const kernel::MassProperties& integrated) {
  CHECK_THAT(given.volume, WithinAbs(integrated.volume, 1e-9 * std::max(1.0, std::abs(integrated.volume))));
  CHECK_THAT(given.area, WithinRel(integrated.area, 1e-9));
  double largest = 0.0;
  for (const auto& row : integrated.inertia) {
    for (const double value : row) {
      largest = std::max(largest, std::abs(value));
    }
  }
  for (std::size_t i = 0; i < 3; ++i) {
    CHECK_THAT(given.centroid[i], WithinAbs(integrated.centroid[i], 1e-7));
    CHECK_THAT(given.principalMoments[i], WithinAbs(integrated.principalMoments[i], 1e-9 * largest));
    for (std::size_t j = 0; j < 3; ++j) {
      CHECK_THAT(given.inertia[i][j], WithinAbs(integrated.inertia[i][j], 1e-9 * largest));
    }
  }
}

}  // namespace

TEST_CASE("the mass properties of a facet body are worked out on its triangles, as its faces give them, where it is placed") {
  const kernel::Solid box = kernel::Solid::facets(kernel::readStl(binaryStl(boxTriangles()), 1.0), "facet:t");
  const kernel::MassProperties own = box.massProperties();
  // A solid cuboid of mass m and sides a, b, c about its centre: m (b^2 + c^2) / 12 (Wikipedia, "List of moments of inertia").
  CHECK_THAT(own.volume, WithinRel(6000.0, 1e-12));
  CHECK_THAT(own.area, WithinRel(2200.0, 1e-12));
  CHECK_THAT(own.centroid[0], WithinAbs(5.0, 1e-9));
  CHECK_THAT(own.centroid[1], WithinAbs(10.0, 1e-9));
  CHECK_THAT(own.centroid[2], WithinAbs(15.0, 1e-9));
  CHECK_THAT(own.inertia[0][0], WithinRel(6000.0 * (400.0 + 900.0) / 12.0, 1e-12));
  CHECK_THAT(own.inertia[1][1], WithinRel(6000.0 * (100.0 + 900.0) / 12.0, 1e-12));
  CHECK_THAT(own.inertia[2][2], WithinRel(6000.0 * (100.0 + 400.0) / 12.0, 1e-12));
  CHECK_THAT(own.inertia[0][1], WithinAbs(0.0, 1e-6));
  CHECK_THAT(own.principalMoments[0], WithinRel(250000.0, 1e-12));
  CHECK_THAT(own.principalMoments[2], WithinRel(650000.0, 1e-12));
  checkSameMass(own, box.detached().massProperties());

  const kernel::Solid ring = kernel::Solid::facets(kernel::readStl(binaryStl(shifted(rippledRing(30, 20), 7.0F, -3.0F, 11.0F)), 1.0), "facet:t");
  checkSameMass(ring.massProperties(), ring.detached().massProperties());
  kernel::Placement turned;
  turned.origin = {100.0, -50.0, 20.0};
  turned.x = {0.0, 0.6, 0.8};
  turned.y = {0.0, -0.8, 0.6};
  turned.z = {1.0, 0.0, 0.0};
  const kernel::Solid placed = ring.placed(turned);
  checkSameMass(placed.massProperties(), placed.detached().massProperties());
  const auto box0 = placed.triangleMeasures().box;
  const auto box1 = kernel::facetMeasures(placed.detached().facetMesh()).box;
  for (std::size_t corner = 0; corner < 2; ++corner) {
    for (std::size_t axis = 0; axis < 3; ++axis) {
      CHECK_THAT(box0[corner][axis], WithinAbs(box1[corner][axis], 1e-9));
    }
  }
  CHECK_THAT(placed.triangleMeasures().volume, WithinRel(ring.triangleMeasures().volume, 1e-12));

  const kernel::Solid open = kernel::Solid::facets(kernel::readStl(binaryStl(boxTriangles(true)), 1.0), "facet:t");
  REQUIRE(open.sheet());
  checkSameMass(open.massProperties(), open.detached().massProperties());
  CHECK_THAT(open.massProperties().area, WithinRel(2000.0, 1e-12));
}

TEST_CASE("the names of a facet body are sent as the faces around each edge and vertex, and listed again the same") {
  Document document;
  document.add("importedBody", stlParams(binaryStl(rippledRing(8, 6))));
  // A lone triangle: its three edges lie on the same single face, so they are told apart by their ends.
  document.add("importedBody", stlParams(binaryStl({boxTriangles().front()})));
  document.add("importedBody", stlParams(binaryStl(shifted(boxTriangles(), 200.0F))));
  REQUIRE(document.bodies().size() == 3U);
  const kernel::Solid& ring = document.bodies().front().solid;
  REQUIRE(ring.facetNaming() != nullptr);
  CHECK(document.bodies()[1].solid.facetNaming() == nullptr);
  // Each name is the one the faces around the edge give, id by id.
  const std::vector<std::string> edges = ring.edgeNames();
  REQUIRE(edges.size() == 144U);
  for (std::size_t k = 0; k < edges.size(); ++k) {
    CAPTURE(edges[k]);
    CHECK(ring.edgeByName(edges[k]) == std::optional<std::uint32_t>(static_cast<std::uint32_t>(k + 1)));
  }
  const kernel::Solid copy = ring.detached();
  REQUIRE(copy.facetNaming() == nullptr);
  const auto sorted = [](std::vector<std::string> names) {
    std::sort(names.begin(), names.end());
    return names;
  };
  CHECK(sorted(copy.edgeNames()) == sorted(edges));
  CHECK(sorted(copy.vertexNames()) == sorted(ring.vertexNames()));

  const Json full = model::namesOf(document.bodies());
  const Json compact = model::namesOf(document.bodies(), true);
  REQUIRE(compact["facets"].size() == 2U);
  CHECK(compact["facets"][0]["body"] == 0);
  CHECK(compact["facets"][1]["body"] == 2);
  CHECK(compact["faces"].size() == 1U);
  CHECK(compact["edges"].size() == 3U);
  CHECK(compact["vertices"].size() == 3U);
  CHECK(model::expandedNames(compact) == full);
  CHECK(model::expandedNames(compact, true)["faces"] == full["faces"]);
  CHECK(model::namedCounts(compact) == std::array<std::uint32_t, 3>{96 + 1 + 12, 144 + 3 + 18, 48 + 3 + 8});
  CHECK(compact.dump().size() * 3 < full.dump().size());

  const std::string text = model::facets::write(model::meshOf(document.bodies(), 0.1), compact, "model", model::facets::componentTolerance);
  const std::optional<model::facets::Read> read = model::facets::read(text);
  REQUIRE(read.has_value());
  if (read.has_value()) {
    CHECK(model::expandedNames(read->names) == full);
  }
}

TEST_CASE("a flat triangle of an STL file is folded into the triangle across its longest side, and the mesh stays closed") {
  // One bottom triangle of the box cut at the middle of the diagonal, a flat triangle between its halves and the other.
  std::vector<Triangle> triangles = boxTriangles();
  const std::array<float, 3> o{0, 0, 0};
  const std::array<float, 3> c{10, 20, 0};
  const std::array<float, 3> d{10, 0, 0};
  const std::array<float, 3> m{5, 10, 0};
  triangles[1] = Triangle{o, m, d};
  triangles.push_back(Triangle{m, c, d});
  triangles.push_back(Triangle{o, c, m});
  for (const std::string& file : {binaryStl(triangles), textStl(triangles)}) {
    const kernel::FacetMesh mesh = kernel::readStl(file, 1.0);
    CHECK(mesh.degenerate == 1);
    CHECK(mesh.triangles.size() == 14);
    const kernel::FacetMeasures measured = kernel::facetMeasures(mesh);
    CHECK(measured.closed);
    CHECK_THAT(measured.volume, WithinRel(6000.0, 1e-9));
    CHECK_THAT(measured.area, WithinRel(2200.0, 1e-9));
  }
}

TEST_CASE("points of an STL file a rounding apart on an open edge are welded, points farther apart are not") {
  for (const float gap : {2e-6F, 1e-3F}) {
    std::vector<Triangle> triangles = boxTriangles();
    triangles[10][2][0] += gap;
    const kernel::FacetMesh mesh = kernel::readStl(binaryStl(triangles), 1.0);
    const kernel::FacetMeasures measured = kernel::facetMeasures(mesh);
    const bool welded = gap < 1e-5F;
    CHECK(mesh.triangles.size() == 12);
    CHECK(mesh.points.size() == (welded ? 8U : 9U));
    CHECK(measured.closed == welded);
    if (welded) {
      CHECK_THAT(measured.volume, WithinRel(6000.0, 1e-9));
    }
  }
}

TEST_CASE("a solid exported as STL reads back closed, of its volume within the chordal tolerance, and writes the same file again") {
  const double chord = 0.08;
  const double angle = 30.0 * pi / 180.0;
  const auto text = [](const std::vector<std::byte>& bytes) { return std::string(reinterpret_cast<const char*>(bytes.data()), bytes.size()); };
  std::vector<kernel::Solid> parts;
  parts.push_back(kernel::Solid::sphere({0.0, 0.0, 0.0}, 10.0, "ball"));
  parts.push_back(kernel::Solid::cone({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 6.0, 0.0, 10.0, "point"));
  parts.push_back(kernel::Solid::box({-20.0, -20.0, 0.0}, 40.0, 40.0, 8.0, "plate")
                      .subtracted(kernel::Solid::cylinder({5.0, 5.0, -1.0}, {0.0, 0.0, 1.0}, 4.0, 10.0, "bore")));
  for (const kernel::Solid& part : parts) {
    const kernel::ShapeStats exact = part.stats();
    const std::vector<const kernel::Solid*> solids = {&part};
    for (const bool binary : {true, false}) {
      CAPTURE(exact.volume, binary);
      const auto first = kernel::exportStl(solids, chord, binary, 1.0, angle);
      const kernel::FacetMesh mesh = kernel::readStl(text(first), 1.0);
      CHECK(mesh.degenerate == 0);
      const kernel::FacetMeasures measured = kernel::facetMeasures(mesh);
      REQUIRE(measured.closed);
      CHECK(std::abs(measured.volume - exact.volume) <= chord * exact.area);
      CHECK_THAT(measured.area, WithinRel(exact.area, 0.02));
      Document again;
      again.add("importedBody", stlParams(text(first)));
      const std::vector<const kernel::Solid*> read = {&again.bodies().front().solid};
      const auto second = kernel::exportStl(read, chord, binary, 1.0, angle);
      CHECK(kernel::readStl(text(second), 1.0).triangles.size() == mesh.triangles.size());
      CHECK(second == first);
    }
    // In inches, read back as inches: the same volume.
    const auto inches = kernel::exportStl(solids, chord, true, 25.4, angle);
    const kernel::FacetMeasures measured = kernel::facetMeasures(kernel::readStl(text(inches), 25.4));
    REQUIRE(measured.closed);
    CHECK(std::abs(measured.volume - exact.volume) <= chord * exact.area);
  }
}

namespace {

std::vector<Triangle> turnedInwards(std::vector<Triangle> triangles) {
  for (Triangle& triangle : triangles) {
    std::swap(triangle[1], triangle[2]);
  }
  return triangles;
}

// The volume of each body of the import of `file`, which must all be closed. A facet body holding a
// cavity is two shells, which the check of its faces finds invalid: `hollow` names it.
std::vector<double> bodyVolumes(const std::string& file, bool convert = false, const std::string& hollow = "") {
  Document document;
  document.add("importedBody", stlParams(file, "mm", convert));
  std::vector<double> volumes;
  CHECK(document.state()["features"][0]["info"]["bodies"].size() == document.bodies().size());
  for (const model::Body& body : document.bodies()) {
    CAPTURE(body.name);
    CHECK(body.facet == !convert);
    const Json measured = document.measure("body", {{"body", body.name}});
    if (!convert) {
      CHECK(measured["closed"] == true);
    }
    CHECK(body.solid.stats().valid == (body.name != hollow));
    volumes.push_back(measured["volume"].get<double>());
  }
  return volumes;
}

void checkVolumes(const std::vector<double>& volumes, const std::vector<double>& expected) {
  REQUIRE(volumes.size() == expected.size());
  for (std::size_t k = 0; k < volumes.size(); ++k) {
    CHECK_THAT(volumes[k], WithinRel(expected[k], 1e-9));
  }
}

}  // namespace

TEST_CASE("an STL of bodies that touch is read as a closed facet body for each") {
  SECTION("on a face, their triangles crossing the other way") {
    const std::vector<Triangle> twin = joined(boxTriangles(), shifted(boxTriangles(), 10.0F));
    REQUIRE_FALSE(kernel::facetMeasures(kernel::readStl(binaryStl(twin), 1.0)).closed);
    checkVolumes(bodyVolumes(binaryStl(twin)), {6000.0, 6000.0});
    checkVolumes(bodyVolumes(textStl(twin)), {6000.0, 6000.0});
    checkVolumes(bodyVolumes(binaryStl(twin), true), {6000.0, 6000.0});
    Document document;
    document.add("importedBody", stlParams(binaryStl(twin)));
    REQUIRE(document.bodies().size() == 2);
    CHECK(document.bodies()[0].solid.faceNames().size() == 12);
    CHECK(document.bodies()[1].solid.vertexNames().size() == 8);
    CHECK(document.bodies()[0].solid.faceNames().front() != document.bodies()[1].solid.faceNames().front());
    CHECK(document.state()["features"][0]["info"]["closed"] == true);
    CHECK(document.state()["features"][0]["info"]["triangles"] == 24);
  }
  SECTION("three in a row, and four round one edge") {
    checkVolumes(bodyVolumes(binaryStl(joined(joined(boxTriangles(), shifted(boxTriangles(), 10.0F)), shifted(boxTriangles(), 20.0F)))), {6000.0, 6000.0, 6000.0});
    std::vector<Triangle> four = boxTriangles();
    for (const auto& [dx, dy] : std::vector<std::pair<float, float>>{{-10.0F, 0.0F}, {-10.0F, -20.0F}, {0.0F, -20.0F}}) {
      four = joined(four, shifted(boxTriangles(), dx, dy));
    }
    checkVolumes(bodyVolumes(binaryStl(four)), {6000.0, 6000.0, 6000.0, 6000.0});
  }
  SECTION("on an edge, on a corner, or apart") {
    checkVolumes(bodyVolumes(binaryStl(joined(boxTriangles(), shifted(boxTriangles(), 10.0F, 20.0F)))), {6000.0, 6000.0});
    checkVolumes(bodyVolumes(binaryStl(joined(boxTriangles(), shifted(boxTriangles(), 10.0F, 20.0F, 30.0F)))), {6000.0, 6000.0});
    checkVolumes(bodyVolumes(binaryStl(joined(boxTriangles(), shifted(boxTriangles(), 50.0F)))), {6000.0, 6000.0});
  }
  SECTION("a cavity stays in the body around it") {
    std::vector<Triangle> inner = shifted(boxTriangles(), 1.0F, 1.0F, 1.0F);
    for (Triangle& triangle : inner) {
      for (auto& corner : triangle) {
        for (float& value : corner) {
          value = 1.0F + (value - 1.0F) * 0.5F;
        }
      }
    }
    std::vector<Triangle> outer = boxTriangles();
    for (Triangle& triangle : outer) {
      for (auto& corner : triangle) {
        for (float& value : corner) {
          value *= 2.0F;
        }
      }
    }
    const std::vector<Triangle> hollow = joined(outer, turnedInwards(inner));
    checkVolumes(bodyVolumes(binaryStl(hollow), false, "1"), {48000.0 - 750.0});
    checkVolumes(bodyVolumes(binaryStl(joined(hollow, shifted(boxTriangles(), 100.0F))), false, "1:1"), {48000.0 - 750.0, 6000.0});
  }
  SECTION("an open piece is a body of its own, left open") {
    Document document;
    document.add("importedBody", stlParams(binaryStl(joined(joined(boxTriangles(true), shifted(boxTriangles(), 50.0F)), shifted(boxTriangles(true), 100.0F)))));
    REQUIRE(document.bodies().size() == 3);
    for (const std::size_t k : {0U, 2U}) {
      const Json open = document.measure("body", {{"body", document.bodies()[k].name}});
      CHECK(open["closed"] == false);
      CHECK(open["triangles"] == 10);
    }
    CHECK_THAT(document.measure("body", {{"body", document.bodies()[1].name}})["volume"].get<double>(), WithinRel(6000.0, 1e-9));
    CHECK(document.state()["features"][0]["info"]["closed"] == false);
    CHECK(contains(refusal([&] { Document().add("importedBody", stlParams(binaryStl(joined(boxTriangles(true), shifted(boxTriangles(), 50.0F))), "mm", true)); }), "not closed"));
  }
  SECTION("a file turned inwards whole keeps its cavity in its body") {
    std::vector<Triangle> outer = boxTriangles();
    std::vector<Triangle> inner = shifted(boxTriangles(), 2.0F, 2.0F, 2.0F);
    for (Triangle& triangle : inner) {
      for (auto& corner : triangle) {
        for (std::size_t axis = 0; axis < 3; ++axis) {
          corner[axis] = 2.0F + (corner[axis] - 2.0F) * 0.25F;
        }
      }
    }
    checkVolumes(bodyVolumes(binaryStl(turnedInwards(joined(outer, turnedInwards(inner)))), false, "1"), {6000.0 - 93.75});
  }
  SECTION("open pieces after the closed ones are one open body") {
    Document document;
    document.add("importedBody", stlParams(binaryStl(joined(joined(boxTriangles(), shifted(boxTriangles(true), 50.0F)), shifted(boxTriangles(true), 100.0F)))));
    REQUIRE(document.bodies().size() == 2);
    CHECK(document.bodies()[0].name == "1:1");
    CHECK(document.bodies()[1].name == "1:2");
    CHECK(document.measure("body", {{"body", "1:2"}})["triangles"] == 20);
    CHECK(document.state()["features"][0]["info"]["open"] == 1);
  }
  SECTION("a document saved before keeps the file one body") {
    Json params = stlParams(binaryStl(joined(boxTriangles(), shifted(boxTriangles(), 10.0F))));
    params.erase("bodies");
    Document document;
    document.add("importedBody", params);
    REQUIRE(document.bodies().size() == 1);
    CHECK(document.bodies().front().name == "1");
  }
  SECTION("bodies whose triangles interleave in the file stay one body") {
    const std::vector<Triangle> first = boxTriangles();
    const std::vector<Triangle> second = shifted(boxTriangles(), 10.0F);
    std::vector<Triangle> mixed;
    mixed.reserve(first.size() * 2);
    for (std::size_t k = 0; k < first.size(); ++k) {
      mixed.push_back(first[k]);
      mixed.push_back(second[k]);
    }
    Document document;
    document.add("importedBody", stlParams(binaryStl(mixed)));
    CHECK(document.bodies().size() == 1);
    CHECK(document.state()["features"][0]["info"]["closed"] == false);
  }
  SECTION("a fin on an edge leaves the mesh one open body") {
    const std::vector<Triangle> fin = joined(boxTriangles(), std::vector<Triangle>{Triangle{{{0, 0, 0}, {10, 0, 0}, {5, -10, -10}}}});
    Document document;
    document.add("importedBody", stlParams(binaryStl(fin)));
    CHECK(document.bodies().size() == 1);
    CHECK(document.measure("body", Json::object())["closed"] == false);
  }
}

TEST_CASE("solids exported together as STL read back as a body for each, of its volume within the chordal tolerance") {
  const double chord = 0.05;
  const double angle = 20.0 * pi / 180.0;
  const auto text = [](const std::vector<std::byte>& bytes) { return std::string(reinterpret_cast<const char*>(bytes.data()), bytes.size()); };
  const kernel::Solid plate = kernel::Solid::box({0.0, 0.0, 0.0}, 40.0, 40.0, 8.0, "plate");
  const kernel::Solid pin = kernel::Solid::cylinder({20.0, 20.0, 8.0}, {0.0, 0.0, 1.0}, 6.0, 10.0, "pin");
  const kernel::Solid block = kernel::Solid::box({40.0, 0.0, 0.0}, 10.0, 40.0, 8.0, "block");
  const auto checkRead = [&](const std::vector<const kernel::Solid*>& solids) {
    std::vector<double> volumes = bodyVolumes(text(kernel::exportStl(solids, chord, true, 1.0, angle)));
    REQUIRE(volumes.size() == solids.size());
    std::vector<kernel::ShapeStats> exact;
    exact.reserve(solids.size());
    for (const kernel::Solid* solid : solids) {
      exact.push_back(solid->stats());
    }
    std::sort(volumes.begin(), volumes.end());
    std::sort(exact.begin(), exact.end(), [](const kernel::ShapeStats& a, const kernel::ShapeStats& b) { return a.volume < b.volume; });
    for (std::size_t k = 0; k < solids.size(); ++k) {
      CAPTURE(k, exact[k].volume, volumes[k]);
      CHECK(std::abs(volumes[k] - exact[k].volume) <= chord * exact[k].area);
    }
  };
  const kernel::Solid fused = plate.united(pin);
  checkRead({&fused});
  checkRead({&plate, &pin});
  checkRead({&plate, &block});
  checkRead({&plate, &pin, &block});
}

TEST_CASE("a block of a thousand pores reads as one body with its cavities, in bounded time") {
  std::vector<Triangle> block = boxTriangles();
  for (Triangle& triangle : block) {
    for (auto& corner : triangle) {
      corner = {corner[0] * 10.0F, corner[1] * 5.0F, corner[2] * 10.0F / 3.0F};
    }
  }
  std::size_t pores = 0;
  for (int i = 0; i < 12; ++i) {
    for (int j = 0; j < 12; ++j) {
      for (int k = 0; k < 12; ++k) {
        std::vector<Triangle> pore = boxTriangles();
        for (Triangle& triangle : pore) {
          for (auto& corner : triangle) {
            corner = {4.0F + 8.0F * static_cast<float>(i) + corner[0] / 10.0F, 4.0F + 8.0F * static_cast<float>(j) + corner[1] / 20.0F,
                      4.0F + 8.0F * static_cast<float>(k) + corner[2] / 30.0F};
          }
        }
        block = joined(block, turnedInwards(pore));
        ++pores;
      }
    }
  }
  const auto start = std::chrono::steady_clock::now();
  checkVolumes(bodyVolumes(binaryStl(block), false, "1"), {1.0e6 - static_cast<double>(pores)});
  CHECK(std::chrono::steady_clock::now() - start < std::chrono::seconds(20));
}

TEST_CASE("the bodies of one STL file share the display limit") {
  const SmallLimits small;
  Document document;
  document.add("importedBody", stlParams(binaryStl(joined(rippledRing(50, 40), shifted(rippledRing(50, 40), 100.0F)))));
  REQUIRE(document.bodies().size() == 2);
  const kernel::Mesh mesh = model::meshOf(document.bodies(), 0.1);
  CHECK(mesh.indices.size() / 3 <= SmallLimits::display);
  CHECK(document.state()["features"][0]["info"]["displaySimplified"] == true);
}

namespace {

// Two quads of 10 by 10 sharing the ridge x = 10, the second turned up by 20 degrees: an open mesh with six border
// edges, two diagonals in their own planes and the ridge, which folds by 20 degrees.
std::vector<Triangle> roofTriangles() {
  const float rise = std::sin(20.0F * static_cast<float>(pi) / 180.0F) * 10.0F;
  const float run = 10.0F + std::cos(20.0F * static_cast<float>(pi) / 180.0F) * 10.0F;
  return {
      {{{0, 0, 0}, {10, 0, 0}, {10, 10, 0}}}, {{{0, 0, 0}, {10, 10, 0}, {0, 10, 0}}},
      {{{10, 0, 0}, {run, 0, rise}, {run, 10, rise}}}, {{{10, 0, 0}, {run, 10, rise}, {10, 10, 0}}},
  };
}

std::size_t drawnEdges(const Json& params) {
  Document document;
  document.add("importedBody", params);
  return model::meshOf(document.bodies(), 0.1).edgeRanges.size() / 3;
}

Json withFeatureAngle(Json params, double degrees) {
  params["featureAngle"] = degrees;
  return params;
}

}  // namespace

TEST_CASE("the fold angle chosen at import decides which edges of a facet body are drawn") {
  const Json roof = stlParams(binaryStl(roofTriangles()));
  CHECK(drawnEdges(roof) == 6U);
  CHECK(drawnEdges(withFeatureAngle(roof, 30.0)) == 6U);
  CHECK(drawnEdges(withFeatureAngle(roof, 10.0)) == 7U);
  CHECK(drawnEdges(withFeatureAngle(roof, 20.5)) == 6U);
  CHECK(drawnEdges(withFeatureAngle(roof, 19.5)) == 7U);

  // A rippled surface draws fewer edges the larger the angle, the same drawn whole and simplified.
  const Json ring = stlParams(binaryStl(rippledRing(40, 30)));
  const auto counts = [&] {
    return std::array{drawnEdges(withFeatureAngle(ring, 10.0)), drawnEdges(withFeatureAngle(ring, 30.0)), drawnEdges(withFeatureAngle(ring, 60.0))};
  };
  const auto whole = counts();
  CHECK(whole[0] > whole[1]);
  CHECK(whole[1] > whole[2]);
  CHECK(whole[1] == drawnEdges(ring));
  {
    const SmallLimits small;
    const auto simplified = counts();
    CHECK(simplified[0] > simplified[1]);
    CHECK(simplified[1] > simplified[2]);
  }

  CHECK_THROWS(drawnEdges(withFeatureAngle(roof, 0.0)));
  CHECK_THROWS(drawnEdges(withFeatureAngle(roof, 91.0)));
}

TEST_CASE("an STL export welds the points of open edges within the adjacency tolerance asked, and only those") {
  std::vector<Triangle> cracked = boxTriangles();
  cracked[10][2][0] += 1e-3F;
  const auto open = kernel::stlMeshOf(cracked);
  CHECK(open.points.size() == 9U);
  CHECK_FALSE(kernel::facetMeasures(open).closed);
  const auto welded = kernel::stlMeshOf(cracked, 5e-3);
  CHECK(welded.points.size() == 8U);
  CHECK(welded.triangles.size() == 12U);
  const kernel::FacetMeasures measured = kernel::facetMeasures(welded);
  CHECK(measured.closed);
  CHECK_THAT(measured.volume, WithinRel(6000.0, 1e-3));
  CHECK(kernel::stlMeshOf(cracked, 5e-4).points.size() == 9U);

  // A closed solid has no open edge: the tolerance changes nothing in the file, which is the same twice.
  Document document;
  document.add("cylinder", {{"diameter", 20.0}, {"height", 10.0}});
  const std::vector<const kernel::Solid*> solids = {&document.bodies().front().solid};
  const auto plain = kernel::exportStl(solids, 0.5, true, 1.0, kernel::StlWriteOptions{});
  const auto tolerant = kernel::exportStl(solids, 0.5, true, 1.0, kernel::StlWriteOptions{0.5, 0.2, true});
  CHECK(tolerant == plain);
  CHECK(kernel::exportStl(solids, 0.5, true, 1.0, kernel::StlWriteOptions{0.5, 0.2, true}) == tolerant);
  CHECK_THROWS_AS(kernel::exportStl(solids, 0.5, true, 1.0, kernel::StlWriteOptions{0.5, -0.1, true}), std::invalid_argument);
}

TEST_CASE("an STL export without normals writes zero normals and the same triangles") {
  Document document;
  document.add("block", {{"dx", 10.0}, {"dy", 20.0}, {"dz", 30.0}});
  const std::vector<const kernel::Solid*> solids = {&document.bodies().front().solid};
  const auto with = kernel::exportStl(solids, 0.1, true, 1.0, kernel::StlWriteOptions{});
  const auto without = kernel::exportStl(solids, 0.1, true, 1.0, kernel::StlWriteOptions{0.5, 0.0, false});
  REQUIRE(countOf(with) == 12U);
  REQUIRE(with.size() == without.size());
  const auto normalOf = [](const std::vector<std::byte>& file, std::size_t record) {
    std::array<float, 3> normal{};
    std::memcpy(normal.data(), file.data() + 84 + record * 50, 12);
    return normal;
  };
  for (std::size_t record = 0; record < 12; ++record) {
    const auto given = normalOf(with, record);
    CHECK_THAT(given[0] * given[0] + given[1] * given[1] + given[2] * given[2], WithinAbs(1.0, 1e-6));
    CHECK(normalOf(without, record) == std::array<float, 3>{0.0F, 0.0F, 0.0F});
    CHECK(std::memcmp(with.data() + 84 + record * 50 + 12, without.data() + 84 + record * 50 + 12, 38) == 0);
  }
  CHECK(kernel::exportStl(solids, 0.1, true, 1.0, kernel::StlWriteOptions{0.5, 0.0, false}) == without);

  // Read back, the file is the same closed box, and the text form writes the zeros too.
  Document again;
  again.add("importedBody", stlParams(std::string(reinterpret_cast<const char*>(without.data()), without.size())));
  CHECK_THAT(again.measure("body", Json::object())["volume"].get<double>(), WithinRel(6000.0, 1e-9));
  const auto text = kernel::exportStl(solids, 0.1, false, 1.0, kernel::StlWriteOptions{0.5, 0.0, false});
  const std::string written(reinterpret_cast<const char*>(text.data()), text.size());
  std::size_t zeros = 0;
  for (std::size_t at = written.find("facet normal 0.00000"); at != std::string::npos; at = written.find("facet normal 0.00000", at + 1)) {
    ++zeros;
  }
  CHECK(zeros == 12U);
}
