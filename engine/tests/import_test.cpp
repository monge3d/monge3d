// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <cmath>
#include <numbers>
#include <regex>

#include "assembly_support.hpp"
#include "modeling_support.hpp"

using namespace support;

namespace {

Json delta(double x, double y, double z) { return {{"type", "deltaXyz"}, {"translation", {x, y, z}}}; }

constexpr double dx = 10.0;
constexpr double dy = 20.0;
constexpr double dz = 30.0;

std::string boxStep() { return kernel::Solid::box(dx, dy, dz).toStep(); }

// The entity of `text` whose record starts with `type`, as "#n".
std::string entityOf(const std::string& text, const std::string& type) {
  std::smatch found;
  REQUIRE(std::regex_search(text, found, std::regex("(#[0-9]+) *= *" + type + "\\(")));
  return found[1].str();
}

std::string replaced(const std::string& text, const std::string& pattern, const std::string& with) {
  const std::string result = std::regex_replace(text, std::regex(pattern), with);
  REQUIRE(result != text);
  return result;
}

// The name of the one edge of `body` between the faces `one` and `other`.
std::string edgeOf(const Document& document, const std::string& body, const std::string& one, const std::string& other) {
  std::vector<std::string> found;
  for (const auto& name : bodyOf(document, body).edgeNames()) {
    if (contains(name, one) && contains(name, other)) {
      found.push_back(name);
    }
  }
  REQUIRE(found.size() == 1);
  return found.front();
}

// The name of the planar face of `body` whose outward normal is `normal`.
std::string faceFacing(const Document& document, const std::string& body, const std::array<double, 3>& normal) {
  const kernel::Solid& solid = bodyOf(document, body);
  std::vector<std::string> found;
  for (const auto& name : solid.faceNames()) {
    const auto frame = solid.planarFaceFrame(solid.faceByName(name).value_or(0));
    if (frame && frame->normal[0] * normal[0] + frame->normal[1] * normal[1] + frame->normal[2] * normal[2] > 0.999) {
      found.push_back(name);
    }
  }
  REQUIRE(found.size() == 1);
  return found.front();
}

// The body imported from `step` has its top raised by 5 and is checked as a box of dx x dy x (dz + 5).
void raisesTop(const std::string& step) {
  Document document;
  document.add("importedBody", {{"content", step}});
  REQUIRE(document.bodies().size() == 1);
  const std::string body = document.bodies().front().name;
  CHECK_THAT(volume(document, body), WithinRel(dx * dy * dz, 1e-9));
  CHECK(bodyOf(document, body).stats().faces == 6);
  document.add("moveFace", {{"faces", {faceFacing(document, body, {0.0, 0.0, 1.0})}}, {"motion", delta(0.0, 0.0, 5.0)}});
  CHECK(errorOf(document, 2).empty());
  CHECK_THAT(volume(document, body), WithinRel(dx * dy * (dz + 5.0), 1e-9));
  CHECK(bodyOf(document, body).stats().faces == 6);
  CHECK(bodyOf(document, body).stats().edges == 12);
  checkSound(document);
}

// `step` with its solid written as a shell based surface model: what a file of surfaces holds.
std::string asSurfaces(const std::string& step) {
  const std::string shell = replaced(step, R"(MANIFOLD_SOLID_BREP\(('[^']*'),(#[0-9]+)\))", "SHELL_BASED_SURFACE_MODEL($1,($2))");
  return replaced(shell, "ADVANCED_BREP_SHAPE_REPRESENTATION", "MANIFOLD_SURFACE_SHAPE_REPRESENTATION");
}

std::string withEntities(const std::string& step, const std::string& entities) {
  return replaced(step, R"(ENDSEC;\s*END-ISO-10303-21;\s*$)", entities + "ENDSEC;\nEND-ISO-10303-21;");
}

// The part of `step` placed in an assembly of its own once for each shift along X,
// as exporters write a part with its product structure.
std::string assemblyOf(const std::string& step, const std::vector<double>& shifts) {
  const std::string part = entityOf(step, "PRODUCT_DEFINITION");
  const std::string shape = entityOf(step, "ADVANCED_BREP_SHAPE_REPRESENTATION");
  const std::string axis = entityOf(step, "AXIS2_PLACEMENT_3D");
  const std::string context = entityOf(step, "PRODUCT_DEFINITION_CONTEXT");
  const std::string productContext = entityOf(step, "PRODUCT_CONTEXT");
  std::smatch units;
  REQUIRE(std::regex_search(step, units, std::regex(shape + R"( = ADVANCED_BREP_SHAPE_REPRESENTATION\('[^']*',\([^)]*\),(#[0-9]+)\))")));
  std::string placements;
  std::string occurrences;
  for (std::size_t k = 0; k < shifts.size(); ++k) {
    const auto id = [&](std::size_t offset) { return "#" + std::to_string(910 + 10 * k + offset); };
    placements += (k == 0 ? "" : ",") + id(0);
    occurrences += id(0) + " = AXIS2_PLACEMENT_3D(''," + id(1) + "," + id(2) + "," + id(3) + ");\n";
    occurrences += id(1) + " = CARTESIAN_POINT('',(" + std::to_string(shifts[k]) + ",0.,0.));\n";
    occurrences += id(2) + " = DIRECTION('',(0.,0.,1.));\n";
    occurrences += id(3) + " = DIRECTION('',(1.,0.,0.));\n";
    occurrences += id(4) + " = NEXT_ASSEMBLY_USAGE_OCCURRENCE('" + std::to_string(k + 1) + "','part','',#902," + part + ",$);\n";
    occurrences += id(5) + " = PRODUCT_DEFINITION_SHAPE('',''," + id(4) + ");\n";
    occurrences += id(6) + " = ITEM_DEFINED_TRANSFORMATION('',''," + axis + "," + id(0) + ");\n";
    occurrences += id(7) + " = ( REPRESENTATION_RELATIONSHIP('',''," + shape + ",#904) REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(" + id(6) +
                   ") SHAPE_REPRESENTATION_RELATIONSHIP() );\n";
    occurrences += id(8) + " = CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(" + id(7) + "," + id(5) + ");\n";
  }
  return withEntities(step, "#900 = PRODUCT('assembly','assembly','',(" + productContext + "));\n" +
                                "#901 = PRODUCT_DEFINITION_FORMATION('','',#900);\n" +
                                "#902 = PRODUCT_DEFINITION('design','',#901," + context + ");\n" +
                                "#903 = PRODUCT_DEFINITION_SHAPE('','',#902);\n" +
                                "#904 = SHAPE_REPRESENTATION('',(" + placements + ")," + units[1].str() + ");\n" +
                                "#905 = SHAPE_DEFINITION_REPRESENTATION(#903,#904);\n" + occurrences);
}

// The faces of the closed shell of `step`, in the order written.
std::vector<std::string> shellFaces(const std::string& step) {
  std::smatch found;
  REQUIRE(std::regex_search(step, found, std::regex(R"(CLOSED_SHELL\('[^']*',\(([^)]*)\)\))")));
  std::vector<std::string> faces;
  const std::string list = found[1].str();
  const std::regex entity("#[0-9]+");
  for (std::sregex_iterator face(list.begin(), list.end(), entity), end; face != end; ++face) {
    faces.push_back(face->str());
  }
  return faces;
}

std::string joined(const std::vector<std::string>& items, std::size_t from, std::size_t to) {
  std::string text;
  for (std::size_t k = from; k < to; ++k) {
    text += (k == from ? "" : ",") + items[k];
  }
  return text;
}

}  // namespace

TEST_CASE("an imported box has a face moved, however the file holds its solid") {
  const std::string step = boxStep();
  SECTION("a solid written as such") { raisesTop(step); }
  SECTION("the same solid listed twice in its representation") {
    const std::string solid = entityOf(step, "MANIFOLD_SOLID_BREP");
    raisesTop(replaced(step, R"((ADVANCED_BREP_SHAPE_REPRESENTATION\('[^']*',\([^)]*)\))", "$1," + solid + ")"));
  }
  SECTION("a closed shell the file does not call a solid") {
    raisesTop(asSurfaces(step));
    Document document;
    document.add("importedBody", {{"content", asSurfaces(step)}});
    CHECK(infoOf(document, 1)["madeSolid"] == 1);
    CHECK(!infoOf(document, 1).contains("leftOpen"));
  }
  SECTION("a shell written inside out") {
    // Every face turned round: .T. and .F. swapped through a third mark.
    std::string inverted = replaced(asSurfaces(step), R"((ADVANCED_FACE\([^;]*),\.T\.\);)", "$1,.X.);");
    inverted = replaced(inverted, R"((ADVANCED_FACE\([^;]*),\.F\.\);)", "$1,.T.);");
    inverted = replaced(inverted, R"((ADVANCED_FACE\([^;]*),\.X\.\);)", "$1,.F.);");
    raisesTop(inverted);
  }
  SECTION("two open shells that sew into a closed one") {
    const auto faces = shellFaces(step);
    REQUIRE(faces.size() == 6);
    std::string halves = replaced(asSurfaces(step), R"(CLOSED_SHELL\('[^']*',\([^)]*\)\))", "OPEN_SHELL('',(" + joined(faces, 0, 3) + "))");
    halves = replaced(halves, R"(SHELL_BASED_SURFACE_MODEL\(('[^']*'),\((#[0-9]+)\)\))", "SHELL_BASED_SURFACE_MODEL($1,($2,#990))");
    halves = withEntities(halves, "#990 = OPEN_SHELL('',(" + joined(faces, 3, 6) + "));\n");
    raisesTop(halves);
    Document document;
    document.add("importedBody", {{"content", halves}});
    CHECK(infoOf(document, 1)["madeSolid"] == 1);
    CHECK(!infoOf(document, 1).contains("leftOpen"));
  }
  SECTION("the shell of the solid written again on its own") {
    std::string twice = replaced(step, R"((ADVANCED_BREP_SHAPE_REPRESENTATION\('[^']*',\([^)]*)\))", "$1,#990)");
    twice = replaced(twice, "ADVANCED_BREP_SHAPE_REPRESENTATION", "SHAPE_REPRESENTATION");
    twice = withEntities(twice, "#990 = SHELL_BASED_SURFACE_MODEL('',(" + entityOf(step, "CLOSED_SHELL") + "));\n");
    raisesTop(twice);
    Document document;
    document.add("importedBody", {{"content", twice}});
    CHECK(!infoOf(document, 1).contains("madeSolid"));
    CHECK(!infoOf(document, 1).contains("leftOpen"));
  }
  SECTION("a part placed in an assembly") { raisesTop(assemblyOf(step, {0.0})); }
  SECTION("a part exported by Monge3D itself") {
    Document source = block();
    std::vector<const kernel::Solid*> solids{source.solid()};
    Document document;
    document.add("importedBody", {{"content", kernel::exportStep(solids)}});
    REQUIRE(document.bodies().size() == 1);
    document.add("moveFace", {{"faces", {faceFacing(document, "1", {1.0, 0.0, 0.0})}}, {"motion", delta(5.0, 0.0, 0.0)}});
    CHECK(errorOf(document, 2).empty());
    CHECK_THAT(volume(document), WithinRel((width + 5.0) * depth * height, 1e-9));
    checkSound(document);
  }
}

