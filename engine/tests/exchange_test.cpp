// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <cmath>
#include <cstdint>
#include <map>
#include <numbers>
#include <regex>
#include <sstream>
#include <string>
#include <vector>

#include <catch2/matchers/catch_matchers_string.hpp>

#include "assembly_support.hpp"
#include "drawing_export.hpp"
#include "dxf_import.hpp"

using namespace assembled;
using Catch::Matchers::WithinAbs;
using Catch::Matchers::WithinRel;

namespace {

std::string fileOf(Session& session, protocol::Writer body, protocol::Opcode opcode) {
  std::uint16_t status = 0;
  const auto response = exchange(session, std::move(body), opcode, status);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  if (status != 0) {
    FAIL(reader.string());
  }
  const auto bytes = reader.array<char>();
  return {bytes.begin(), bytes.end()};
}

std::string igesOf(Session& session, std::uint32_t doc) {
  protocol::Writer body;
  body.u32(doc);
  return fileOf(session, std::move(body), protocol::Opcode::ExportIges);
}

std::string threeMfOf(Session& session, std::uint32_t doc, double unit) {
  protocol::Writer body;
  body.u32(doc);
  body.f64(0.05);
  body.f64(unit);
  body.u32(0);
  return fileOf(session, std::move(body), protocol::Opcode::Export3mf);
}

// The entry `name` of a zip archive of stored entries.
std::string entryOf(const std::string& zip, const std::string& name) {
  const auto u16 = [&](std::size_t at) { return static_cast<std::size_t>(static_cast<unsigned char>(zip[at])) | (static_cast<std::size_t>(static_cast<unsigned char>(zip[at + 1])) << 8U); };
  const auto u32 = [&](std::size_t at) { return u16(at) | (u16(at + 2) << 16U); };
  for (std::size_t at = 0; at + 30 <= zip.size() && u32(at) == 0x04034b50U;) {
    REQUIRE(u16(at + 8) == 0);
    const std::size_t size = u32(at + 18);
    const std::size_t nameLength = u16(at + 26);
    const std::size_t data = at + 30 + nameLength + u16(at + 28);
    if (zip.substr(at + 30, nameLength) == name) {
      return zip.substr(data, size);
    }
    at = data + size;
  }
  FAIL("no entry " + name);
  return {};
}

struct PrintObject {
  std::string name;
  std::string pindex;
  std::vector<std::array<double, 3>> vertices;
  std::vector<std::array<std::size_t, 3>> triangles;
  double volume() const {
    double sum = 0.0;
    for (const auto& t : triangles) {
      const auto& a = vertices[t[0]];
      const auto& b = vertices[t[1]];
      const auto& c = vertices[t[2]];
      sum += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    }
    return sum / 6.0;
  }
  // Every edge used once each way: the mesh is closed and its triangles turn alike.
  bool watertight() const {
    std::map<std::pair<std::size_t, std::size_t>, int> edges;
    for (const auto& t : triangles) {
      for (int k = 0; k < 3; ++k) {
        ++edges[{t[k], t[(k + 1) % 3]}];
      }
    }
    for (const auto& [edge, count] : edges) {
      if (count != 1 || !edges.contains({edge.second, edge.first})) {
        return false;
      }
    }
    return true;
  }
};

std::vector<PrintObject> objectsOf(const std::string& model) {
  std::vector<PrintObject> objects;
  const std::regex object(R"re(<object id="[0-9]+" type="model"(?: name="([^"]*)")?(?: pid="1" pindex="([0-9]+)")?>)re");
  const std::regex vertex(R"re(<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/>)re");
  const std::regex triangle(R"re(<triangle v1="([0-9]+)" v2="([0-9]+)" v3="([0-9]+)"/>)re");
  std::istringstream lines(model);
  for (std::string line; std::getline(lines, line);) {
    std::smatch found;
    if (std::regex_search(line, found, object)) {
      objects.push_back({found[1].str(), found[2].str(), {}, {}});
    } else if (std::regex_search(line, found, vertex)) {
      objects.back().vertices.push_back({std::stod(found[1]), std::stod(found[2]), std::stod(found[3])});
    } else if (std::regex_search(line, found, triangle)) {
      objects.back().triangles.push_back({std::stoul(found[1]), std::stoul(found[2]), std::stoul(found[3])});
    }
  }
  return objects;
}

std::map<std::string, int> countsOf(const Json& read) {
  std::map<std::string, int> counts;
  for (const Json& entity : read.at("entities")) {
    ++counts[entity.at("type").get<std::string>()];
  }
  return counts;
}

std::array<double, 2> pointOf(const Json& read, std::uint32_t id) {
  for (const Json& entity : read.at("entities")) {
    if (entity.at("id") == id) {
      return {entity.at("x").get<double>(), entity.at("y").get<double>()};
    }
  }
  FAIL("no point " + std::to_string(id));
  return {};
}

double lengthOf(const Json& read, const Json& entity) {
  const std::string type = entity.at("type");
  if (type == "line") {
    const auto a = pointOf(read, entity.at("p1"));
    const auto b = pointOf(read, entity.at("p2"));
    return std::hypot(b[0] - a[0], b[1] - a[1]);
  }
  if (type == "circle") {
    return 2.0 * std::numbers::pi * entity.at("radius").get<double>();
  }
  if (type == "arc") {
    const auto c = pointOf(read, entity.at("center"));
    const auto a = pointOf(read, entity.at("p1"));
    const auto b = pointOf(read, entity.at("p2"));
    double sweep = std::atan2(b[1] - c[1], b[0] - c[0]) - std::atan2(a[1] - c[1], a[0] - c[0]);
    while (sweep <= 0.0) {
      sweep += 2.0 * std::numbers::pi;
    }
    return std::hypot(a[0] - c[0], a[1] - c[1]) * sweep;
  }
  return 0.0;
}

double totalLength(const Json& read, const std::string& type) {
  double sum = 0.0;
  for (const Json& entity : read.at("entities")) {
    if (entity.at("type") == type) {
      sum += lengthOf(read, entity);
    }
  }
  return sum;
}

// A DXF of `entities`, each a list of group code and value pairs, with the blocks given and `$INSUNITS` `units`.
std::string dxfText(int units, const std::string& blocks, const std::string& entities) {
  return "0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n" + std::to_string(units) + "\n0\nENDSEC\n0\nSECTION\n2\nBLOCKS\n" + blocks +
         "0\nENDSEC\n0\nSECTION\n2\nENTITIES\n" + entities + "0\nENDSEC\n0\nEOF\n";
}

}  // namespace

TEST_CASE("An IGES file reads back to the solids it was written from", "[import][iges]") {
  const kernel::Solid box = kernel::Solid::box(10.0, 20.0, 30.0);
  const kernel::Solid cylinder = kernel::Solid::cylinder({50.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 5.0, 10.0, "cylinder");
  const std::array<const kernel::Solid*, 2> both{&box, &cylinder};
  std::string units;
  kernel::StepAssembly read = kernel::readIges(kernel::exportIges(both), units);
  CHECK(units == "mm");
  REQUIRE(read.single);
  REQUIRE(read.products.size() == 1);
  CHECK(read.products.front().faceCounts == std::vector<std::size_t>{6, 3});
  const kernel::StepImport imported = kernel::importStep(read.products.front().content, "iges");
  REQUIRE(imported.solids.size() == 2);
  const kernel::ShapeStats first = imported.solids[0].stats();
  const kernel::ShapeStats second = imported.solids[1].stats();
  CHECK(first.valid);
  CHECK(second.valid);
  CHECK_THAT(first.volume, WithinRel(6000.0, 1e-6));
  CHECK_THAT(first.area, WithinRel(2200.0, 1e-6));
  CHECK(first.faces == 6);
  CHECK(first.edges == 12);
  CHECK_THAT(second.volume, WithinRel(std::numbers::pi * 25.0 * 10.0, 1e-5));
  CHECK(second.faces == 3);
}

TEST_CASE("File > Import > IGES adds the bodies of the file, which export again", "[import][iges]") {
  Session session("test");
  const auto block = blockPart(session, "block", 10.0, 20.0, 30.0);
  const std::string iges = igesOf(session, block);
  const auto into = newPart(session, "model1");
  const Json imported = call(session, "doc.importStep", {{"doc", into}, {"content", iges}, {"name", "block.igs"}, {"format", "iges"}});
  REQUIRE(errorOf(imported).empty());
  CHECK(imported["assembly"] == false);
  const Json state = call(session, "doc.state", {{"doc", into}});
  REQUIRE(state["bodies"].size() == 1);
  CHECK(state["units"] == "mm");
  CHECK_THAT(call(session, "measure.body", {{"doc", into}})["volume"].get<double>(), WithinRel(6000.0, 1e-6));
  // Read back again from what was read: the second generation holds the same solid.
  const auto again = newPart(session, "model2");
  REQUIRE(errorOf(call(session, "doc.importStep", {{"doc", again}, {"content", igesOf(session, into)}, {"format", "iges"}})).empty());
  CHECK_THAT(call(session, "measure.body", {{"doc", again}})["volume"].get<double>(), WithinRel(6000.0, 1e-6));

  CHECK_THAT(errorOf(call(session, "doc.importStep", {{"doc", newPart(session, "bad")}, {"content", "not an iges file\n"}, {"format", "iges"}})),
             Catch::Matchers::ContainsSubstring("IGES"));
}

TEST_CASE("A sheet's DXF reads back into a sketch with the curves it was written with", "[import][dxf]") {
  using namespace model::drawing::display;
  List list;
  list.width = 297.0;
  list.height = 210.0;
  list.items.push_back(line(Layer::Visible, 0.5, {0.0, 0.0}, {40.0, 0.0}));
  Item outline;
  outline.kind = Item::Kind::Polyline;
  outline.layer = Layer::Visible;
  outline.points = {{100.0, 100.0}, {160.0, 100.0}, {160.0, 140.0}, {100.0, 140.0}};
  outline.closed = true;
  list.items.push_back(outline);
  list.items.push_back(circle(Layer::Hidden, 0.25, {200.0, 50.0}, 15.0));
  Item arc = circle(Layer::Visible, 0.5, {50.0, 150.0}, 10.0);
  arc.startAngle = 0.0;
  arc.endAngle = 90.0;
  list.items.push_back(arc);
  Item ellipse;
  ellipse.kind = Item::Kind::Ellipse;
  ellipse.layer = Layer::Visible;
  ellipse.center = {250.0, 150.0};
  ellipse.radius = 20.0;
  ellipse.minor = 8.0;
  ellipse.rotation = 30.0;
  list.items.push_back(ellipse);

  const std::string written = dxf(list);
  const Json read = model::dxf::readSketch(written, Json::object());
  CHECK(read["units"] == "mm");
  CHECK(read["unitLength"] == 1.0);
  const auto counts = countsOf(read);
  CHECK(counts.at("line") == 5);
  CHECK(counts.at("arc") == 1);
  CHECK(counts.at("circle") == 1);
  CHECK(counts.at("ellipse") == 1);
  // The rectangle, the circle and the ellipse; the open line and arc leave four ends.
  CHECK(read["loops"] == 3);
  CHECK(read["openEnds"] == 4);
  CHECK_THAT(totalLength(read, "line"), WithinAbs(40.0 + 200.0, 1e-6));
  CHECK_THAT(totalLength(read, "arc"), WithinAbs(5.0 * std::numbers::pi, 1e-6));
  for (const Json& entity : read["entities"]) {
    if (entity["type"] == "ellipse") {
      CHECK_THAT(entity["radius"].get<double>(), WithinAbs(20.0, 1e-6));
      CHECK_THAT(entity["minorRadius"].get<double>(), WithinAbs(8.0, 1e-6));
      CHECK_THAT(entity["rotation"].get<double>(), WithinAbs(30.0, 1e-6));
    }
  }

  const Json visible = model::dxf::readSketch(written, {{"layers", {"VISIBLE"}}});
  CHECK(countsOf(visible).count("circle") == 0);
  bool listed = false;
  for (const Json& layer : visible["layers"]) {
    listed = listed || (layer["name"] == "HIDDEN" && layer["curves"] == 1);
  }
  CHECK(listed);
}

TEST_CASE("DXF bulges, blocks, units and splines become sketch curves", "[import][dxf]") {
  // A slot 40 long and 10 wide: two lines and two half turns, closed.
  const std::string slot = "0\nLWPOLYLINE\n8\nPROFILE\n90\n4\n70\n1\n10\n0\n20\n0\n10\n40\n20\n0\n42\n1\n10\n40\n20\n10\n10\n0\n20\n10\n42\n1\n";
  const std::string blocks = "0\nBLOCK\n2\nPEG\n10\n5\n20\n0\n0\nLINE\n8\n0\n10\n5\n20\n0\n11\n15\n21\n0\n0\nENDBLK\n";
  const std::string inserts = "0\nINSERT\n8\nPEGS\n2\nPEG\n10\n100\n20\n0\n50\n90\n0\nINSERT\n8\nPEGS\n2\nPEG\n10\n200\n20\n0\n41\n2\n42\n2\n";
  const std::string splines =
      "0\nSPLINE\n8\nCURVES\n70\n8\n71\n3\n72\n8\n73\n4\n40\n0\n40\n0\n40\n0\n40\n0\n40\n1\n40\n1\n40\n1\n40\n1\n10\n0\n20\n50\n10\n10\n20\n60\n10\n20\n20\n60\n10\n30\n20\n50\n"
      "0\nSPLINE\n8\nCURVES\n70\n12\n71\n2\n72\n6\n73\n3\n40\n0\n40\n0\n40\n0\n40\n1\n40\n1\n40\n1\n10\n10\n20\n-100\n41\n1\n10\n10\n20\n-90\n41\n0.7071067811865476\n10\n0\n20\n-90\n41\n1\n"
      "0\nTEXT\n8\nNOTES\n10\n0\n20\n0\n40\n3\n1\nNOTE\n";
  const Json read = model::dxf::readSketch(dxfText(1, blocks, slot + inserts + splines), Json::object());
  CHECK(read["units"] == "in");
  CHECK(read["unitLength"] == 25.4);
  const auto counts = countsOf(read);
  CHECK(counts.at("line") == 4);
  CHECK(counts.at("arc") == 2);
  CHECK(counts.at("spline") == 2);
  CHECK(read["skipped"]["TEXT"] == 1);
  CHECK(read["approximated"] == 1);
  // The slot closes; each peg and spline leaves two ends.
  CHECK(read["loops"] == 1);
  CHECK(read["openEnds"] == 8);
  // The slot's lines, then a peg turned a quarter and one scaled twice, all in inches.
  CHECK_THAT(totalLength(read, "line"), WithinAbs((80.0 + 10.0 + 20.0) * 25.4, 1e-6));
  CHECK_THAT(totalLength(read, "arc"), WithinAbs(2.0 * std::numbers::pi * 5.0 * 25.4, 1e-6));
  bool turned = false;
  bool poles = false;
  for (const Json& entity : read["entities"]) {
    if (entity["type"] == "line") {
      const auto a = pointOf(read, entity["p1"]);
      const auto b = pointOf(read, entity["p2"]);
      turned = turned || (std::abs(a[0] - 100.0 * 25.4) < 1e-6 && std::abs(b[0] - 100.0 * 25.4) < 1e-6 && std::abs(b[1] - 10.0 * 25.4) < 1e-6);
    }
    if (entity["type"] == "spline" && entity.value("poles", false)) {
      poles = entity["degree"] == 3 && entity["points"].size() == 4;
    }
  }
  CHECK(turned);
  CHECK(poles);
  // The rational quarter circle is passed through points of the circle.
  for (const Json& entity : read["entities"]) {
    if (entity["type"] == "spline" && !entity.value("poles", false)) {
      for (const Json& id : entity["points"]) {
        const auto p = pointOf(read, id.get<std::uint32_t>());
        CHECK_THAT(std::hypot(p[0], p[1] + 100.0 * 25.4), WithinAbs(10.0 * 25.4, 1e-6));
      }
    }
  }

  const Json pegs = model::dxf::readSketch(dxfText(4, blocks, slot + inserts), {{"layers", {"PEGS"}}, {"unitLength", 1.0}});
  CHECK(countsOf(pegs) == std::map<std::string, int>{{"line", 2}, {"point", 4}});
  CHECK_THROWS_WITH(model::dxf::readSketch("hello\n", Json::object()), Catch::Matchers::ContainsSubstring("DXF"));
}

TEST_CASE("A malformed DXF is refused or its faulty entities left out, never read past", "[import][dxf]") {
  // Four poles and two weights, one of them not 1: no curve can be made of them.
  const std::string weights = "0\nSPLINE\n70\n12\n71\n3\n40\n0\n40\n0\n40\n0\n40\n0\n40\n1\n40\n1\n40\n1\n40\n1\n10\n0\n20\n0\n10\n1\n20\n1\n10\n2\n20\n1\n10\n3\n20\n0\n41\n1\n41\n0.5\n";
  const std::string loop = "0\nBLOCK\n2\nLOOP\n10\n0\n20\n0\n0\nLINE\n10\n0\n20\n0\n11\n1\n21\n0\n0\nINSERT\n2\nLOOP\n10\n5\n20\n0\n0\nENDBLK\n";
  const std::string tilted = "0\nINSERT\n2\nLOOP\n10\n0\n20\n0\n210\n1\n220\n0\n230\n0\n0\nPOLYLINE\n70\n0\n210\n1\n220\n0\n230\n0\n0\nVERTEX\n10\n0\n20\n0\n0\nVERTEX\n10\n1\n20\n1\n0\nSEQEND\n";
  const Json read = model::dxf::readSketch(dxfText(14, loop, weights + "0\nINSERT\n2\nLOOP\n10\n0\n20\n0\n" + tilted), Json::object());
  CHECK(read["units"] == "dm");
  CHECK(read["unitLength"] == 100.0);
  CHECK(read["skipped"]["degenerate"] == 1);
  CHECK(read["skipped"]["recursive INSERT"] == 1);
  CHECK(read["skipped"]["out of the plane"] == 2);
  // The block placed once draws its line, 1 dm long; inside itself it is not placed again.
  CHECK(countsOf(read) == std::map<std::string, int>{{"line", 1}, {"point", 2}});
  CHECK_THAT(totalLength(read, "line"), WithinAbs(100.0, 1e-9));

  const std::string grid = "0\nINSERT\n2\nLOOP\n10\n0\n20\n0\n70\n100000\n71\n100000\n44\n1\n45\n1\n";
  CHECK_THROWS_WITH(model::dxf::readSketch(dxfText(4, loop, grid), Json::object()), Catch::Matchers::ContainsSubstring("places its blocks more than"));
  CHECK_THROWS_WITH(model::dxf::readSketch(dxfText(4, "", "0\nLINE\n10\nnan\n20\n0\n11\n1\n21\n0\n"), Json::object()), Catch::Matchers::ContainsSubstring("finite"));
}

TEST_CASE("A DXF arc whose ends snap to one point is left out, a full turn becomes a circle", "[import][dxf]") {
  // The line ends at the middle of the chord of the arc, 1.5e-4 long: each end of the arc is within the tolerance of it.
  const std::string line = "0\nLINE\n10\n5\n20\n5\n11\n0.0009994\n21\n0.000075\n";
  const std::string tiny = "0\nARC\n10\n0\n20\n0\n40\n0.001\n50\n0\n51\n8.6\n";
  const Json read = model::dxf::readSketch(dxfText(4, "", line + tiny), Json::object());
  CHECK(read["skipped"]["degenerate"] == 1);
  CHECK(countsOf(read).count("arc") == 0);
  CHECK(read["loops"] == 0);
  const Json full = model::dxf::readSketch(dxfText(4, "", "0\nARC\n10\n0\n20\n0\n40\n3\n50\n20\n51\n20\n"), Json::object());
  CHECK(countsOf(full) == std::map<std::string, int>{{"circle", 1}, {"point", 1}});
  CHECK(full["loops"] == 1);
}

TEST_CASE("A DXF value that is no number is counted, a plus sign and a byte order mark are read", "[import][dxf]") {
  const std::string text = dxfText(4, "", "0\nLINE\n10\n10abc\n20\n0\n11\n+5\n21\n0\n");
  const Json read = model::dxf::readSketch("\xEF\xBB\xBF" + text, Json::object());
  CHECK(read["skipped"]["a value that is no number"] == 1);
  CHECK_THAT(totalLength(read, "line"), WithinAbs(5.0, 1e-9));
  const Json clean = model::dxf::readSketch(dxfText(4, "", "0\nLINE\n10\n0\n20\n0\n11\n+5\n21\n0\n"), Json::object());
  CHECK_FALSE(clean["skipped"].contains("a value that is no number"));
  CHECK_THAT(totalLength(clean, "line"), WithinAbs(5.0, 1e-9));
  CHECK_THROWS_WITH(model::dxf::readSketch(dxfText(4, "", "10abc\n0\n"), Json::object()), Catch::Matchers::ContainsSubstring("group code"));
  CHECK_THROWS_WITH(model::dxf::readSketch(dxfText(4, "", "0\nLINE\n10\n1e400\n20\n0\n11\n1\n21\n0\n"), Json::object()), Catch::Matchers::ContainsSubstring("finite"));
  CHECK_THROWS_WITH(model::dxf::readSketch(dxfText(4, "", "0\nLINE\n10\ninf\n20\n0\n11\n1\n21\n0\n"), Json::object()), Catch::Matchers::ContainsSubstring("finite"));
}

TEST_CASE("The IGES unit is the inch for flag 1 and for flag 3 named in inches", "[import][iges]") {
  CHECK(kernel::igesLengthUnit(1, "") == "in");
  CHECK(kernel::igesLengthUnit(3, "INCH") == "in");
  CHECK(kernel::igesLengthUnit(3, "inches") == "in");
  CHECK(kernel::igesLengthUnit(3, "MM") == "mm");
  CHECK(kernel::igesLengthUnit(2, "INCH") == "mm");
}

TEST_CASE("A 3MF package past its size limit is refused, and names stay valid XML", "[export][3mf]") {
  const std::vector<std::pair<std::string, std::string>> parts{{"a", std::string(100, 'x')}};
  CHECK_NOTHROW(kernel::zipStored(parts, 1000));
  CHECK_THROWS_WITH(kernel::zipStored(parts, 150), Catch::Matchers::ContainsSubstring("4 GiB"));
  const std::string bad = std::string("a<b&\"") + "\xC3\x28" + "\xE2\x82" + "\xED\xA0\x80" + "\xF8" + "z\x01" + "\xC3\xA9";
  CHECK(kernel::xmlEscaped(bad) == "a&lt;b&amp;&quot;\xEF\xBF\xBD(\xEF\xBF\xBD\xEF\xBF\xBD\xEF\xBF\xBD\xEF\xBF\xBD\xEF\xBF\xBD\xEF\xBF\xBD" "z\xC3\xA9");
}

TEST_CASE("A 3MF export holds one closed object for each body, in the unit asked, with its colour", "[export][3mf]") {
  Session session("test");
  const auto block = blockPart(session, "block", 10.0, 20.0, 30.0);
  REQUIRE(errorOf(call(session, "body.setAttributes", {{"doc", block}, {"body", 1}, {"attributes", {{"color", {1.0, 0.0, 0.0}}}}})).empty());
  const std::string zip = threeMfOf(session, block, 1.0);
  CHECK(entryOf(zip, "[Content_Types].xml").find("3dmanufacturing-3dmodel+xml") != std::string::npos);
  CHECK(entryOf(zip, "_rels/.rels").find("/3D/3dmodel.model") != std::string::npos);
  const std::string model = entryOf(zip, "3D/3dmodel.model");
  CHECK(model.find("unit=\"millimeter\"") != std::string::npos);
  CHECK(model.find("displaycolor=\"#FF0000FF\"") != std::string::npos);
  const auto objects = objectsOf(model);
  REQUIRE(objects.size() == 1);
  CHECK(objects[0].name == "block");
  CHECK(objects[0].pindex == "0");
  CHECK(objects[0].vertices.size() == 8);
  CHECK(objects[0].triangles.size() == 12);
  CHECK(objects[0].watertight());
  CHECK_THAT(objects[0].volume(), WithinRel(6000.0, 1e-6));
  CHECK(zip == threeMfOf(session, block, 1.0));

  const auto cylinder = cylinderPart(session, "pin", 10.0, 20.0);
  const auto inches = objectsOf(entryOf(threeMfOf(session, cylinder, 25.4), "3D/3dmodel.model"));
  REQUIRE(inches.size() == 1);
  CHECK(inches[0].watertight());
  CHECK(inches[0].pindex.empty());
  const double exact = std::numbers::pi * 25.0 * 20.0 / std::pow(25.4, 3);
  CHECK(inches[0].volume() < exact);
  CHECK_THAT(inches[0].volume(), WithinRel(exact, 0.01));
}