TEST_CASE("an open sheet in a STEP file is left out and counted, and alone it is refused") {
  const std::string step = boxStep();
  // The shell loses its first face and is written open.
  std::string open = replaced(step, R"(MANIFOLD_SOLID_BREP\(('[^']*'),(#[0-9]+)\))", "SHELL_BASED_SURFACE_MODEL($1,($2))");
  open = replaced(open, "ADVANCED_BREP_SHAPE_REPRESENTATION", "MANIFOLD_SURFACE_SHAPE_REPRESENTATION");
  open = replaced(open, R"(CLOSED_SHELL\(('[^']*'),\((#[0-9]+),)", "OPEN_SHELL($1,(");
  Document document;
  CHECK(contains(refusal([&] { document.add("importedBody", {{"content", open}}); }), "do not close into a volume"));
}

TEST_CASE("a STEP file of several solids gives a body for each, and each is edited alone") {
  Document source = block();
  source.add("block", {{"origin", {100.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  std::vector<const kernel::Solid*> solids;
  for (const auto& body : source.bodies()) {
    solids.push_back(&body.solid);
  }
  Document document;
  document.add("importedBody", {{"content", kernel::exportStep(solids)}});
  REQUIRE(document.bodies().size() == 2);
  CHECK(infoOf(document, 1)["bodies"] == Json::array({"1:1", "1:2"}));
  CHECK_THAT(volume(document, "1:1"), WithinRel(blockVolume, 1e-9));
  CHECK_THAT(volume(document, "1:2"), WithinRel(1000.0, 1e-9));
  // The faces are ranked over the whole file.
  CHECK(bodyOf(document, "1:1").faceNames().front() == "imported:1#1");
  CHECK(bodyOf(document, "1:2").faceNames().front() == "imported:1#7");

  const std::string top = faceFacing(document, "1:2", {0.0, 0.0, 1.0});
  document.add("moveFace", {{"faces", {top}}, {"body", "1:2"}, {"motion", delta(0.0, 0.0, 5.0)}});
  CHECK(errorOf(document, 2).empty());
  CHECK_THAT(volume(document, "1:2"), WithinRel(1500.0, 1e-9));
  CHECK_THAT(volume(document, "1:1"), WithinRel(blockVolume, 1e-9));
  checkSound(document);
}

TEST_CASE("a body of several solids is refused by a face edit, saying so") {
  // A bar cut through its middle.
  const kernel::Solid two = kernel::Solid::box(30.0, 10.0, 10.0).subtracted(kernel::Solid::box({10.0, -1.0, -1.0}, 10.0, 12.0, 12.0, "cut"));
  REQUIRE(two.lumps().size() == 2);
  const std::uint32_t face = 1;
  CHECK(contains(refusal([&] { (void)two.facesOffset(std::span(&face, 1), 2.0); }), "the body is 2 separate solids"));
}

TEST_CASE("the direct edits and the blends work on an imported body") {
  // A block with a hole through its top, exported and imported back.
  Document source = block();
  source.add("sketch", circle(faceRef("extrude:2:end"), 20.0, 12.5, 3.0));
  source.add("extrude", {{"sketch", 3}, {"end", -height}, {"boolean", "subtract"}});
  source.add("edgeBlend", {{"edges", {edgeOf(source, "2", "extrude:2:end", "extrude:2:side:12")}}, {"radius", 4.0}});
  const double hole = pi * 9.0 * height;
  const double blend = (1.0 - pi / 4.0) * 16.0 * depth;
  const double whole = blockVolume - hole - blend;
  CHECK_THAT(bodyOf(source, "2").volume(), WithinRel(whole, 1e-9));
  std::vector<const kernel::Solid*> solids{source.solid()};
  const std::string step = kernel::exportStep(solids);

  const auto imported = [&] {
    Document document;
    document.add("importedBody", {{"content", step}});
    REQUIRE(document.bodies().size() == 1);
    CHECK_THAT(volume(document), WithinRel(whole, 1e-9));
    return document;
  };
  const auto faceWhere = [](const Document& document, auto&& test) {
    const kernel::Solid& solid = bodyOf(document, "1");
    std::vector<std::string> found;
    for (const auto& name : solid.faceNames()) {
      if (test(solid.faceGeometry(solid.faceByName(name).value_or(0)), name)) {
        found.push_back(name);
      }
    }
    REQUIRE(found.size() == 1);
    return found.front();
  };
  const auto isHole = [](const kernel::FaceGeometry& geometry, const std::string&) {
    return geometry.kind == kernel::FaceGeometry::Kind::Cylinder && std::abs(geometry.radius - 3.0) < 1e-6;
  };
  const auto isBlend = [](const kernel::FaceGeometry& geometry, const std::string&) {
    return geometry.kind == kernel::FaceGeometry::Kind::Cylinder && std::abs(geometry.radius - 4.0) < 1e-6;
  };
  const int faces = bodyOf(imported(), "1").stats().faces;

  SECTION("Delete Face heals the hole") {
    Document document = imported();
    document.add("deleteFace", {{"faces", {faceWhere(document, isHole)}}});
    CHECK(errorOf(document, 2).empty());
    CHECK_THAT(volume(document), WithinRel(whole + hole, 1e-9));
    CHECK(bodyOf(document, "1").stats().faces == faces - 1);
    checkSound(document);
  }
  SECTION("Offset Region widens the hole") {
    Document document = imported();
    document.add("offsetRegion", {{"faces", {faceWhere(document, isHole)}}, {"distance", 1.0}});
    CHECK(errorOf(document, 2).empty());
    CHECK_THAT(volume(document), WithinRel(whole + hole - pi * 4.0 * height, 1e-9));
    checkSound(document);
  }
  SECTION("Move Face moves the hole") {
    Document document = imported();
    document.add("moveFace", {{"faces", {faceWhere(document, isHole)}}, {"motion", delta(-5.0, 0.0, 0.0)}});
    CHECK(errorOf(document, 2).empty());
    CHECK_THAT(volume(document), WithinRel(whole, 1e-9));
    CHECK(bodyOf(document, "1").stats().faces == faces);
    checkSound(document);
  }
  SECTION("Resize Blend changes the radius of the blend") {
    Document document = imported();
    document.add("resizeBlend", {{"faces", {faceWhere(document, isBlend)}}, {"radius", 2.0}});
    CHECK(errorOf(document, 2).empty());
    CHECK_THAT(volume(document), WithinRel(blockVolume - hole - (1.0 - pi / 4.0) * 4.0 * depth, 1e-9));
    checkSound(document);
  }
  SECTION("Replace Face lays the bottom on a plane below") {
    Document document = imported();
    const std::string bottom = faceFacing(document, "1", {0.0, 0.0, -1.0});
    document.add("replaceFace", {{"faces", {bottom}}, {"replacement", faceRef(bottom)}, {"distance", 5.0}});
    CHECK(errorOf(document, 2).empty());
    CHECK_THAT(volume(document), WithinRel(whole + width * depth * 5.0 - pi * 9.0 * 5.0, 1e-9));
    checkSound(document);
  }
  SECTION("Move Face turns the bottom about one of its edges") {
    Document document = imported();
    const std::string bottom = faceFacing(document, "1", {0.0, 0.0, -1.0});
    const int edges = bodyOf(document, "1").stats().edges;
    const double turn = 2.0 * pi / 180.0;
    const Json hinge = {{"type", "vector"}, {"point", {0.0, 0.0, 0.0}}, {"direction", {-1.0, 0.0, 0.0}}};
    document.add("moveFace", {{"faces", {bottom}}, {"motion", {{"type", "angle"}, {"axis", hinge}, {"angle", 2.0}}}});
    CHECK(errorOf(document, 2).empty());
    // The wedge under the face, less the column of the hole, which carries on down to the new plane.
    const double wedge = std::tan(turn) * (width * depth * depth / 2.0 - pi * 9.0 * 12.5);
    CHECK_THAT(volume(document), WithinRel(whole + wedge, 1e-9));
    const kernel::Solid& solid = bodyOf(document, "1");
    const auto normal = solid.faceGeometry(solid.faceByName(bottom).value_or(0)).direction;
    CHECK(std::abs(normal[0]) < 1e-9);
    CHECK_THAT(normal[1], WithinAbs(-std::sin(turn), 1e-9));
    CHECK_THAT(normal[2], WithinAbs(-std::cos(turn), 1e-9));
    CHECK(solid.stats().faces == faces);
    CHECK(solid.stats().edges == edges);
    checkSound(document);
  }
  SECTION("Pattern Face copies the hole") {
    Document document = imported();
    document.add("patternFace", {{"faces", {faceWhere(document, isHole)}}, {"layout", "linear"},
                                 {"direction1", {{"direction", datum("X")}, {"count", 2}, {"pitch", -10.0}}}});
    CHECK(errorOf(document, 2).empty());
    CHECK_THAT(volume(document), WithinRel(whole - hole, 1e-9));
    checkSound(document);
  }
  SECTION("Edge Blend and Chamfer on its sharp edges") {
    Document document = imported();
    const std::string front = faceFacing(document, "1", {0.0, -1.0, 0.0});
    const std::string left = faceFacing(document, "1", {-1.0, 0.0, 0.0});
    document.add("edgeBlend", {{"edges", {edgeOf(document, "1", front, left)}}, {"radius", 2.0}});
    CHECK(errorOf(document, 2).empty());
    CHECK_THAT(volume(document), WithinRel(whole - (1.0 - pi / 4.0) * 4.0 * height, 1e-9));
    const std::string back = faceFacing(document, "1", {0.0, 1.0, 0.0});
    document.add("chamfer", {{"edges", {edgeOf(document, "1", back, left)}}, {"distance", 2.0}});
    CHECK(errorOf(document, 3).empty());
    CHECK_THAT(volume(document), WithinRel(whole - (1.0 - pi / 4.0) * 4.0 * height - 2.0 * height, 1e-9));
    checkSound(document);
  }
}

TEST_CASE("an open sheet beside a solid is left out and counted, the solid imported") {
  Document source = block();
  source.add("block", {{"origin", {100.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  std::vector<const kernel::Solid*> solids;
  for (const auto& body : source.bodies()) {
    solids.push_back(&body.solid);
  }
  std::string step = kernel::exportStep(solids);
  // The second solid is written as a sheet that has lost a face.
  std::vector<std::smatch> breps;
  const std::regex brepRecord(R"((#[0-9]+) = MANIFOLD_SOLID_BREP\('[^']*',(#[0-9]+)\);)");
  for (std::sregex_iterator found(step.begin(), step.end(), brepRecord), end; found != end; ++found) {
    breps.push_back(*found);
  }
  REQUIRE(breps.size() == 2);
  const std::string brep = breps[1][1].str();
  const std::string shell = breps[1][2].str();
  step = replaced(step, brep + R"( = MANIFOLD_SOLID_BREP\('[^']*',#[0-9]+\);)", brep + " = SHELL_BASED_SURFACE_MODEL('',(" + shell + "));");
  step = replaced(step, shell + R"( = CLOSED_SHELL\('[^']*',\(#[0-9]+,)", shell + " = OPEN_SHELL('',(");
  step = replaced(step, "ADVANCED_BREP_SHAPE_REPRESENTATION", "SHAPE_REPRESENTATION");

  Document document;
  document.add("importedBody", {{"content", step}});
  REQUIRE(document.bodies().size() == 1);
  CHECK_THAT(volume(document, "1"), WithinRel(blockVolume, 1e-9));
  CHECK(bodyOf(document, "1").stats().faces == 6);
  CHECK(infoOf(document, 1)["leftOpen"] == 1);
  CHECK(!infoOf(document, 1).contains("madeSolid"));
}

TEST_CASE("the same part placed twice at different places gives two bodies") {
  Document document;
  document.add("importedBody", {{"content", assemblyOf(boxStep(), {0.0, 100.0})}});
  REQUIRE(document.bodies().size() == 2);
  CHECK_THAT(volume(document, "1:1"), WithinRel(dx * dy * dz, 1e-9));
  CHECK_THAT(volume(document, "1:2"), WithinRel(dx * dy * dz, 1e-9));
  const double first = bodyOf(document, "1:1").massProperties().centroid[0];
  const double second = bodyOf(document, "1:2").massProperties().centroid[0];
  CHECK_THAT(std::abs(second - first), WithinAbs(100.0, 1e-7));
  checkSound(document);
}

TEST_CASE("a part saved when an import of two solids made one body opens with a body for each") {
  Document source = block();
  source.add("block", {{"origin", {100.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  std::vector<const kernel::Solid*> solids;
  for (const auto& body : source.bodies()) {
    solids.push_back(&body.solid);
  }
  Document today;
  today.add("importedBody", {{"content", kernel::exportStep(solids)}});
  today.add("moveFace", {{"faces", {faceFacing(today, "1:2", {0.0, 0.0, 1.0})}}, {"body", "1:2"}, {"motion", delta(0.0, 0.0, 5.0)}});
  today.add("mirrorBody", {{"plane", datum("YZ")}, {"body", "1:1"}});
  CHECK(contains(refusal([&] { today.add("mirrorBody", {{"plane", datum("XZ")}}); }), "several bodies"));
  // A part saved since opens as it was, with nothing to report.
  CHECK(Document::load(today.save()).loadProblems().empty());

  // As a part of that time held it: one body "1", its attributes under that name,
  // and a mirror that took the only body there was.
  Json file = Json::parse(today.save());
  for (Json& feature : file["features"]) {
    if (feature["params"].contains("body")) {
      feature["params"]["body"] = "1";
    }
  }
  Json only = file["features"][2];
  only["id"] = file["nextFeature"];
  only["params"].erase("body");
  file["features"].push_back(only);
  file["nextFeature"] = file["nextFeature"].get<std::uint32_t>() + 1;
  file["current"] = 0;
  file["bodyAttributes"] = {{"1", {{"name", "Bracket"}, {"density", 2700.0}}}};

  const Document opened = Document::load(file.dump());
  REQUIRE(opened.bodies().size() == 2);
  for (const auto& each : opened.bodies()) {
    if (each.name == "1:1" || each.name == "1:2") {
      INFO(each.name);
      CHECK(each.attributes["name"] == "Bracket");
      CHECK(each.attributes["density"] == 2700.0);
    }
  }
  // The move names faces of the second solid only: it is given that body.
  CHECK(errorOf(opened, 2).empty());
  CHECK(opened.state()["features"][1]["params"]["body"] == "1:2");
  CHECK_THAT(volume(opened, "1:2"), WithinRel(1500.0, 1e-9));
  CHECK_THAT(volume(opened, "1:1"), WithinRel(blockVolume, 1e-9));
  // The mirror names no face: it keeps the old name and fails in sight; the one that took the only body fails too.
  CHECK(opened.state()["features"][2]["params"]["body"] == "1");
  CHECK(!errorOf(opened, 3).empty());
  CHECK(contains(errorOf(opened, 4), "several bodies"));
  REQUIRE(opened.loadProblems().size() == 1);
  const Json& problem = opened.loadProblems()[0];
  CHECK(problem["type"] == "import");
  CHECK(problem["feature"] == 1);
  CHECK(problem["bodies"] == Json::array({"1:1", "1:2"}));
  const std::string message = problem["message"].get<std::string>();
  CHECK(contains(message, "now gives 2 bodies"));
  CHECK(contains(message, "1 later feature given the body"));
  CHECK(contains(message, "2 later features to be given one of them"));
}

namespace {

std::string manyPlaced(std::size_t count) {
  std::vector<double> shifts;
  for (std::size_t k = 0; k < count; ++k) {
    shifts.push_back(20.0 * static_cast<double>(k));
  }
  return assemblyOf(boxStep(), shifts);
}

std::size_t occurrences(const std::string& text, const std::string& part) {
  std::size_t count = 0;
  for (auto at = text.find(part); at != std::string::npos; at = text.find(part, at + part.size())) {
    ++count;
  }
  return count;
}

}  // namespace

TEST_CASE("an assembly placing one part hundreds of times gives a body for each, measured as each is placed") {
  constexpr std::size_t count = 300;
  Document document;
  document.add("importedBody", {{"content", manyPlaced(count)}});
  REQUIRE(document.bodies().size() == count);
  const Json state = document.state();
  CHECK_FALSE(state["features"][0]["params"].contains("content"));
  CHECK_THAT(state["stats"]["volume"].get<double>(), WithinRel(count * dx * dy * dz, 1e-9));
  CHECK_THAT(state["stats"]["area"].get<double>(), WithinRel(count * 2.0 * (dx * dy + dy * dz + dx * dz), 1e-9));
  CHECK(state["stats"]["faces"] == 6 * count);
  CHECK(state["stats"]["edges"] == 12 * count);
  CHECK(state["stats"]["valid"] == true);
  const double first = bodyOf(document, "1:1").massProperties().centroid[0];
  const double last = bodyOf(document, "1:300").massProperties().centroid[0];
  CHECK_THAT(last - first, WithinAbs(20.0 * (count - 1), 1e-7));
  CHECK(bodyOf(document, "1:300").faceNames().back() == "imported:1#1800");

  // The same file imported again, and the part replayed: each import names its own faces.
  document.add("importedBody", {{"content", manyPlaced(count)}});
  REQUIRE(document.bodies().size() == 2 * count);
  CHECK(bodyOf(document, "1:1").faceNames().front() == "imported:1#1");
  CHECK(bodyOf(document, "2:1").faceNames().front() == "imported:2#1");
  CHECK(bodyOf(document, "2:300").faceNames().back() == "imported:2#1800");
  const std::string top = faceFacing(document, "2:7", {0.0, 0.0, 1.0});
  document.add("moveFace", {{"faces", {top}}, {"body", "2:7"}, {"motion", delta(0.0, 0.0, 5.0)}});
  CHECK(errorOf(document, 3).empty());
  CHECK_THAT(volume(document, "2:7"), WithinRel(dx * dy * (dz + 5.0), 1e-9));
  CHECK_THAT(volume(document, "1:7"), WithinRel(dx * dy * dz, 1e-9));
  CHECK_THAT(document.state()["stats"]["volume"].get<double>(), WithinRel((2.0 * count * dz + 5.0) * dx * dy, 1e-9));
  checkSound(document);
}

TEST_CASE("undo and redo hold an imported file once however many steps follow it") {
  const std::string step = manyPlaced(100);
  Document document;
  document.add("importedBody", {{"content", step}});
  constexpr int edits = 12;
  for (int k = 0; k < edits; ++k) {
    document.add("block", {{"origin", {0.0, 100.0 + 20.0 * k, 0.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}});
  }
  // Once in the part as saved, once for all the steps that keep it.
  const std::string archived = document.archive(true).dump();
  CHECK(occurrences(archived, "NEXT_ASSEMBLY_USAGE_OCCURRENCE('1'") == 2);
  CHECK(archived.size() < 3 * step.size());

  Document restored = Document::fromArchive(Json::parse(archived));
  for (int k = 0; k < edits; ++k) {
    restored.undo();
  }
  REQUIRE(restored.bodies().size() == 100);
  CHECK_THAT(restored.state()["stats"]["volume"].get<double>(), WithinRel(100 * dx * dy * dz, 1e-9));
  restored.undo();
  CHECK(restored.bodies().empty());
  restored.redo();
  REQUIRE(restored.bodies().size() == 100);
  const Json saved = Json::parse(restored.save());
  CHECK_FALSE(saved["features"][0]["params"].contains("content"));
  CHECK(saved["contents"][saved["features"][0]["pooledContent"].get<std::string>()] == step);
  for (int k = 0; k < edits; ++k) {
    restored.redo();
  }
  CHECK(restored.bodies().size() == 100 + edits);

  // Removed, the file is held by the steps that would bring it back, and by nothing else.
  restored.remove(1);
  CHECK(restored.bodies().size() == edits);
  CHECK(occurrences(restored.archive(true).dump(), "NEXT_ASSEMBLY_USAGE_OCCURRENCE('1'") == 1);
  restored.undo();
  CHECK(restored.bodies().size() == 100 + edits);
}

namespace {

constexpr double boxVolume = dx * dy * dz;
constexpr double boxArea = 2.0 * (dx * dy + dy * dz + dx * dz);

std::size_t triangles(const kernel::Solid& solid) { return solid.tessellate(0.5).indices.size(); }

// A saved history as an engine that held each imported file in every step wrote it.
Json withoutPool(Json archive) {
  for (const char* key : {"undo", "redo"}) {
    for (Json& snapshot : archive[key]) {
      for (Json& feature : snapshot["features"]) {
        if (feature.contains("pooledContent")) {
          feature["params"]["content"] = archive["contents"][feature["pooledContent"].get<std::string>()];
          feature.erase("pooledContent");
        }
      }
    }
  }
  archive.erase("contents");
  archive.erase("contentsVersion");
  return archive;
}

}  // namespace

TEST_CASE("two imports of one file share no change: a boolean, a scale and a mirror leave the other placements as they were") {
  const std::string step = assemblyOf(boxStep(), {0.0, dx / 2.0});
  Document document;
  document.add("importedBody", {{"content", step}});
  document.add("importedBody", {{"content", step}});
  REQUIRE(document.bodies().size() == 4);
  document.add("unite", {{"target", "1:1"}, {"tools", {"2:2"}}});
  CHECK(errorOf(document, 3).empty());
  CHECK_THAT(volume(document, "1:1"), WithinRel(1.5 * boxVolume, 1e-9));
  document.add("scaleBody", {{"body", "2:1"}, {"factor", 2.0}});
  CHECK_THAT(volume(document, "2:1"), WithinRel(8.0 * boxVolume, 1e-9));
  CHECK_THAT(bodyOf(document, "2:1").stats().area, WithinRel(4.0 * boxArea, 1e-9));
  document.add("mirrorBody", {{"body", "1:2"}, {"plane", datum("YZ")}});
  CHECK(errorOf(document, 5).empty());
  for (const std::string name : {"1:2", "5"}) {
    const kernel::ShapeStats stats = bodyOf(document, name).stats();
    CHECK_THAT(stats.volume, WithinRel(boxVolume, 1e-9));
    CHECK_THAT(stats.area, WithinRel(boxArea, 1e-9));
    CHECK(stats.valid);
  }
  CHECK_THAT(bodyOf(document, "5").massProperties().centroid[0], WithinAbs(-dx, 1e-9));
  checkSound(document);

  // A third import of the file still reads two boxes where the file puts them.
  Document fresh;
  fresh.add("importedBody", {{"content", step}});
  CHECK_THAT(volume(fresh, "1:1"), WithinRel(boxVolume, 1e-9));
  CHECK_THAT(volume(fresh, "1:2"), WithinRel(boxVolume, 1e-9));
  CHECK_THAT(bodyOf(fresh, "1:2").massProperties().centroid[0], WithinAbs(dx, 1e-9));
}

TEST_CASE("an STL export leaves the triangles of the bodies on screen as they were") {
  const kernel::Solid cylinder = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 10.0, 20.0, "c");
  const kernel::Solid placed = cylinder.copy();
  const std::size_t before = triangles(cylinder);
  const std::vector<const kernel::Solid*> solids = {&placed};
  (void)kernel::exportStl(solids, 0.001, true);
  CHECK(triangles(cylinder) == before);
  CHECK(triangles(placed) == before);
}

TEST_CASE("a placement of a part measured once is measured where it is placed, and a mirrored placement is refused") {
  const kernel::StepImport imported = kernel::importStep(assemblyOf(boxStep(), {0.0, 20.0}), "imported:1");
  REQUIRE(imported.solids.size() == 2);
  (void)imported.solids[0].stats();
  kernel::Placement moved;
  moved.origin = {0.0, 0.0, 50.0};
  const kernel::Solid placed = imported.solids[1].placed(moved);
  CHECK_THAT(placed.stats().volume, WithinRel(boxVolume, 1e-9));
  CHECK_THAT(placed.stats().area, WithinRel(boxArea, 1e-9));
  CHECK(placed.stats().valid);
  CHECK_THAT(placed.massProperties().centroid[2], WithinAbs(50.0 + dz / 2.0, 1e-9));
  kernel::Placement mirrored;
  mirrored.z = {0.0, 0.0, -1.0};
  CHECK_THROWS(imported.solids[1].placed(mirrored));
}

TEST_CASE("a file of the same size changed by a few bytes is read again") {
  const std::string step = boxStep();
  const std::string wider = std::regex_replace(step, std::regex(R"(\b10\.(?=[,)]))"), "12.");
  REQUIRE(wider.size() == step.size());
  REQUIRE(wider != step);
  Document document;
  document.add("importedBody", {{"content", step}});
  CHECK_THAT(volume(document), WithinRel(boxVolume, 1e-9));
  document.update(1, {{"content", wider}});
  CHECK(errorOf(document, 1).empty());
  CHECK_THAT(volume(document), WithinRel(12.0 * dy * dz, 1e-9));
  // Given back without its file, as a page sends what `doc.state` showed, the import keeps it.
  document.update(1, {{"format", "step"}});
  CHECK_THAT(volume(document), WithinRel(12.0 * dy * dz, 1e-9));
  const Json saved = Json::parse(document.save());
  CHECK(saved["contents"][saved["features"][0]["pooledContent"].get<std::string>()] == wider);
}

TEST_CASE("a saved history whose steps each hold the imported file restores, with undo and redo") {
  Document document;
  document.add("importedBody", {{"content", manyPlaced(3)}});
  document.add("block", {{"origin", {0.0, 100.0, 0.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}});
  document.remove(1);
  document.undo();
  const Json old = withoutPool(document.archive(true));
  REQUIRE(old["redo"].size() == 1);
  Document restored = Document::fromArchive(old);
  CHECK(restored.loadProblems().empty());
  CHECK(restored.bodies().size() == 4);
  restored.redo();
  CHECK(restored.bodies().size() == 1);
  restored.undo();
  restored.undo();
  CHECK(restored.bodies().size() == 3);
  restored.undo();
  CHECK(restored.bodies().empty());
}

TEST_CASE("a saved history that names an imported file it does not carry is refused, the part kept") {
  Document document;
  document.add("importedBody", {{"content", manyPlaced(2)}});
  document.add("block", {{"origin", {0.0, 100.0, 0.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}});
  const Json archive = document.archive(true);
  REQUIRE(archive["contentsVersion"] == 1);
  const std::string key = archive["contents"].begin().key();
  std::vector<Json> broken(4, archive);
  broken[0]["contents"].erase(key);
  broken[1]["contents"][key] = 12;
  broken[2]["contentsVersion"] = 2;
  broken[3]["undo"][1]["features"][0]["pooledContent"] = Json::array();
  for (const Json& each : broken) {
    Document restored = Document::fromArchive(each);
    CHECK(restored.bodies().size() == 3);
    CHECK_FALSE(restored.canUndo());
    REQUIRE(restored.loadProblems().size() == 1);
    CHECK(restored.loadProblems()[0]["type"] == "history");
    CHECK(contains(restored.loadProblems()[0]["message"].get<std::string>(), "the undo history of the part was not restored"));
  }
}

TEST_CASE("a session saved again sends only the imported files the page does not hold") {
  protocol::Session session("test");
  const auto doc = assembled::call(session, "doc.create")["doc"].get<std::uint32_t>();
  assembled::call(session, "feature.add", {{"doc", doc}, {"type", "importedBody"}, {"params", {{"content", manyPlaced(2)}}}});
  assembled::call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}}}});
  CHECK_FALSE(assembled::call(session, "doc.state", {{"doc", doc}})["features"][0]["params"].contains("content"));
  const Json first = assembled::call(session, "session.save", {{"history", true}});
  const Json& entry = first["documents"][0];
  // The STEP text, its stored binary form and the facets of the part.
  const Json& keys = entry["contentKeys"];
  REQUIRE(keys.size() == 3);
  for (const Json& key : keys) {
    CHECK(entry["contents"].contains(key.get<std::string>()));
  }
  const Json again = assembled::call(session, "session.save", {{"history", true}, {"knownContents", keys}});
  CHECK(again["documents"][0]["contentKeys"] == keys);
  CHECK_FALSE(again["documents"][0].contains("contents"));

  // Restored with the file the page kept, and without it.
  Json whole = again;
  whole["documents"][0]["contents"] = entry["contents"];
  protocol::Session other("test");
  CHECK(assembled::call(other, "session.restore", whole)["problems"].empty());
  assembled::call(other, "doc.undo", {{"doc", doc}});
  CHECK(assembled::call(other, "doc.state", {{"doc", doc}})["bodies"].size() == 2);
  protocol::Session partial("test");
  const Json problems = assembled::call(partial, "session.restore", again)["problems"];
  REQUIRE(problems.size() == 1);
  CHECK(problems[0]["type"] == "history");
  CHECK(assembled::call(partial, "doc.state", {{"doc", doc}})["bodies"].size() == 3);
}

TEST_CASE("a part saved with its imported files apart sends each once and opens again from them") {
  protocol::Session session("test");
  const auto doc = assembled::call(session, "doc.create")["doc"].get<std::uint32_t>();
  const std::string file = manyPlaced(2);
  assembled::call(session, "feature.add", {{"doc", doc}, {"type", "importedBody"}, {"params", {{"content", file}}}});
  assembled::call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}}}});
  const Json first = assembled::call(session, "doc.save", {{"doc", doc}, {"pooled", true}});
  // The STEP text, then its stored binary form, then the facets of the part.
  const Json& keys = first["contentKeys"];
  REQUIRE(keys.size() == 3);
  const std::string key = keys[0].get<std::string>();
  CHECK(first["contents"][key] == file);
  const std::string content = first["content"].get<std::string>();
  CHECK(content.find("ISO-10303-21") == std::string::npos);
  CHECK(content.size() < file.size());

  // Saved again, a file the page holds is named and not sent; the part itself is the same.
  const Json again = assembled::call(session, "doc.save", {{"doc", doc}, {"pooled", true}, {"knownContents", keys}});
  CHECK(again["contentKeys"] == keys);
  CHECK(again["contents"].empty());
  CHECK(again["content"] == first["content"]);
  // Without `pooled`, the file carries its imported files.
  CHECK(assembled::call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>().find("ISO-10303-21") != std::string::npos);

  protocol::Session other("test");
  const Json opened = assembled::call(other, "doc.load", {{"content", content}, {"contents", first["contents"]}});
  const auto back = opened["doc"].get<std::uint32_t>();
  CHECK(opened["problems"].empty());
  const Json state = assembled::call(other, "doc.state", {{"doc", back}});
  CHECK(state["bodies"].size() == 3);
  CHECK(state["features"].size() == 2);
  // Saved from the part opened, it names the file by the same key, and as a whole file it carries it.
  CHECK(assembled::call(other, "doc.save", {{"doc", back}, {"pooled", true}, {"knownContents", keys}})["contentKeys"] == keys);
  CHECK(assembled::call(other, "doc.save", {{"doc", back}})["content"].get<std::string>().find("ISO-10303-21") != std::string::npos);

  // A file it does not name, as those of the other parts of an assembly file, is not kept with it.
  protocol::Session extra("test");
  Json given = first["contents"];
  given["9:other"] = "elsewhere";
  assembled::call(extra, "doc.load", {{"content", content}, {"contents", given}});
  CHECK(assembled::call(extra, "session.save", {{"history", true}})["documents"][0]["contentKeys"] == keys);

  // A file it names and is not given refuses the part, opening nothing.
  protocol::Session missing("test");
  CHECK(assembled::call(missing, "doc.load", {{"content", content}})["error"].get<std::string>().find("an imported file the part names is missing") != std::string::npos);
  CHECK(assembled::call(missing, "doc.load", {{"content", content}, {"contents", {{key, 3}}}}).contains("error"));
  CHECK(assembled::call(missing, "session.save")["documents"].empty());
}

namespace {

// What `doc.state` measures of every body of the part together.
void checkStats(protocol::Session& session, std::uint32_t doc, double volume, int faces, int edges) {
  const Json stats = assembled::call(session, "doc.state", {{"doc", doc}})["stats"];
  CHECK_THAT(stats["volume"].get<double>(), WithinRel(volume, 1e-9));
  CHECK(stats["faces"] == faces);
  CHECK(stats["edges"] == edges);
  CHECK(stats["valid"] == true);
}

// The size of the stored binary forms and facets a file carries beside its STEP texts.
std::size_t storedSize(const Json& file) {
  std::size_t size = 0;
  for (const auto& [key, text] : file["contents"].items()) {
    if (text.get_ref<const std::string&>().starts_with("monge3d-shapes ") || text.get_ref<const std::string&>().starts_with("monge3d-facets ") ||
        text.get_ref<const std::string&>().starts_with("monge3d-picture ")) {
      size += text.get_ref<const std::string&>().size();
    }
  }
  return size;
}

std::uint32_t openedDoc(protocol::Session& session, const std::string& content) {
  const Json opened = assembled::call(session, "doc.load", {{"content", content}});
  INFO(opened.dump());
  REQUIRE(assembled::errorOf(opened).empty());
  CHECK(opened["problems"].empty());
  return opened["doc"].get<std::uint32_t>();
}

}  // namespace

TEST_CASE("a part file holds an imported file once, however many bodies import it, and opens alone") {
  const std::string step = boxStep();
  std::string content;
  {
    protocol::Session session("test");
    const auto doc = assembled::newPart(session, "two boxes");
    for (int k = 0; k < 2; ++k) {
      assembled::call(session, "feature.add", {{"doc", doc}, {"type", "importedBody"}, {"params", {{"content", step}}}});
    }
    assembled::call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"origin", {50.0, 0.0, 0.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}}}});
    checkStats(session, doc, 2 * boxVolume + 125.0, 18, 36);
    content = assembled::call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>();
  }
  const Json file = Json::parse(content);
  CHECK(file["version"] == 4);
  // The STEP text and its stored binary form.
  REQUIRE(assembled::withoutFacets(file["contents"]) == 2);
  const std::string key = file["features"][0]["pooledContent"].get<std::string>();
  CHECK(file["features"][1]["pooledContent"] == key);
  CHECK_FALSE(file["features"][0]["params"].contains("content"));
  CHECK(file["contents"][key] == step);
  CHECK(occurrences(content, "FILE_SCHEMA") == 1);
  CHECK(content.size() < step.size() + storedSize(file) + 4000);

  protocol::Session session("test");
  const auto doc = openedDoc(session, content);
  CHECK(assembled::call(session, "doc.state", {{"doc", doc}})["bodies"].size() == 3);
  checkStats(session, doc, 2 * boxVolume + 125.0, 18, 36);
  // Written again, the file names its imported file by the same key.
  CHECK(Json::parse(assembled::call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>())["contents"].contains(key));
}

TEST_CASE("a part file whose markers carry the working name opens as the same part") {
  const std::string step = boxStep();
  std::string content;
  Json before;
  {
    protocol::Session session("test");
    const auto doc = assembled::newPart(session, "renamed");
    assembled::call(session, "feature.add", {{"doc", doc}, {"type", "importedBody"}, {"params", {{"content", step}}}});
    assembled::call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"origin", {50.0, 0.0, 0.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}}}});
    before = assembled::call(session, "doc.state", {{"doc", doc}})["stats"];
    content = assembled::call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>();
  }
  REQUIRE(Json::parse(content)["format"] == "monge3d-part");
  REQUIRE(content.find("\"monge3d-shapes ") != std::string::npos);
  const std::string former = std::regex_replace(content, std::regex("monge3d-"), "forge3d-");
  REQUIRE(former.find("monge3d-") == std::string::npos);

  protocol::Session session("test");
  const auto doc = openedDoc(session, former);
  const Json after = assembled::call(session, "doc.state", {{"doc", doc}})["stats"];
  CHECK_THAT(after["volume"].get<double>(), WithinRel(boxVolume + 125.0, 1e-9));
  CHECK_THAT(after["volume"].get<double>(), WithinRel(before["volume"].get<double>(), 1e-12));
  CHECK_THAT(after["area"].get<double>(), WithinRel(boxArea + 150.0, 1e-9));
  CHECK_THAT(after["area"].get<double>(), WithinRel(before["area"].get<double>(), 1e-12));
  CHECK(after["faces"] == 12);
  CHECK(after["edges"] == 24);
  CHECK(after["faces"] == before["faces"]);
  CHECK(after["edges"] == before["edges"]);
  CHECK(after["valid"] == true);
  CHECK(Json::parse(assembled::call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>())["format"] == "monge3d-part");
}

TEST_CASE("a part file written with each imported file inside its feature still opens") {
  const std::string step = boxStep();
  const Json old = {{"format", "monge3d-part"},
                    {"version", 2},
                    {"id", "0123456789abcdef0123456789abcdef"},
                    {"nextFeature", 2},
                    {"features", Json::array({{{"id", 1}, {"type", "importedBody"}, {"params", {{"format", "step"}, {"content", step}}}, {"suppressed", false}, {"layer", 1}}})}};
  protocol::Session session("test");
  const auto doc = openedDoc(session, old.dump());
  checkStats(session, doc, boxVolume, 6, 12);
  CHECK_THAT(assembled::call(session, "doc.state", {{"doc", doc}})["stats"]["area"].get<double>(), WithinRel(boxArea, 1e-9));
  const Json again = Json::parse(assembled::call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>());
  CHECK(again["version"] == 4);
  CHECK(assembled::withoutFacets(again["contents"]) == 2);
  CHECK(again["id"] == old["id"]);
}

TEST_CASE("a part or assembly file that names an imported file it does not hold opens nothing") {
  protocol::Session session("test");
  const auto doc = assembled::newPart(session, "box");
  assembled::call(session, "feature.add", {{"doc", doc}, {"type", "importedBody"}, {"params", {{"content", boxStep()}}}});
  Json part = Json::parse(assembled::call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>());
  const auto assembly = assembled::newPart(session, "holder");
  assembled::addComponent(session, assembly, doc);
  Json whole = Json::parse(assembled::call(session, "doc.save", {{"doc", assembly}})["content"].get<std::string>());

  protocol::Session other("test");
  for (Json* file : {&part, &whole}) {
    Json lacking = *file;
    lacking.erase("contents");
    CHECK(assembled::errorOf(assembled::call(other, "doc.load", {{"content", lacking.dump()}})).find("an imported file the part names is missing from the file") != std::string::npos);
    Json unreadable = *file;
    unreadable["contents"] = {{"some key", 3}};
    CHECK(assembled::errorOf(assembled::call(other, "doc.load", {{"content", unreadable.dump()}})).find("the imported files of the file cannot be read") != std::string::npos);
  }
  CHECK(assembled::call(other, "session.save")["documents"].empty());
}

TEST_CASE("an assembly file holds once an imported file several of its parts import") {
  const std::string step = boxStep();
  std::string content;
  {
    protocol::Session session("test");
    const auto first = assembled::newPart(session, "first");
    const auto second = assembled::newPart(session, "second");
    for (const auto doc : {first, second}) {
      assembled::call(session, "feature.add", {{"doc", doc}, {"type", "importedBody"}, {"params", {{"content", step}}}});
    }
    assembled::call(session, "feature.add", {{"doc", second}, {"type", "block"}, {"params", {{"origin", {50.0, 0.0, 0.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}}}});
    const auto assembly = assembled::newPart(session, "holder");
    assembled::addComponent(session, assembly, first);
    assembled::addComponent(session, assembly, second, {{"origin", {0.0, 100.0, 0.0}}});
    content = assembled::call(session, "doc.save", {{"doc", assembly}})["content"].get<std::string>();
  }
  const Json file = Json::parse(content);
  CHECK(file["version"] == 2);
  CHECK(file["parts"].size() == 3);
  CHECK(assembled::withoutFacets(file["contents"]) == 2);
  for (const Json& part : file["parts"]) {
    CHECK_FALSE(part["content"].contains("contents"));
  }
  CHECK(occurrences(content, "FILE_SCHEMA") == 1);
  CHECK(content.size() < step.size() + storedSize(file) + 8000);

  protocol::Session session("test");
  const auto assembly = openedDoc(session, content);
  const Json state = assembled::stateOf(session, assembly);
  REQUIRE(state["parts"].size() == 3);
  for (const Json& part : state["parts"]) {
    const auto doc = part["doc"].get<std::uint32_t>();
    if (part["name"] == "first") {
      checkStats(session, doc, boxVolume, 6, 12);
    } else if (part["name"] == "second") {
      checkStats(session, doc, boxVolume + 125.0, 12, 24);
    }
  }
  const Json all = assembled::call(session, "measure.body", {{"doc", assembly}, {"assembly", true}});
  CHECK_THAT(all["volume"].get<double>(), WithinRel(2 * boxVolume + 125.0, 1e-9));
}

namespace {

std::string smallBoxStep() { return kernel::Solid::box(5.0, 5.0, 5.0).toStep(); }

Json importedFeature(std::uint32_t id, const std::string& key) {
  return {{"id", id}, {"type", "importedBody"}, {"params", {{"format", "step"}}}, {"pooledContent", key}, {"suppressed", false}, {"layer", 1}};
}

Json partOf(Json features, Json contents) {
  const std::size_t next = features.size() + 1;
  Json file = {{"format", "monge3d-part"}, {"version", 3}, {"id", "00000000000000000000000000000abc"}, {"nextFeature", next}, {"features", std::move(features)}};
  if (!contents.empty()) {
    file["contents"] = std::move(contents);
  }
  return file;
}

}  // namespace

TEST_CASE("an assembly file whose parts carry their imported files inside their features still opens") {
  const std::string step = boxStep();
  std::string content;
  {
    protocol::Session session("test");
    const auto first = assembled::newPart(session, "first");
    assembled::call(session, "feature.add", {{"doc", first}, {"type", "importedBody"}, {"params", {{"content", step}}}});
    const auto assembly = assembled::newPart(session, "holder");
    assembled::addComponent(session, assembly, first);
    assembled::addComponent(session, assembly, first, assembled::at(0.0, 100.0, 0.0));
    content = assembled::call(session, "doc.save", {{"doc", assembly}})["content"].get<std::string>();
  }
  // Written as version 1 was: no section, each text inside its feature.
  Json old = Json::parse(content);
  for (Json& part : old["parts"]) {
    part["content"]["version"] = 2;
    for (Json& feature : part["content"]["features"]) {
      if (feature.contains("pooledContent")) {
        feature["params"]["content"] = old["contents"][feature["pooledContent"].get<std::string>()];
        feature.erase("pooledContent");
      }
    }
  }
  old.erase("contents");
  old["version"] = 1;

  protocol::Session session("test");
  const auto assembly = openedDoc(session, old.dump());
  const Json state = assembled::stateOf(session, assembly);
  for (const Json& part : state["parts"]) {
    if (part["name"] == "first") {
      checkStats(session, part["doc"].get<std::uint32_t>(), boxVolume, 6, 12);
    }
  }
  CHECK_THAT(assembled::call(session, "measure.body", {{"doc", assembly}, {"assembly", true}})["volume"].get<double>(), WithinRel(2 * boxVolume, 1e-9));
  const Json again = Json::parse(assembled::call(session, "doc.save", {{"doc", assembly}})["content"].get<std::string>());
  CHECK(again["version"] == 2);
  CHECK(assembled::withoutFacets(again["contents"]) == 2);
}

TEST_CASE("a part file may mix a feature carrying its imported file with ones naming it by key, from the file or given apart") {
  const std::string step = boxStep();
  const std::string small = smallBoxStep();
  // Feature 1 keyed in the file, under a key this engine would not give; feature 2 carries its text.
  Json carried = {{"id", 2}, {"type", "importedBody"}, {"params", {{"format", "step"}, {"content", small}}}, {"suppressed", false}, {"layer", 1}};
  const Json mixed = partOf(Json::array({importedFeature(1, "named by hand"), std::move(carried)}), {{"named by hand", step}});
  protocol::Session session("test");
  const auto doc = openedDoc(session, mixed.dump());
  checkStats(session, doc, boxVolume + 125.0, 12, 24);
  // Saved again, each text is held once, under the key its text gives.
  const Json saved = Json::parse(assembled::call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>());
  // Each with its stored binary form.
  CHECK(assembled::withoutFacets(saved["contents"]) == 4);
  CHECK_FALSE(saved["contents"].contains("named by hand"));
  assembled::call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"origin", {80.0, 0.0, 0.0}}, {"dx", 1.0}, {"dy", 1.0}, {"dz", 1.0}}}});
  const Json history = assembled::call(session, "session.save", {{"history", true}})["documents"][0];
  CHECK(assembled::withoutFacets(history["contents"]) == 4);

  // One key held by the file, another given apart, as the automatic save gives them.
  const Json pooled = assembled::call(session, "doc.save", {{"doc", doc}, {"pooled", true}});
  // Each feature's STEP text, then its stored binary form, then the facets of the part.
  const Json& keys = pooled["contentKeys"];
  REQUIRE(keys.size() == 5);
  Json split = Json::parse(pooled["content"].get<std::string>());
  Json apart = Json::object();
  split["contents"] = Json::object();
  for (std::size_t k = 0; k < keys.size(); ++k) {
    const std::string key = keys[k].get<std::string>();
    (k < 2 ? split["contents"] : apart)[key] = pooled["contents"][key];
  }
  protocol::Session other("test");
  const Json opened = assembled::call(other, "doc.load", {{"content", split.dump()}, {"contents", apart}});
  INFO(opened.dump());
  REQUIRE(assembled::errorOf(opened).empty());
  checkStats(other, opened["doc"].get<std::uint32_t>(), boxVolume + 126.0, 18, 36);
  protocol::Session lacking("test");
  CHECK_FALSE(assembled::errorOf(assembled::call(lacking, "doc.load", {{"content", split.dump()}})).empty());
}

TEST_CASE("a missing imported file is said for a feature whose id is not a number") {
  Json file = partOf(Json::array({importedFeature(1, "absent")}), Json::object());
  file["features"][0]["id"] = "one";
  protocol::Session session("test");
  CHECK(assembled::errorOf(assembled::call(session, "doc.load", {{"content", file.dump()}})).find("feature without an id names absent") != std::string::npos);
}

namespace {

constexpr double shaftRadius = 3.0;
constexpr double shaftLength = 14.0;

// The cross-section of a round bar of radius `shaftRadius` with a flat at `x` from its axis.
double flattenedSection(double x) {
  const double r = shaftRadius;
  return std::numbers::pi * r * r - (r * r * std::acos(x / r) - x * std::sqrt(r * r - x * x));
}

// A shaft along Z with a flat at x = `flat`, chamfered at both ends when `chamfered`, written to a STEP file and imported.
Document flattenedShaft(double flat, bool chamfered) {
  kernel::Solid bar = kernel::Solid::cylinder({0, 0, 0}, {0, 0, 1}, shaftRadius, shaftLength, "shaft");
  if (chamfered) {
    bar = kernel::Solid::cone({0, 0, 0}, {0, 0, 1}, 2.5, shaftRadius, 0.5, "start")
              .united(kernel::Solid::cylinder({0, 0, 0.5}, {0, 0, 1}, shaftRadius, shaftLength - 1.0, "shaft"))
              .united(kernel::Solid::cone({0, 0, shaftLength - 0.5}, {0, 0, 1}, shaftRadius, 2.5, 0.5, "end"));
  }
  Document document;
  document.add("importedBody", {{"content", bar.subtracted(kernel::Solid::box({flat, -5, -1}, 5, 10, 16, "cut")).toStep()}});
  return document;
}

}  // namespace

TEST_CASE("the flat of an imported shaft is moved in") {
  Document document = flattenedShaft(2.8, false);
  const std::string body = document.bodies().front().name;
  REQUIRE_THAT(volume(document, body), WithinRel(flattenedSection(2.8) * shaftLength, 1e-9));
  const std::string flat = faceFacing(document, body, {1.0, 0.0, 0.0});

  SECTION("moved") { document.add("moveFace", {{"faces", {flat}}, {"motion", delta(-1.0, 0.0, 0.0)}}); }
  SECTION("offset") { document.add("offsetFace", {{"faces", {flat}}, {"distance", -1.0}}); }
  CHECK(errorOf(document, 2).empty());
  CHECK_THAT(volume(document, body), WithinRel(flattenedSection(1.8) * shaftLength, 1e-9));
  CHECK(bodyOf(document, body).stats().faces == 4);
  CHECK(bodyOf(document, body).stats().edges == 6);
  CHECK_THAT(faceCentre(document, flat)[0], WithinAbs(1.8, 1e-7));
  checkSound(document);
}

TEST_CASE("the flat of an imported shaft is moved out within its round, the material coming back") {
  Document document = flattenedShaft(1.8, false);
  const std::string body = document.bodies().front().name;
  const std::string flat = faceFacing(document, body, {1.0, 0.0, 0.0});
  document.add("moveFace", {{"faces", {flat}}, {"motion", delta(1.0, 0.0, 0.0)}});
  REQUIRE(errorOf(document, 2).empty());
  CHECK_THAT(volume(document, body), WithinRel(flattenedSection(2.8) * shaftLength, 1e-9));
  CHECK(bodyOf(document, body).stats().faces == 4);
  CHECK(bodyOf(document, body).stats().edges == 6);
  CHECK_THAT(faceCentre(document, flat)[0], WithinAbs(2.8, 1e-7));
  checkSound(document);
}

TEST_CASE("the flat of an imported shaft moved past its round is refused rather than ending the engine") {
  Document document = flattenedShaft(2.8, false);
  const std::string body = document.bodies().front().name;
  const std::string flat = faceFacing(document, body, {1.0, 0.0, 0.0});
  CHECK(contains(refusal([&] { document.add("moveFace", {{"faces", {flat}}, {"motion", delta(1.0, 0.0, 0.0)}}); }),
                 "cannot be moved by 1: there it would no longer meet the faces around it"));
  CHECK(contains(refusal([&] { document.add("offsetFace", {{"faces", {flat}}, {"distance", 1.0}}); }),
                 "there it would no longer meet the faces around it"));
  CHECK(document.state()["features"].size() == 1);
  CHECK_THAT(volume(document, body), WithinRel(flattenedSection(2.8) * shaftLength, 1e-9));
  CHECK(bodyOf(document, body).stats().faces == 4);
  CHECK(bodyOf(document, body).stats().valid);
}

TEST_CASE("the flat of an imported stepped shaft is not moved in where the plane would also cut the wider step") {
  // Radius 3 up to the shoulder at z = 7, radius 5 beyond; the flat at x = 2.8 ends at the shoulder.
  const kernel::Solid shaft = kernel::Solid::cylinder({0, 0, 0}, {0, 0, 1}, 3.0, 7.0, "small")
                                  .united(kernel::Solid::cylinder({0, 0, 7}, {0, 0, 1}, 5.0, 7.0, "large"))
                                  .subtracted(kernel::Solid::box({2.8, -5, -1}, 5, 10, 8, "cut"));
  Document document;
  document.add("importedBody", {{"content", shaft.toStep()}});
  const std::string body = document.bodies().front().name;
  const double before = volume(document, body);
  const int faces = bodyOf(document, body).stats().faces;
  const std::string flat = faceFacing(document, body, {1.0, 0.0, 0.0});
  CHECK(contains(refusal([&] { document.add("moveFace", {{"faces", {flat}}, {"motion", delta(-1.0, 0.0, 0.0)}}); }),
                 "could not be moved by this distance: its neighbours cannot follow"));
  CHECK(document.state()["features"].size() == 1);
  CHECK_THAT(volume(document, body), WithinRel(before, 1e-12));
  CHECK(bodyOf(document, body).stats().faces == faces);
  CHECK(bodyOf(document, body).stats().valid);
}

TEST_CASE("the flat of an imported chamfered pin is moved in, its chamfers cut as the flat goes") {
  Document document = flattenedShaft(2.8, true);
  const std::string body = document.bodies().front().name;
  REQUIRE(bodyOf(document, body).stats().faces == 6);
  const std::string flat = faceFacing(document, body, {1.0, 0.0, 0.0});
  document.add("moveFace", {{"faces", {flat}}, {"motion", delta(-0.2, 0.0, 0.0)}});
  REQUIRE(errorOf(document, 2).empty());
  const Document reference = flattenedShaft(2.6, true);
  const kernel::Solid& expected = reference.bodies().front().solid;
  CHECK_THAT(volume(document, body), WithinRel(expected.volume(), 1e-9));
  CHECK(bodyOf(document, body).stats().faces == 6);
  CHECK(bodyOf(document, body).stats().edges == expected.stats().edges);
  CHECK(bodyOf(document, body).stats().valid);
  CHECK_THAT(faceCentre(document, flat)[0], WithinAbs(2.6, 1e-7));
  checkSound(document);
}

TEST_CASE("the flat of an imported chamfered pin is not moved in so far that it would reach the ends, which it does not border") {
  Document document = flattenedShaft(2.8, true);
  const std::string body = document.bodies().front().name;
  const std::string flat = faceFacing(document, body, {1.0, 0.0, 0.0});
  CHECK(contains(refusal([&] { document.add("moveFace", {{"faces", {flat}}, {"motion", delta(-1.0, 0.0, 0.0)}}); }),
                 "its neighbours cannot follow"));
  CHECK(document.state()["features"].size() == 1);
  CHECK(bodyOf(document, body).stats().faces == 6);
  CHECK(bodyOf(document, body).stats().valid);
}

TEST_CASE("the flat of an imported ball is moved in") {
  constexpr double radius = 4.0;
  const auto flattenedBall = [&](double flat) {
    Document document;
    document.add("importedBody",
                 {{"content", kernel::Solid::sphere({0, 0, 0}, radius, "ball").subtracted(kernel::Solid::box({-5, flat, -5}, 10, 5, 10, "cut")).toStep()}});
    return document;
  };
  Document document = flattenedBall(2.0);
  const std::string body = document.bodies().front().name;
  const std::string flat = faceFacing(document, body, {0.0, 1.0, 0.0});
  document.add("moveFace", {{"faces", {flat}}, {"motion", delta(0.0, -1.0, 0.0)}});
  REQUIRE(errorOf(document, 2).empty());
  const double cap = radius - 1.0;
  // The volume of a sphere is integrated by the library to some ten millionths.
  CHECK_THAT(volume(document, body), WithinRel(4.0 / 3.0 * std::numbers::pi * radius * radius * radius - std::numbers::pi * cap * cap * (3.0 * radius - cap) / 3.0, 1e-6));
  const Document reference = flattenedBall(1.0);
  const kernel::Solid& expected = reference.bodies().front().solid;
  CHECK_THAT(volume(document, body), WithinRel(expected.volume(), 1e-9));
  CHECK(bodyOf(document, body).stats().faces == expected.stats().faces);
  CHECK(bodyOf(document, body).stats().edges == expected.stats().edges);
  CHECK_THAT(faceCentre(document, flat)[1], WithinAbs(1.0, 1e-7));
  checkSound(document);
}

TEST_CASE("the flat of an imported shaft whose axis is not quite in its plane is moved in by a cut once the offset refuses") {
  constexpr double tilt = 1e-6;
  const auto tiltedShaft = [&](double flat) {
    Document document;
    document.add("importedBody", {{"content", kernel::Solid::cylinder({0, 0, 0}, {tilt, 0, 1}, shaftRadius, shaftLength, "shaft")
                                                  .subtracted(kernel::Solid::box({flat, -5, -1}, 5, 10, 16, "cut"))
                                                  .toStep()}});
    return document;
  };
  Document document = tiltedShaft(2.8);
  const std::string body = document.bodies().front().name;
  const std::string flat = faceFacing(document, body, {1.0, 0.0, 0.0});
  document.add("moveFace", {{"faces", {flat}}, {"motion", delta(-1.0, 0.0, 0.0)}});
  REQUIRE(errorOf(document, 2).empty());
  const Document reference = tiltedShaft(1.8);
  CHECK_THAT(volume(document, body), WithinRel(reference.bodies().front().solid.volume(), 1e-9));
  CHECK(bodyOf(document, body).stats().faces == 4);
  CHECK(bodyOf(document, body).stats().edges == 6);
  CHECK_THAT(faceCentre(document, flat)[0], WithinAbs(1.8, 1e-7));
  checkSound(document);
}

TEST_CASE("the flat of an imported stepped shaft whose axis is not quite in its plane keeps the refusal of the offset when the cut fails too") {
  constexpr double tilt = 1e-6;
  const kernel::Solid shaft = kernel::Solid::cylinder({0, 0, 0}, {tilt, 0, 1}, 3.0, 7.0, "small")
                                  .united(kernel::Solid::cylinder({7 * tilt, 0, 7}, {tilt, 0, 1}, 5.0, 7.0, "large"))
                                  .subtracted(kernel::Solid::box({2.8, -5, -1}, 5, 10, 8, "cut"));
  Document document;
  document.add("importedBody", {{"content", shaft.toStep()}});
  const std::string body = document.bodies().front().name;
  const int faces = bodyOf(document, body).stats().faces;
  const std::string flat = faceFacing(document, body, {1.0, 0.0, 0.0});
  CHECK(contains(refusal([&] { document.add("moveFace", {{"faces", {flat}}, {"motion", delta(-1.0, 0.0, 0.0)}}); }),
                 "the faces could not be moved by this distance: their neighbours cannot follow"));
  CHECK(document.state()["features"].size() == 1);
  CHECK(bodyOf(document, body).stats().faces == faces);
  CHECK(bodyOf(document, body).stats().valid);
}

TEST_CASE("the flat of an imported shaft whose axis leans out of its plane is moved in to the volume of the shaft built so") {
  for (const double tilt : {1e-4, 1e-2, 0.1}) {
    for (const double by : {-1.0, -0.2}) {
      CAPTURE(tilt, by);
      const auto tiltedShaft = [&](double flat) {
        Document document;
        document.add("importedBody", {{"content", kernel::Solid::cylinder({0, 0, 0}, {tilt, 0, 1}, shaftRadius, shaftLength, "shaft")
                                                      .subtracted(kernel::Solid::box({flat, -5, -1}, 5, 10, 16, "cut"))
                                                      .toStep()}});
        return document;
      };
      Document document = tiltedShaft(2.8);
      const std::string body = document.bodies().front().name;
      const std::string flat = faceFacing(document, body, {1.0, 0.0, 0.0});
      document.add("moveFace", {{"faces", {flat}}, {"motion", delta(by, 0.0, 0.0)}});
      REQUIRE(errorOf(document, 2).empty());
      const Document reference = tiltedShaft(2.8 + by);
      CHECK_THAT(volume(document, body), WithinRel(reference.bodies().front().solid.volume(), 1e-9));
      CHECK(bodyOf(document, body).stats().faces == 4);
      CHECK(bodyOf(document, body).stats().edges == 6);
      CHECK_THAT(faceCentre(document, flat)[0], WithinAbs(2.8 + by, 1e-7));
      checkSound(document);
    }
  }
}

TEST_CASE("the flat of an imported ball faces out whichever axis it faces, and is moved in, across the seam of the sphere too") {
  constexpr double radius = 4.0;
  const std::array<std::array<double, 3>, 6> facing{{{1, 0, 0}, {-1, 0, 0}, {0, 1, 0}, {0, -1, 0}, {0, 0, 1}, {0, 0, -1}}};
  // The ball less a box that takes off what lies past `flat` from the centre along `normal`.
  const auto flattenedBall = [&](const std::array<double, 3>& normal, double flat) {
    std::array<double, 3> corner{};
    std::array<double, 3> size{};
    for (std::size_t k = 0; k < 3; ++k) {
      corner[k] = normal[k] > 0.0 ? flat : normal[k] < 0.0 ? -flat - 5.0 : -5.0;
      size[k] = normal[k] != 0.0 ? 5.0 : 10.0;
    }
    return kernel::Solid::sphere({0, 0, 0}, radius, "ball").subtracted(kernel::Solid::box(corner, size[0], size[1], size[2], "cut"));
  };
  const auto imported = [&](const kernel::Solid& solid) {
    Document document;
    document.add("importedBody", {{"content", solid.toStep()}});
    return document;
  };
  const auto capped = [&](double flat) {
    const double cap = radius - flat;
    return 4.0 / 3.0 * std::numbers::pi * radius * radius * radius - std::numbers::pi * cap * cap * (3.0 * radius - cap) / 3.0;
  };
  for (const auto& normal : facing) {
    CAPTURE(normal);
    Document document = imported(flattenedBall(normal, 2.0));
    const std::string body = document.bodies().front().name;
    CHECK_THAT(volume(document, body), WithinRel(capped(2.0), 1e-6));
    const std::string flat = faceFacing(document, body, normal);
    const Json motion = delta(-normal[0], -normal[1], -normal[2]);
    document.add("moveFace", {{"faces", {flat}}, {"motion", motion}});
    REQUIRE(errorOf(document, 2).empty());
    // Across the seam the halves of the ball are written as freeform patches: the new rim is the
    // library's fitted intersection with them, whose volume is good to some 3e-6.
    const double close = normal[0] > 0.0 ? 1e-5 : 1e-6;
    CHECK_THAT(volume(document, body), WithinRel(capped(1.0), close));
    const Document reference = imported(flattenedBall(normal, 1.0));
    CHECK_THAT(volume(document, body), WithinRel(reference.bodies().front().solid.volume(), normal[0] > 0.0 ? 1e-5 : 1e-9));
    const std::array<double, 3> centre = faceCentre(document, flat);
    CHECK_THAT(centre[0] * normal[0] + centre[1] * normal[1] + centre[2] * normal[2], WithinAbs(1.0, 1e-7));
    checkSound(document);
  }
}

TEST_CASE("the flat and the end of an imported shaft whose axis leans out of its plane are offset together as each moved after the other, in either order") {
  for (const double by : {-1.0, -0.2}) {
    CAPTURE(by);
    const auto content = kernel::Solid::cylinder({0, 0, 0}, {1e-2, 0, 1}, shaftRadius, shaftLength, "shaft")
                             .subtracted(kernel::Solid::box({2.8, -5, -1}, 5, 10, 16, "cut"))
                             .toStep();
    Document document;
    document.add("importedBody", {{"content", content}});
    const std::string body = document.bodies().front().name;
    const double before = volume(document, body);
    const auto stats = document.bodies().front().solid.stats();
    const std::string flat = faceFacing(document, body, {1.0, 0.0, 0.0});
    const std::string end = faceFacing(document, body, {0.0, 0.0, -1.0});
    document.add("offsetFace", {{"faces", {flat, end}}, {"distance", by}});
    REQUIRE(errorOf(document, 2).empty());
    const double together = volume(document, body);
    CHECK(together < before);
    checkSound(document);
    // Both faces moved in along the side and each other: no face, edge or vertex gained or lost.
    const auto now = document.bodies().front().solid.stats();
    CHECK(now.valid);
    CHECK(now.faces == stats.faces);
    CHECK(now.edges == stats.edges);
    CHECK(now.vertices == stats.vertices);
    // The same two moves made one at a time, the end first: the volume the region gives.
    Document apart;
    apart.add("importedBody", {{"content", content}});
    apart.add("offsetFace", {{"faces", {end}}, {"distance", by}});
    apart.add("offsetFace", {{"faces", {flat}}, {"distance", by}});
    REQUIRE(errorOf(apart, 2).empty());
    REQUIRE(errorOf(apart, 3).empty());
    CHECK_THAT(volume(apart, body), WithinRel(together, 1e-7));
  }
}

TEST_CASE("a body whose faces need no split keeps its faces and their order through STEP and back") {
  std::vector<std::pair<std::string, kernel::Solid>> bodies;
  bodies.emplace_back("box", kernel::Solid::box({0, 0, 0}, 10, 20, 5, "box"));
  bodies.emplace_back("cylinder", kernel::Solid::cylinder({0, 0, 0}, {0, 0, 1}, 3.0, 8.0, "cylinder"));
  // The flat faces away from the seam of the sphere, which its boundary leaves whole.
  bodies.emplace_back("ball", kernel::Solid::sphere({0, 0, 0}, 4.0, "ball").subtracted(kernel::Solid::box({-7, -5, -5}, 5, 10, 10, "cut")));
  for (const auto& [what, solid] : bodies) {
    CAPTURE(what);
    Document document;
    document.add("importedBody", {{"content", solid.toStep()}});
    const kernel::Solid& read = bodyOf(document, document.bodies().front().name);
    REQUIRE(read.stats().faces == solid.stats().faces);
    CHECK(read.stats().edges == solid.stats().edges);
    CHECK_THAT(read.volume(), WithinRel(solid.volume(), 1e-9));
    for (int face = 1; face <= solid.stats().faces; ++face) {
      CAPTURE(face);
      const auto id = static_cast<std::uint32_t>(face);
      CHECK_THAT(read.faceGeometry(id).area, WithinRel(solid.faceGeometry(id).area, 1e-9));
    }
  }
}

TEST_CASE("bodies placed from one imported part share one measure and the numbers are those of one by one") {
  const std::string file = manyPlaced(6);
  Document serial;
  serial.add("importedBody", {{"content", file}});
  REQUIRE(serial.bodies().size() == 6);
  const kernel::ShapeStats expected = serial.bodies()[0].solid.stats();
  CHECK_THAT(expected.volume, WithinRel(dx * dy * dz, 1e-9));
  CHECK(expected.faces == 6);
  CHECK(expected.valid);

  Document threaded;
  threaded.add("importedBody", {{"content", file + " "}});
  std::vector<const kernel::Solid*> solids;
  for (const auto& body : threaded.bodies()) {
    solids.push_back(&body.solid);
  }
  kernel::measureAll(solids, 4);
  for (const auto& body : threaded.bodies()) {
    const kernel::ShapeStats found = body.solid.stats();
    CHECK(found.volume == expected.volume);
    CHECK(found.area == expected.area);
    CHECK(found.edges == expected.edges);
    CHECK(found.valid);
  }
}

TEST_CASE("a session measures the bodies it opens and imports, and saves and reopens them with their measures") {
  const std::string file = manyPlaced(3);
  // A file read stays shared while a session holds it, with the measures it has: each step below
  // lets the one before go, so that the next reads the text anew.
  Json before;
  Json saved;
  Json part;
  {
    protocol::Session session("test");
    const auto doc = assembled::call(session, "doc.create")["doc"].get<std::uint32_t>();
    assembled::call(session, "feature.add", {{"doc", doc}, {"type", "importedBody"}, {"params", {{"content", file}}}});
    before = assembled::call(session, "doc.state", {{"doc", doc}})["stats"];
    CHECK_THAT(before["volume"].get<double>(), WithinRel(3.0 * dx * dy * dz, 1e-9));
    CHECK(before["valid"] == true);
    saved = assembled::call(session, "doc.save", {{"doc", doc}, {"pooled", true}});
    part = Json::parse(saved["content"].get<std::string>());
  }
  REQUIRE(part.contains("measures"));
  REQUIRE(part["measures"].size() == 1);
  CHECK(part["measures"].begin().value()["pieces"].size() == 3);
  {
    protocol::Session other("test");
    const Json opened = assembled::call(other, "doc.load", {{"content", saved["content"]}, {"contents", saved["contents"]}});
    REQUIRE(opened["problems"].empty());
    CHECK(assembled::call(other, "doc.state", {{"doc", opened["doc"]}})["stats"] == before);
  }

  // Taken by the session's load, not worked out again: the cache shows a value the shape does not give.
  Json edited = part;
  edited["measures"].begin().value()["pieces"][0]["volume"] = 12345.0;
  protocol::Session third("test");
  const Json reloaded = assembled::call(third, "doc.load", {{"content", edited.dump()}, {"contents", saved["contents"]}});
  REQUIRE(reloaded["problems"].empty());
  const Json bodies = assembled::call(third, "doc.state", {{"doc", reloaded["doc"]}})["bodies"];
  REQUIRE(bodies.size() == 3);
  // The three bodies are one shape placed three times, and so one measure.
  for (const Json& body : bodies) {
    CHECK(body["stats"]["volume"].get<double>() == 12345.0);
  }
}

TEST_CASE("a STEP file of curves alone, or of tessellated faces alone, is refused saying so") {
  const std::string header = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((''),'2;1');\nFILE_NAME('t','2026-11-14T00:00:00',(''),(''),'','','');\n"
                             "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n"
                             "#1=APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#2);\n"
                             "#2=APPLICATION_CONTEXT('core data for automotive mechanical design processes');\n"
                             "#3=SHAPE_DEFINITION_REPRESENTATION(#4,#10);\n#4=PRODUCT_DEFINITION_SHAPE('','',#5);\n"
                             "#5=PRODUCT_DEFINITION('design','',#6,#9);\n#6=PRODUCT_DEFINITION_FORMATION('','',#7);\n"
                             "#7=PRODUCT('Rod','Rod','',(#8));\n#8=PRODUCT_CONTEXT('',#2,'mechanical');\n"
                             "#9=PRODUCT_DEFINITION_CONTEXT('part definition',#2,'design');\n";
  const std::string context = "#20=(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#24))GLOBAL_UNIT_ASSIGNED_CONTEXT((#21,#22,#23))"
                              "REPRESENTATION_CONTEXT('',''));\n#21=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));\n"
                              "#22=(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.));\n#23=(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT());\n"
                              "#24=UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-07),#21,'distance_accuracy_value','');\nENDSEC;\nEND-ISO-10303-21;\n";
  const std::string curves = header +
                             "#10=GEOMETRICALLY_BOUNDED_WIREFRAME_SHAPE_REPRESENTATION('',(#11),#20);\n#11=GEOMETRIC_CURVE_SET('',(#12));\n"
                             "#12=TRIMMED_CURVE('',#13,(#17,PARAMETER_VALUE(0.)),(#18,PARAMETER_VALUE(40.)),.T.,.PARAMETER.);\n"
                             "#13=LINE('',#14,#15);\n#14=CARTESIAN_POINT('',(0.,0.,0.));\n#15=VECTOR('',#16,1.);\n#16=DIRECTION('',(1.,0.,0.));\n"
                             "#17=CARTESIAN_POINT('',(0.,0.,0.));\n#18=CARTESIAN_POINT('',(40.,0.,0.));\n" +
                             context;
  Document document;
  CHECK(contains(refusal([&] { document.add("importedBody", {{"content", curves}}); }), "it holds only curves"));
  // One triangle of an AP242 tessellated shell, the only representation of the part.
  const std::string triangles = header +
                                "#10=SHAPE_REPRESENTATION('',(#11),#20);\n#11=TESSELLATED_SHELL('',(#13),$);\n"
                                "#12=COORDINATES_LIST('',3,((0.,0.,0.),(10.,0.,0.),(0.,10.,0.)));\n"
                                "#13=TRIANGULATED_FACE('',#12,0,(),$,(1,2,3),((1,2,3)));\n" +
                                context;
  CHECK(contains(refusal([&] { document.add("importedBody", {{"content", triangles}}); }), "it holds only tessellated faces"));
}
