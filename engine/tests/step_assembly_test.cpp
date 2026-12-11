// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <cmath>
#include <atomic>
#include <chrono>
#include <filesystem>
#include <fstream>
#include <functional>
#include <map>
#include <optional>
#include <ranges>
#include <set>
#include <numbers>
#include <sstream>
#include <stdexcept>
#include <span>
#include <string_view>
#include <tuple>
#include <utility>

#include <BRepAdaptor_Surface.hxx>
#include <BRepAlgoAPI_Cut.hxx>
#include <BRepAlgoAPI_Fuse.hxx>
#include <BRepBuilderAPI_MakePolygon.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRep_Builder.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRepPrimAPI_MakePrism.hxx>
#include <BRepPrimAPI_MakeSphere.hxx>
#include <Quantity_Color.hxx>
#include <Quantity_ColorRGBA.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <STEPCAFControl_Writer.hxx>
#include <TDataStd_Name.hxx>
#include <TDocStd_Document.hxx>
#include <TopExp_Explorer.hxx>
#include <TopLoc_Location.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Compound.hxx>
#include <TopoDS_Shell.hxx>
#include <TopoDS_Solid.hxx>
#include <XCAFApp_Application.hxx>
#include <XCAFDoc_ColorTool.hxx>
#include <XCAFDoc_DocumentTool.hxx>
#include <XCAFDoc_ShapeTool.hxx>
#include <gp_Pln.hxx>
#include <gp_Trsf.hxx>

#include <BRepCheck_Analyzer.hxx>
#include <BRepGProp.hxx>
#include <GProp_GProps.hxx>
#include <BinTools.hxx>
#include <Interface_Static.hxx>
#include <Standard_Failure.hxx>
#include <TopoDS_Iterator.hxx>

#include <catch2/matchers/catch_matchers_string.hpp>

#include "assembly_support.hpp"
#include "facets.hpp"
#include "kernel_internal.hpp"
#include "stage_timing.hpp"
#include "synth_step.hpp"

using namespace assembled;
using Catch::Matchers::ContainsSubstring;
using Catch::Matchers::WithinRel;

namespace {

constexpr double pi = std::numbers::pi;

// The value held, which clang-tidy does not take a `REQUIRE` to have checked.
template <typename T>
const T& held(const std::optional<T>& value) {
  if (!value) {
    throw std::logic_error("an optional expected to hold a value is empty");
  }
  return *value;
}

TopLoc_Location placed(double x, double y, double z, double turnAboutZ = 0.0) {
  gp_Trsf rotation;
  rotation.SetRotation(gp_Ax1(gp_Pnt(0, 0, 0), gp_Dir(0, 0, 1)), turnAboutZ);
  gp_Trsf translation;
  translation.SetTranslation(gp_Vec(x, y, z));
  return {translation * rotation};
}

// The STEP text an XCAF document is written to.
std::string written(const Handle(TDocStd_Document) & document) {
  const auto file = std::filesystem::temp_directory_path() / ("step-assembly-" + std::to_string(::getpid()) + ".step");
  STEPCAFControl_Writer writer;
  REQUIRE(writer.Transfer(document, STEPControl_AsIs));
  REQUIRE(writer.Write(file.string().c_str()) == IFSelect_RetDone);
  std::ostringstream text;
  text << std::ifstream(file, std::ios::binary).rdbuf();
  std::filesystem::remove(file);
  return text.str();
}

Handle(TDocStd_Document) newDocument() {
  Handle(TDocStd_Document) document;
  XCAFApp_Application::GetApplication()->NewDocument("BinXCAF", document);
  return document;
}

// top: a red plate 10 x 20 x 5, the subassembly pair twice, a bolt, and a second product also named bolt.
// pair: a bolt (radius 2, height 10) at its origin and another turned a quarter about Z at x = 5.
std::string nestedAssembly() {
  Handle(TDocStd_Document) document = newDocument();
  const Handle(XCAFDoc_ShapeTool) shapes = XCAFDoc_DocumentTool::ShapeTool(document->Main());
  const Handle(XCAFDoc_ColorTool) colours = XCAFDoc_DocumentTool::ColorTool(document->Main());
  const TDF_Label plate = shapes->AddShape(BRepPrimAPI_MakeBox(10, 20, 5).Shape(), Standard_False);
  TDataStd_Name::Set(plate, "plate");
  colours->SetColor(plate, Quantity_Color(1, 0, 0, Quantity_TOC_RGB), XCAFDoc_ColorSurf);
  const TDF_Label bolt = shapes->AddShape(BRepPrimAPI_MakeCylinder(2, 10).Shape(), Standard_False);
  TDataStd_Name::Set(bolt, "bolt");
  const TDF_Label stud = shapes->AddShape(BRepPrimAPI_MakeCylinder(3, 8).Shape(), Standard_False);
  TDataStd_Name::Set(stud, "bolt");
  const TDF_Label pair = shapes->NewShape();
  TDataStd_Name::Set(pair, "pair");
  shapes->AddComponent(pair, bolt, placed(0, 0, 0));
  shapes->AddComponent(pair, bolt, placed(5, 0, 0, pi / 2));
  const TDF_Label top = shapes->NewShape();
  TDataStd_Name::Set(top, "top");
  shapes->AddComponent(top, plate, placed(0, 0, 0));
  shapes->AddComponent(top, pair, placed(0, 0, 10));
  shapes->AddComponent(top, pair, placed(30, 0, 0));
  shapes->AddComponent(top, bolt, placed(20, 0, 0));
  shapes->AddComponent(top, stud, placed(-20, 0, 0));
  shapes->UpdateAssemblies();
  std::string text = written(document);
  XCAFApp_Application::GetApplication()->Close(document);
  return text;
}

std::uint32_t docNamed(const Json& state, const std::string& name) {
  for (const Json& part : state["parts"]) {
    if (part["name"] == name) {
      return part["doc"].get<std::uint32_t>();
    }
  }
  FAIL("no part named " << name);
  return 0;
}

const Json& occurrenceAt(const Json& state, const std::vector<std::uint32_t>& path) {
  for (const Json& occurrence : state["occurrences"]) {
    if (occurrence["path"].get<std::vector<std::uint32_t>>() == path) {
      return occurrence;
    }
  }
  FAIL("no occurrence at the path");
  return state;
}

double volumeOf(Session& session, std::uint32_t doc) { return call(session, "measure.body", {{"doc", doc}})["volume"].get<double>(); }

}  // namespace

TEST_CASE("A STEP assembly imported into the work part adds each placed solid as a body of that part", "[import][assembly]") {
  Session session("test");
  const auto into = newPart(session, "bracket");
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", into}, {"type", "block"}, {"params", {{"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}}}})).empty());
  const Json imported = call(session, "doc.importStep", {{"doc", into}, {"content", nestedAssembly()}, {"name", "file"}, {"bodies", true}});
  REQUIRE(errorOf(imported).empty());
  CHECK(imported["assembly"] == false);
  CHECK(call(session, "session.save", {{"kept", false}})["documents"].size() == 1);
  const Json state = call(session, "doc.state", {{"doc", into}});
  // The block, the plate, the bolt of each of the two pairs placed twice, the lone bolt and the stud.
  REQUIRE(state["bodies"].size() == 8);
  double total = 0.0;
  int faces = 0;
  int edges = 0;
  for (const Json& body : state["bodies"]) {
    CHECK(body["stats"]["valid"] == true);
    faces += body["stats"]["faces"].get<int>();
    edges += body["stats"]["edges"].get<int>();
    total += call(session, "measure.body", {{"doc", into}, {"body", body["name"]}})["volume"].get<double>();
  }
  CHECK_THAT(total, WithinAbs(1000.0 + 1000.0 + 5 * pi * 4 * 10 + pi * 9 * 8, 1e-6));
  CHECK(faces == 6 + 6 + 6 * 3);
  CHECK(edges == 12 + 12 + 6 * 3);
}

TEST_CASE("A STEP assembly opens as an assembly of part documents, each distinct product once", "[import][assembly]") {
  Session session("test");
  const auto into = newPart(session, "model1");
  const Json imported = call(session, "doc.importStep", {{"doc", into}, {"content", nestedAssembly()}, {"name", "file"}});
  REQUIRE(errorOf(imported).empty());
  CHECK(imported["assembly"] == true);
  CHECK(imported["counts"] == Json{{"parts", 3}, {"assemblies", 2}, {"empty", 0}});
  // The root, the subassembly and three parts; the part asked for is left alone.
  CHECK(imported["documents"].size() == 5);
  CHECK(call(session, "doc.state", {{"doc", into}})["features"].empty());

  const auto root = imported["doc"].get<std::uint32_t>();
  const Json state = call(session, "assembly.state", {{"doc", root}});
  CHECK(call(session, "doc.state", {{"doc", root}})["part"]["name"] == "top");
  CHECK(state["counts"]["components"] == 5);
  // Occurrences the writer left unnamed take the name of their part.
  CHECK(state["components"][0]["name"] == "plate");
  CHECK(state["components"][1]["name"] == "pair");
  CHECK(state["counts"]["occurrences"] == 9);
  // Every occurrence of a part draws the one mesh of its document.
  std::map<std::string, int> occurrences;
  for (const Json& part : state["parts"]) {
    occurrences[part["name"].get<std::string>()] = part["occurrences"].get<int>();
  }
  CHECK(occurrences == std::map<std::string, int>{{"top", 1}, {"plate", 1}, {"pair", 2}, {"bolt", 5}, {"bolt (2)", 1}});
  CHECK(call(session, "doc.state", {{"doc", root}})["bodies"].empty());

  const auto plate = docNamed(state, "plate");
  const auto bolt = docNamed(state, "bolt");
  const auto stud = docNamed(state, "bolt (2)");
  CHECK_THAT(volumeOf(session, plate), WithinAbs(1000.0, 1e-6));
  CHECK_THAT(volumeOf(session, bolt), WithinAbs(pi * 4 * 10, 1e-6));
  CHECK_THAT(volumeOf(session, stud), WithinAbs(pi * 9 * 8, 1e-6));
  const Json plateState = call(session, "doc.state", {{"doc", plate}});
  REQUIRE(plateState["bodies"].size() == 1);
  CHECK(plateState["bodies"][0]["stats"]["faces"] == 6);
  CHECK(plateState["bodies"][0]["stats"]["edges"] == 12);
  CHECK(plateState["bodies"][0]["stats"]["valid"] == true);
  CHECK(plateState["bodies"][0]["attributes"]["color"] == Json::array({1.0, 0.0, 0.0}));
  CHECK_FALSE(call(session, "doc.state", {{"doc", bolt}})["bodies"][0]["attributes"].contains("color"));
  CHECK(call(session, "doc.state", {{"doc", bolt}})["bodies"][0]["stats"]["faces"] == 3);
  CHECK(meshFaces(session, bolt, protocol::Target::Solid) > 0);
  CHECK_FALSE(call(session, "doc.state", {{"doc", bolt}})["canUndo"].get<bool>());

  // The second pair at x = 30, its second bolt a quarter turn at x = 5 inside it.
  std::vector<std::uint32_t> second;
  for (const Json& component : state["components"]) {
    if (component["partName"] == "pair" && component["matrix"][12].get<double>() > 1.0) {
      second = {component["id"].get<std::uint32_t>(), component["children"][1]["id"].get<std::uint32_t>()};
    }
  }
  REQUIRE(second.size() == 2);
  const Json matrix = occurrenceAt(state, second)["matrix"];
  CHECK_THAT(matrix[0].get<double>(), WithinAbs(0.0, 1e-9));
  CHECK_THAT(matrix[1].get<double>(), WithinAbs(1.0, 1e-9));
  CHECK_THAT(matrix[12].get<double>(), WithinAbs(35.0, 1e-9));
  CHECK_THAT(matrix[13].get<double>(), WithinAbs(0.0, 1e-9));
  CHECK_THAT(matrix[14].get<double>(), WithinAbs(0.0, 1e-9));
  const Json all = call(session, "measure.body", {{"doc", root}, {"assembly", true}});
  CHECK_THAT(all["volume"].get<double>(), WithinAbs(1000.0 + 5 * pi * 40 + pi * 72, 1e-5));
}

TEST_CASE("An imported assembly saved and opened again rebuilds each part with the same faces", "[import][assembly]") {
  std::string saved;
  std::vector<double> areas;
  {
    Session session("test");
    const Json imported = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", nestedAssembly()}});
    const auto root = imported["doc"].get<std::uint32_t>();
    const auto plate = docNamed(call(session, "assembly.state", {{"doc", root}}), "plate");
    for (int face = 1; face <= 6; ++face) {
      areas.push_back(call(session, "measure.area", {{"doc", plate}, {"entity", {{"type", "face"}, {"id", face}}}})["area"].get<double>());
    }
    saved = call(session, "doc.save", {{"doc", root}})["content"].get<std::string>();
  }
  // The text of each of the three products once, in the file's own section, none in the parts: its stored
  // binary form, and no STEP text.
  const Json file = Json::parse(saved);
  CHECK(file["version"] == 2);
  CHECK(withoutFacets(file["contents"]) == 3);
  std::size_t schemas = 0;
  for (auto found = saved.find("FILE_SCHEMA"); found != std::string::npos; found = saved.find("FILE_SCHEMA", found + 1)) {
    ++schemas;
  }
  CHECK(schemas == 0);
  for (const Json& part : file["parts"]) {
    for (const Json& feature : part["content"]["features"]) {
      CHECK(file["contents"].contains(feature["pooledContent"].get<std::string>()));
      CHECK_FALSE(feature["params"].contains("content"));
    }
  }
  Session session("test");
  const Json opened = call(session, "doc.load", {{"content", saved}});
  REQUIRE(errorOf(opened).empty());
  CHECK(opened["problems"].empty());
  const Json state = call(session, "assembly.state", {{"doc", opened["doc"]}});
  CHECK(state["counts"]["occurrences"] == 9);
  const auto plate = docNamed(state, "plate");
  const Json plateStats = call(session, "doc.state", {{"doc", plate}})["stats"];
  CHECK_THAT(plateStats["volume"].get<double>(), WithinAbs(1000.0, 1e-6));
  CHECK(plateStats["faces"] == 6);
  CHECK(plateStats["edges"] == 12);
  CHECK(plateStats["valid"] == true);
  const Json boltStats = call(session, "doc.state", {{"doc", docNamed(state, "bolt")}})["stats"];
  CHECK_THAT(boltStats["volume"].get<double>(), WithinAbs(pi * 4 * 10, 1e-6));
  CHECK(boltStats["faces"] == 3);
  CHECK(boltStats["valid"] == true);
  CHECK_THAT(call(session, "measure.body", {{"doc", opened["doc"]}, {"assembly", true}})["volume"].get<double>(),
             WithinAbs(1000.0 + 5 * pi * 40 + pi * 72, 1e-5));
  for (int face = 1; face <= 6; ++face) {
    CHECK_THAT(call(session, "measure.area", {{"doc", plate}, {"entity", {{"type", "face"}, {"id", face}}}})["area"].get<double>(),
               WithinAbs(areas[static_cast<std::size_t>(face - 1)], 1e-9));
  }
  CHECK(call(session, "doc.state", {{"doc", plate}})["bodies"][0]["attributes"]["color"] == Json::array({1.0, 0.0, 0.0}));
}

TEST_CASE("An imported assembly shows the same measures opened with the measures saved as worked out anew", "[import][assembly]") {
  const auto statsOf = [](Session& session, const Json& opened) {
    const Json state = call(session, "assembly.state", {{"doc", opened["doc"]}});
    std::map<std::string, Json> all;
    for (const char* name : {"plate", "bolt"}) {
      all[name] = call(session, "doc.state", {{"doc", docNamed(state, name)}})["stats"];
    }
    return all;
  };
  std::string saved;
  std::map<std::string, Json> imported;
  {
    Session session("test");
    const Json made = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", nestedAssembly()}});
    imported = statsOf(session, made);
    saved = call(session, "doc.save", {{"doc", made["doc"]}})["content"].get<std::string>();
  }
  Json stripped = Json::parse(saved);
  std::size_t withMeasures = 0;
  for (Json& part : stripped["parts"]) {
    if (part["content"].contains("measures")) {
      ++withMeasures;
      part["content"].erase("measures");
    }
  }
  CHECK(withMeasures > 0);
  Session with("test");
  const auto taken = statsOf(with, call(with, "doc.load", {{"content", saved}}));
  Session without("test");
  const auto worked = statsOf(without, call(without, "doc.load", {{"content", stripped.dump()}}));
  for (const char* name : {"plate", "bolt"}) {
    INFO(name);
    CHECK(taken.at(name) == worked.at(name));
    CHECK(taken.at(name) == imported.at(name));
  }
}

TEST_CASE("An imported assembly holding a ball whose seam a flat cuts rebuilds the ball with the same faces once saved and opened again",
          "[import][assembly]") {
  Handle(TDocStd_Document) assembly = newDocument();
  const Handle(XCAFDoc_ShapeTool) shapes = XCAFDoc_DocumentTool::ShapeTool(assembly->Main());
  const TopoDS_Shape capped = BRepAlgoAPI_Cut(BRepPrimAPI_MakeSphere(4.0).Shape(), BRepPrimAPI_MakeBox(gp_Pnt(2, -5, -5), 5, 10, 10).Shape()).Shape();
  const TDF_Label ball = shapes->AddShape(capped, Standard_False);
  TDataStd_Name::Set(ball, "ball");
  const TDF_Label plate = shapes->AddShape(BRepPrimAPI_MakeBox(10, 20, 5).Shape(), Standard_False);
  TDataStd_Name::Set(plate, "plate");
  const TDF_Label top = shapes->NewShape();
  TDataStd_Name::Set(top, "top");
  shapes->AddComponent(top, ball, placed(0, 0, 0));
  shapes->AddComponent(top, plate, placed(20, 0, 0));
  shapes->UpdateAssemblies();
  const std::string text = written(assembly);
  XCAFApp_Application::GetApplication()->Close(assembly);

  const auto facesOf = [](Session& session, std::uint32_t doc) {
    const Json stats = call(session, "doc.state", {{"doc", doc}})["stats"];
    std::vector<double> areas;
    for (int face = 1; face <= stats["faces"].get<int>(); ++face) {
      areas.push_back(call(session, "measure.area", {{"doc", doc}, {"entity", {{"type", "face"}, {"id", face}}}})["area"].get<double>());
    }
    return std::pair{stats, areas};
  };
  std::string saved;
  Json stats;
  std::vector<double> areas;
  {
    Session session("test");
    const Json imported = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", text}});
    REQUIRE(errorOf(imported).empty());
    const auto root = imported["doc"].get<std::uint32_t>();
    std::tie(stats, areas) = facesOf(session, docNamed(call(session, "assembly.state", {{"doc", root}}), "ball"));
    saved = call(session, "doc.save", {{"doc", root}})["content"].get<std::string>();
  }
  CAPTURE(stats);
  CHECK(stats["valid"] == true);
  Session session("test");
  const Json opened = call(session, "doc.load", {{"content", saved}});
  REQUIRE(errorOf(opened).empty());
  CHECK(opened["problems"].empty());
  const auto [again, againAreas] = facesOf(session, docNamed(call(session, "assembly.state", {{"doc", opened["doc"]}}), "ball"));
  CHECK(again["faces"] == stats["faces"]);
  CHECK(again["edges"] == stats["edges"]);
  CHECK(again["valid"] == true);
  CHECK_THAT(again["volume"].get<double>(), WithinAbs(stats["volume"].get<double>(), 1e-6));
  REQUIRE(againAreas.size() == areas.size());
  for (std::size_t face = 0; face < areas.size(); ++face) {
    CAPTURE(face);
    CHECK_THAT(againAreas[face], WithinAbs(areas[face], 1e-6));
  }
}

TEST_CASE("A STEP file of one part imports into the part as before", "[import]") {
  Session session("test");
  const auto doc = newPart(session, "model1");
  Handle(TDocStd_Document) document = newDocument();
  const TDF_Label box = XCAFDoc_DocumentTool::ShapeTool(document->Main())->AddShape(BRepPrimAPI_MakeBox(10, 20, 30).Shape(), Standard_False);
  TDataStd_Name::Set(box, "box");
  const std::string text = written(document);
  XCAFApp_Application::GetApplication()->Close(document);
  for (const std::string& content : {text, kernel::Solid::box(10, 20, 30).toStep()}) {
    const Json imported = call(session, "doc.importStep", {{"doc", doc}, {"content", content}});
    REQUIRE(errorOf(imported).empty());
    CHECK(imported["assembly"] == false);
    const auto feature = imported["id"].get<std::uint32_t>();
    const Json state = call(session, "doc.state", {{"doc", doc}});
    CHECK(state["features"].back()["type"] == "importedBody");
    CHECK(state["features"].back()["id"] == feature);
    CHECK(state["bodies"].back()["name"] == std::to_string(feature));
    CHECK_THAT(state["bodies"].back()["stats"]["volume"].get<double>(), WithinAbs(6000.0, 1e-6));
  }
  CHECK(call(session, "doc.state", {{"doc", doc}})["bodies"].size() == 2);
}

TEST_CASE("A STEP file whose structure cannot be read is refused and opens nothing", "[import][assembly]") {
  Session session("test");
  const auto doc = newPart(session, "model1");
  const std::string broken = "ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1 = NEXT_ASSEMBLY_USAGE_OCCURRENCE ( 'NAUO1', ' ', ' ', #2, #3, $ ) ;\nENDSEC;\nEND-ISO-10303-21;\n";
  const Json refused = call(session, "doc.importStep", {{"doc", doc}, {"content", broken}});
  CHECK_FALSE(errorOf(refused).empty());
  CHECK(call(session, "session.save")["documents"].size() == 1);
}

namespace {

// An assembly `top` placing `part` once at `where` and a block once beside it.
std::string assemblyOf(const TopoDS_Shape& part, const TopLoc_Location& where,
                       const std::vector<std::pair<TopoDS_Shape, Quantity_Color>>& coloured = {}) {
  Handle(TDocStd_Document) document = newDocument();
  const Handle(XCAFDoc_ShapeTool) shapes = XCAFDoc_DocumentTool::ShapeTool(document->Main());
  const Handle(XCAFDoc_ColorTool) colours = XCAFDoc_DocumentTool::ColorTool(document->Main());
  const TDF_Label odd = shapes->AddShape(part, Standard_False);
  TDataStd_Name::Set(odd, "odd");
  for (const auto& [solid, colour] : coloured) {
    colours->SetColor(shapes->AddSubShape(odd, solid), colour, XCAFDoc_ColorSurf);
  }
  const TDF_Label block = shapes->AddShape(BRepPrimAPI_MakeBox(1, 1, 1).Shape(), Standard_False);
  TDataStd_Name::Set(block, "block");
  const TDF_Label top = shapes->NewShape();
  TDataStd_Name::Set(top, "top");
  shapes->AddComponent(top, odd, where);
  shapes->AddComponent(top, block, placed(50, 0, 0));
  shapes->UpdateAssemblies();
  std::string text = written(document);
  XCAFApp_Application::GetApplication()->Close(document);
  return text;
}

std::size_t documentsOf(Session& session) { return call(session, "session.save", {{"kept", false}})["documents"].size(); }

}  // namespace

TEST_CASE("A STEP file that names an assembly but holds none imports each solid as a body and says why", "[import][assembly]") {
  Session session("test");
  const auto doc = newPart(session, "model1");
  Handle(TDocStd_Document) document = newDocument();
  const Handle(XCAFDoc_ShapeTool) shapes = XCAFDoc_DocumentTool::ShapeTool(document->Main());
  // The entity name in a product name makes the file look like an assembly to the first check alone.
  TDataStd_Name::Set(shapes->AddShape(BRepPrimAPI_MakeBox(10, 20, 30).Shape(), Standard_False), "NEXT_ASSEMBLY_USAGE_OCCURRENCE");
  TDataStd_Name::Set(shapes->AddShape(BRepPrimAPI_MakeCylinder(2, 10).Shape(), Standard_False), "pin");
  const std::string text = written(document);
  XCAFApp_Application::GetApplication()->Close(document);
  const Json imported = call(session, "doc.importStep", {{"doc", doc}, {"content", text}});
  REQUIRE(errorOf(imported).empty());
  CHECK(imported["assembly"] == false);
  CHECK(imported["structureNotRead"] == "none of its 2 top-level products holds others");
  CHECK(documentsOf(session) == 1);
  const Json bodies = call(session, "doc.state", {{"doc", doc}})["bodies"];
  REQUIRE(bodies.size() == 2);
  double volume = 0;
  int faces = 0;
  int edges = 0;
  for (const Json& body : bodies) {
    CHECK(body["stats"]["valid"] == true);
    volume += body["stats"]["volume"].get<double>();
    faces += body["stats"]["faces"].get<int>();
    edges += body["stats"]["edges"].get<int>();
  }
  CHECK_THAT(volume, WithinAbs(6000.0 + pi * 4 * 10, 1e-6));
  CHECK(faces == 6 + 3);
  CHECK(edges == 12 + 3);
}


TEST_CASE("A solid of a STEP assembly that the reader finds open is left out and counted", "[import][assembly]") {
  // The shell of a box without its top face, made a solid: read back, it encloses nothing.
  const TopoDS_Shape box = BRepPrimAPI_MakeBox(10, 20, 5).Shape();
  BRep_Builder builder;
  TopoDS_Shell shell;
  builder.MakeShell(shell);
  int kept = 0;
  for (TopExp_Explorer face(box, TopAbs_FACE); face.More(); face.Next()) {
    if (++kept < 6) {
      builder.Add(shell, face.Current());
    }
  }
  TopoDS_Solid solid;
  builder.MakeSolid(solid);
  builder.Add(solid, shell);
  Session session("test");
  const Json imported = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", assemblyOf(solid, placed(0, 0, 0))}});
  REQUIRE(errorOf(imported).empty());
  CHECK(imported["counts"]["empty"] == 1);
  CHECK(documentsOf(session) == 3);
}

TEST_CASE("A product of a sheet alone is left out of the STEP assembly and counted", "[import][assembly]") {
  const TopoDS_Shape sheet = BRepBuilderAPI_MakeFace(gp_Pln(gp_Pnt(0, 0, 0), gp_Dir(0, 0, 1)), 0, 10, 0, 10).Shape();
  Session session("test");
  const Json imported = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", assemblyOf(sheet, placed(0, 0, 0))}});
  REQUIRE(errorOf(imported).empty());
  CHECK(imported["counts"] == Json{{"parts", 1}, {"assemblies", 1}, {"empty", 1}});
  const Json state = call(session, "assembly.state", {{"doc", imported["doc"]}});
  REQUIRE(state["components"].size() == 1);
  CHECK(state["components"][0]["name"] == "block");
}

namespace {

// A root product `top` placing each named product once where it is given.
std::string rootPlacing(const std::vector<std::tuple<std::string, TopoDS_Shape, TopLoc_Location>>& products) {
  Handle(TDocStd_Document) document = newDocument();
  const Handle(XCAFDoc_ShapeTool) shapes = XCAFDoc_DocumentTool::ShapeTool(document->Main());
  const TDF_Label top = shapes->NewShape();
  TDataStd_Name::Set(top, "top");
  for (const auto& [name, shape, where] : products) {
    const TDF_Label product = shapes->AddShape(shape, Standard_False);
    TDataStd_Name::Set(product, name.c_str());
    shapes->AddComponent(top, product, where);
  }
  shapes->UpdateAssemblies();
  std::string text = written(document);
  XCAFApp_Application::GetApplication()->Close(document);
  return text;
}

TopoDS_Shape outline() {
  return BRepBuilderAPI_MakePolygon(gp_Pnt(0, 0, 0), gp_Pnt(40, 0, 0), gp_Pnt(40, 40, 0), Standard_True).Shape();
}

TopoDS_Shape threeBlocks() {
  TopoDS_Compound all;
  BRep_Builder builder;
  builder.MakeCompound(all);
  builder.Add(all, BRepPrimAPI_MakeBox(1, 1, 1).Shape());
  builder.Add(all, BRepPrimAPI_MakeBox(gp_Pnt(5, 0, 0), 2, 2, 2).Shape());
  builder.Add(all, BRepPrimAPI_MakeBox(gp_Pnt(10, 0, 0), 3, 3, 3).Shape());
  return all;
}

void checkPartOf(Session& session, const Json& imported, std::uint32_t doc, const std::vector<double>& volumes, int faces, int edges) {
  REQUIRE(errorOf(imported).empty());
  CHECK(imported["assembly"] == false);
  CHECK_FALSE(imported.contains("counts"));
  CHECK(documentsOf(session) == 1);
  const Json bodies = call(session, "doc.state", {{"doc", doc}})["bodies"];
  REQUIRE(bodies.size() == volumes.size());
  int faceCount = 0;
  int edgeCount = 0;
  for (std::size_t k = 0; k < volumes.size(); ++k) {
    CHECK(bodies[k]["stats"]["valid"] == true);
    CHECK_THAT(bodies[k]["stats"]["volume"].get<double>(), WithinAbs(volumes[k], 1e-6));
    faceCount += bodies[k]["stats"]["faces"].get<int>();
    edgeCount += bodies[k]["stats"]["edges"].get<int>();
  }
  CHECK(faceCount == faces);
  CHECK(edgeCount == edges);
}

}  // namespace

TEST_CASE("A STEP root product placing one part where it stands opens as that part, editable at once", "[import][assembly]") {
  Session session("test");
  const auto doc = newPart(session, "model1");
  const std::string text = rootPlacing({{"box", BRepPrimAPI_MakeBox(10, 20, 30).Shape(), placed(0, 0, 0)}});
  const Json imported = call(session, "doc.importStep", {{"doc", doc}, {"content", text}});
  checkPartOf(session, imported, doc, {6000.0}, 6, 12);
  const Json state = call(session, "doc.state", {{"doc", doc}});
  CHECK(state["features"].back()["type"] == "importedBody");
}

TEST_CASE("A STEP root product placing one part beside a product of curves opens as that part, saying nothing of the curves",
          "[import][assembly]") {
  Session session("test");
  const auto doc = newPart(session, "model1");
  const std::string text = rootPlacing({{"outline", outline(), placed(0, 0, 0)}, {"box", BRepPrimAPI_MakeBox(10, 20, 30).Shape(), placed(0, 0, 0)}});
  checkPartOf(session, call(session, "doc.importStep", {{"doc", doc}, {"content", text}}), doc, {6000.0}, 6, 12);
}

TEST_CASE("A STEP root product placing one part of three solids opens as that part with three bodies", "[import][assembly]") {
  Session session("test");
  const auto doc = newPart(session, "model1");
  const std::string text = rootPlacing({{"blocks", threeBlocks(), placed(0, 0, 0)}, {"outline", outline(), placed(0, 0, 0)}});
  checkPartOf(session, call(session, "doc.importStep", {{"doc", doc}, {"content", text}}), doc, {1.0, 8.0, 27.0}, 18, 36);
}

TEST_CASE("A STEP root product placing two parts, one part twice, or one part moved stays an assembly", "[import][assembly]") {
  const TopoDS_Shape box = BRepPrimAPI_MakeBox(10, 20, 30).Shape();
  const std::string two = rootPlacing({{"box", box, placed(0, 0, 0)}, {"pin", BRepPrimAPI_MakeCylinder(2, 10).Shape(), placed(50, 0, 0)}});
  const std::string moved = rootPlacing({{"box", box, placed(5, 0, 0)}});
  for (const auto& [content, parts, components] : {std::tuple{two, 2, 2}, std::tuple{moved, 1, 1}}) {
    Session session("test");
    const Json imported = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", content}});
    REQUIRE(errorOf(imported).empty());
    CHECK(imported["assembly"] == true);
    CHECK(imported["counts"] == Json{{"parts", parts}, {"assemblies", 1}, {"empty", 0}});
    CHECK(call(session, "assembly.state", {{"doc", imported["doc"]}})["components"].size() == static_cast<std::size_t>(components));
  }
  // The same product placed twice is two occurrences of one part.
  Handle(TDocStd_Document) document = newDocument();
  const Handle(XCAFDoc_ShapeTool) shapes = XCAFDoc_DocumentTool::ShapeTool(document->Main());
  const TDF_Label part = shapes->AddShape(box, Standard_False);
  TDataStd_Name::Set(part, "box");
  const TDF_Label top = shapes->NewShape();
  shapes->AddComponent(top, part, placed(0, 0, 0));
  shapes->AddComponent(top, part, placed(0, 0, 0));
  shapes->UpdateAssemblies();
  const std::string twice = written(document);
  XCAFApp_Application::GetApplication()->Close(document);
  Session session("test");
  const Json imported = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", twice}});
  REQUIRE(errorOf(imported).empty());
  CHECK(imported["assembly"] == true);
  CHECK(call(session, "assembly.state", {{"doc", imported["doc"]}})["components"].size() == 2);
}

TEST_CASE("The colours of a part of several solids stay on their bodies when the assembly is opened again", "[import][assembly]") {
  // Three solids of different volumes, each its own colour, written in an order other than their sizes.
  const TopoDS_Shape small = BRepPrimAPI_MakeBox(1, 1, 1).Shape();
  const TopoDS_Shape middle = BRepPrimAPI_MakeBox(gp_Pnt(5, 0, 0), 2, 2, 2).Shape();
  const TopoDS_Shape large = BRepPrimAPI_MakeBox(gp_Pnt(10, 0, 0), 3, 3, 3).Shape();
  BRep_Builder builder;
  TopoDS_Compound together;
  builder.MakeCompound(together);
  for (const TopoDS_Shape& solid : {large, small, middle}) {
    builder.Add(together, solid);
  }
  const std::string content = assemblyOf(together, placed(0, 0, 0),
                                         {{small, Quantity_Color(1, 0, 0, Quantity_TOC_RGB)},
                                          {middle, Quantity_Color(0, 1, 0, Quantity_TOC_RGB)},
                                          {large, Quantity_Color(0, 0, 1, Quantity_TOC_RGB)}});
  const std::map<long, Json> expected{{1, Json::array({1.0, 0.0, 0.0})}, {8, Json::array({0.0, 1.0, 0.0})}, {27, Json::array({0.0, 0.0, 1.0})}};
  // The colour of each body, by its volume.
  const auto coloursOf = [](Session& session, std::uint32_t doc) {
    std::map<long, Json> found;
    const Json state = call(session, "doc.state", {{"doc", doc}});
    for (const Json& body : state["bodies"]) {
      found[std::lround(body["stats"]["volume"].get<double>())] = body["attributes"].value("color", Json());
    }
    return found;
  };
  std::string saved;
  {
    Session session("test");
    const Json imported = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", content}});
    REQUIRE(errorOf(imported).empty());
    const auto odd = docNamed(call(session, "assembly.state", {{"doc", imported["doc"]}}), "odd");
    CHECK(call(session, "doc.state", {{"doc", odd}})["bodies"][2]["name"] == "3");
    CHECK(coloursOf(session, odd) == expected);
    saved = call(session, "doc.save", {{"doc", imported["doc"]}})["content"].get<std::string>();
  }
  Session session("test");
  const Json opened = call(session, "doc.load", {{"content", saved}});
  REQUIRE(errorOf(opened).empty());
  CHECK(coloursOf(session, docNamed(call(session, "assembly.state", {{"doc", opened["doc"]}}), "odd")) == expected);
}

TEST_CASE("An imported assembly saved with its files apart sends each once and opens again from them", "[import][assembly]") {
  Session session("test");
  const Json imported = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", nestedAssembly()}});
  const auto root = imported["doc"].get<std::uint32_t>();
  const Json pooled = call(session, "doc.save", {{"doc", root}, {"pooled", true}});
  CHECK(pooled["contentKeys"].size() - pooled["contents"].size() + withoutFacets(pooled["contents"]) == 3);
  CHECK(withoutFacets(pooled["contents"]) == 3);
  const std::string content = pooled["content"].get<std::string>();
  CHECK(content.find("FILE_SCHEMA") == std::string::npos);
  CHECK_FALSE(Json::parse(content).contains("contents"));

  Session other("test");
  const Json opened = call(other, "doc.load", {{"content", content}, {"contents", pooled["contents"]}});
  REQUIRE(errorOf(opened).empty());
  CHECK_THAT(call(other, "measure.body", {{"doc", opened["doc"]}, {"assembly", true}})["volume"].get<double>(),
             WithinAbs(1000.0 + 5 * pi * 40 + pi * 72, 1e-5));
  Session lacking("test");
  CHECK_FALSE(errorOf(call(lacking, "doc.load", {{"content", content}})).empty());
  CHECK(call(lacking, "session.save")["documents"].empty());
}

namespace {

// Parts of three solids each, drilled, so that the order of the pieces shows. A test that reads every
// part again without counting faces takes one hole a part: forty make it take minutes under the sanitizers.
std::string storedAssembly(int holes = 40) {
  synth::Spec spec;
  spec.parts = 3;
  spec.occurrences = 2;
  spec.subassemblies = 1;
  spec.copies = 2;
  spec.detail = holes;
  spec.bodies = 3;
  return synth::assembly(spec).text;
}

// The name and measures of every body of every part, by part name.
std::map<std::string, Json> bodiesOf(Session& session, const Json& opened) {
  std::map<std::string, Json> all;
  const Json assembly = call(session, "assembly.state", {{"doc", opened["doc"]}});
  for (const Json& part : assembly["parts"]) {
    Json bodies = Json::array();
    const Json state = call(session, "doc.state", {{"doc", part["doc"]}});
    for (const Json& body : state["bodies"]) {
      bodies.push_back({{"name", body["name"]}, {"stats", body["stats"]}});
    }
    all[part["name"].get<std::string>()] = std::move(bodies);
  }
  return all;
}

// While it lives, an assembly is imported as files written before the content of a part was its stored
// form: each part a STEP text, and a stored form of it beside once saved.
class StepTextParts {
 public:
  StepTextParts() { kernel::detail::partsAsStepText = true; }
  StepTextParts(const StepTextParts&) = delete;
  StepTextParts& operator=(const StepTextParts&) = delete;
  ~StepTextParts() { kernel::detail::partsAsStepText = false; }
};

// Two parts of two solids, one hole each, placed once, for the tests that read every STEP text or measure
// every body again: `storedAssembly` made each such reading take tens of seconds under the sanitizers.
std::string smallAssembly() {
  synth::Spec spec;
  spec.parts = 2;
  spec.occurrences = 1;
  spec.subassemblies = 0;
  spec.copies = 1;
  spec.detail = 1;
  spec.bodies = 2;
  return synth::assembly(spec).text;
}

// `smallAssembly` imported and saved once for the tests that alter its file in several sections. The
// session is let go before any test opens the file again, so that the text is not found held.
struct SavedImport {
  std::string saved;
  std::map<std::string, Json> imported;
};

const SavedImport& savedRefusedAssembly() {
  static const SavedImport made = [] {
    SavedImport result;
    const StepTextParts asBefore;
    Session session("test");
    const Json done = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", smallAssembly()}});
    REQUIRE(errorOf(done).empty());
    result.imported = bodiesOf(session, done);
    result.saved = call(session, "doc.save", {{"doc", done["doc"]}})["content"].get<std::string>();
    return result;
  }();
  return made;
}

// Turns the per-stage timings on, to a scratch file, while it lives: one line per request.
class Timed {
 public:
  Timed() : file_(std::filesystem::temp_directory_path() / ("monge3d-stored-" + std::to_string(::getpid()) + ".log")) {
    timing::setTarget(file_.string());
  }
  Timed(const Timed&) = delete;
  Timed& operator=(const Timed&) = delete;
  ~Timed() {
    timing::setTarget("");
    std::filesystem::remove(file_);
  }
  // Whether a request since the last `mark` ran the stage.
  bool ran(const std::string& stage) const {
    std::ostringstream text;
    text << std::ifstream(file_).rdbuf();
    return text.str().find(" " + stage + " ") != std::string::npos;
  }
  void mark() const { std::filesystem::remove(file_); }

 private:
  std::filesystem::path file_;
};

}  // namespace

TEST_CASE("An imported assembly opened again reads its parts from their stored binary form, with their measures", "[import][assembly]") {
  std::string saved;
  std::map<std::string, Json> imported;
  {
    const StepTextParts asBefore;
    Session session("test");
    const Json made = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", storedAssembly(1)}});
    REQUIRE(errorOf(made).empty());
    imported = bodiesOf(session, made);
    saved = call(session, "doc.save", {{"doc", made["doc"]}})["content"].get<std::string>();
  }
  REQUIRE(imported.size() == 5);
  const Json file = Json::parse(saved);
  // Each part names its STEP text and, beside it, the stored form, both in the file's own section.
  std::size_t stored = 0;
  for (const Json& part : file["parts"]) {
    for (const Json& feature : part["content"]["features"]) {
      CHECK(file["contents"].contains(feature["pooledContent"].get<std::string>()));
      REQUIRE(feature.contains("pooledShapes"));
      CHECK(file["contents"][feature["pooledShapes"].get<std::string>()].get<std::string>().starts_with("monge3d-shapes "));
      ++stored;
    }
  }
  CHECK(stored == 3);

  Timed timed;
  Session session("test");
  const Json opened = call(session, "doc.load", {{"content", saved}});
  REQUIRE(errorOf(opened).empty());
  CHECK(opened["problems"].empty());
  // The STEP texts are not read again; the validity of the pieces, which the file does not give, is
  // checked on the measuring threads.
  CHECK(timed.ran("shapes.read"));
  CHECK_FALSE(timed.ran("shapes.refused"));
  CHECK_FALSE(timed.ran("stepPart.read"));
  CHECK_FALSE(timed.ran("stepPart.pieces"));
  CHECK(timed.ran("stats.parallel"));
  timed.mark();
  const auto reopened = bodiesOf(session, opened);
  CHECK(timed.ran("document.state"));
  CHECK_FALSE(timed.ran("stats.mass"));
  CHECK_FALSE(timed.ran("stats.check"));
  CHECK(reopened == imported);
  for (const auto& [name, bodies] : reopened) {
    if (name.starts_with("part")) {
      INFO(name);
      REQUIRE(bodies.size() >= 3);
      for (const Json& body : bodies) {
        CHECK(body["stats"]["valid"] == true);
        CHECK(body["stats"]["volume"].get<double>() > 0.0);
      }
      // The pins last, the later one bigger.
      const std::size_t last = bodies.size() - 1;
      CHECK(bodies[last - 1]["stats"]["volume"].get<double>() < bodies[last]["stats"]["volume"].get<double>());
    }
  }
  // Saved again, the parts name the same texts.
  const Json again = Json::parse(call(session, "doc.save", {{"doc", opened["doc"]}})["content"].get<std::string>());
  CHECK(again["contents"] == file["contents"]);
}

TEST_CASE("An imported assembly checks its bodies on threads and measures each part when its state asks", "[import][assembly][measures]") {
  Timed timed;
  Session session("test");
  const Json made = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", storedAssembly(1)}});
  REQUIRE(errorOf(made).empty());
  CHECK(timed.ran("stats.parallel"));
  CHECK_FALSE(timed.ran("stats.mass"));
  timed.mark();
  const auto first = bodiesOf(session, made);
  CHECK(timed.ran("stats.mass"));
  CHECK_FALSE(timed.ran("stats.check"));
  timed.mark();
  const auto again = bodiesOf(session, made);
  CHECK_FALSE(timed.ran("stats.mass"));
  CHECK(again == first);
  std::size_t parts = 0;
  for (const auto& [name, bodies] : first) {
    if (name.starts_with("part")) {
      INFO(name);
      ++parts;
      REQUIRE(bodies.size() >= 3);
      for (const Json& body : bodies) {
        CHECK(body["stats"]["valid"] == true);
        CHECK(body["stats"]["volume"].get<double>() > 0.0);
        CHECK(body["stats"]["area"].get<double>() > 0.0);
      }
    }
  }
  CHECK(parts == 3);
}

TEST_CASE("The state of an imported part asked without measures integrates nothing and keeps the rest", "[import][assembly][measures]") {
  Timed timed;
  Session session("test");
  const Json made = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", storedAssembly(1)}});
  REQUIRE(errorOf(made).empty());
  const Json assembly = call(session, "assembly.state", {{"doc", made["doc"]}});
  std::size_t parts = 0;
  for (const Json& part : assembly["parts"]) {
    if (!part["name"].get<std::string>().starts_with("part")) {
      continue;
    }
    INFO(part["name"].get<std::string>());
    ++parts;
    timed.mark();
    const Json bare = call(session, "doc.state", {{"doc", part["doc"]}, {"measured", false}});
    CHECK_FALSE(timed.ran("stats.mass"));
    CHECK_FALSE(bare.contains("stats"));
    const Json full = call(session, "doc.state", {{"doc", part["doc"]}});
    CHECK(timed.ran("stats.mass"));
    REQUIRE(bare["bodies"].size() >= 3);
    REQUIRE(bare["bodies"].size() == full["bodies"].size());
    for (std::size_t k = 0; k < full["bodies"].size(); ++k) {
      Json measured = full["bodies"][k];
      CHECK(measured["stats"]["volume"].get<double>() > 0.0);
      CHECK_FALSE(bare["bodies"][k].contains("stats"));
      measured.erase("stats");
      CHECK(bare["bodies"][k] == measured);
    }
    Json rest = full;
    rest.erase("stats");
    rest["bodies"] = bare["bodies"];
    CHECK(rest == bare);
  }
  CHECK(parts == 3);
}

TEST_CASE("Measures worked out on the stored binary form are those of the shapes as imported", "[import][assembly]") {
  std::string saved;
  std::map<std::string, Json> imported;
  {
    const StepTextParts asBefore;
    Session session("test");
    const Json made = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", smallAssembly()}});
    imported = bodiesOf(session, made);
    saved = call(session, "doc.save", {{"doc", made["doc"]}})["content"].get<std::string>();
  }
  Json stripped = Json::parse(saved);
  for (Json& part : stripped["parts"]) {
    part["content"].erase("measures");
  }
  Timed timed;
  Session session("test");
  const Json opened = call(session, "doc.load", {{"content", stripped.dump()}});
  REQUIRE(errorOf(opened).empty());
  CHECK(timed.ran("shapes.read"));
  CHECK_FALSE(timed.ran("stepPart.read"));
  const auto worked = bodiesOf(session, opened);
  REQUIRE(worked.size() == imported.size());
  for (const auto& [name, bodies] : imported) {
    INFO(name);
    REQUIRE(worked.at(name).size() == bodies.size());
    for (std::size_t k = 0; k < bodies.size(); ++k) {
      const Json& expected = bodies[k]["stats"];
      const Json& found = worked.at(name)[k]["stats"];
      CHECK_THAT(found["volume"].get<double>(), WithinRel(expected["volume"].get<double>(), 1e-12));
      CHECK_THAT(found["area"].get<double>(), WithinRel(expected["area"].get<double>(), 1e-12));
      CHECK(found["faces"] == expected["faces"]);
      CHECK(found["edges"] == expected["edges"]);
      CHECK(found["vertices"] == expected["vertices"]);
      CHECK(found["valid"] == true);
    }
  }
}

namespace {

// Opens the variants `from` to `to` of the saved assembly, written as files were before a part's content
// was its stored form, each with its stored forms changed so that they are refused.
void checkRefusedStoredForms(std::size_t from, std::size_t to) {
  const std::string& saved = savedRefusedAssembly().saved;
  const std::map<std::string, Json>& imported = savedRefusedAssembly().imported;
  const Json file = Json::parse(saved);
  std::vector<std::string> shapesKeys;
  for (const Json& part : file["parts"]) {
    for (const Json& feature : part["content"]["features"]) {
      shapesKeys.push_back(feature["pooledShapes"].get<std::string>());
    }
  }
  REQUIRE(shapesKeys.size() == 2);
  // As a file written before the stored form: no key, no stored text.
  Json older = file;
  for (Json& part : older["parts"]) {
    for (Json& feature : part["content"]["features"]) {
      feature.erase("pooledShapes");
    }
  }
  for (const std::string& key : shapesKeys) {
    older["contents"].erase(key);
  }
  // Each stored form changed by `change`, given its header lines and its body.
  const auto altered = [&](const std::function<void(std::vector<std::string>&, std::string&)>& change) {
    Json variant = file;
    for (const std::string& key : shapesKeys) {
      std::string rest = file["contents"][key].get<std::string>();
      std::vector<std::string> lines;
      for (int k = 0; k < 5; ++k) {
        const auto end = rest.find('\n');
        lines.push_back(rest.substr(0, end));
        rest.erase(0, end + 1);
      }
      change(lines, rest);
      std::string text;
      for (const std::string& line : lines) {
        text += line + "\n";
      }
      variant["contents"][key] = text + rest;
    }
    return variant;
  };
  // The fingerprint a body would have: the hash of the text key followed by the body.
  const auto fingerprinted = [](std::vector<std::string>& lines, const std::string& body) {
    const std::string key = kernel::textKey(lines[1] + body);
    lines[4] = key.substr(key.find(':') + 1);
  };
  const std::vector<std::pair<std::string, Json>> variants{
      {"older", older},
      {"other format", altered([](auto& lines, auto&) { lines[0].replace(lines[0].find("BinTools"), 8, "BinTxols"); })},
      // The size of the text it was read from, a digit off.
      {"other text", altered([](auto& lines, auto&) { lines[1][0] = lines[1][0] == '1' ? '2' : '1'; })},
      // One digit of the body changed for another: still base64 of the same length.
      {"altered body", altered([](auto&, auto& body) { body[body.size() / 2] = body[body.size() / 2] == 'A' ? 'B' : 'A'; })},
      {"truncated body", altered([](auto&, auto& body) { body.resize(body.size() - 4); })},
      {"body not base64", altered([&](auto& lines, auto& body) {
         body.pop_back();
         fingerprinted(lines, body);
       })},
      {"unreadable binary", altered([&](auto& lines, auto& body) {
         body = "Zm9yZ2UzZDogbm90IGEgc2hhcGUgdGFibGU=";
         fingerprinted(lines, body);
       })},
      {"other face count", altered([](auto& lines, auto&) { lines[3] = "1" + lines[3]; })},
      {"other piece count", altered([](auto& lines, auto&) { lines[3] += " 6"; })},
      {"negative count", altered([](auto& lines, auto&) { lines[2] = "-1 0"; })},
      {"counts with more", altered([](auto& lines, auto&) { lines[2] += " 0"; })},
  };
  for (std::size_t index = from; index < std::min(to, variants.size()); ++index) {
    const auto& [what, variant] = variants[index];
    INFO(what);
    Timed timed;
    Session session("test");
    const Json opened = call(session, "doc.load", {{"content", variant.dump()}});
    REQUIRE(errorOf(opened).empty());
    CHECK(opened["problems"].empty());
    CHECK(timed.ran("stepPart.read"));
    CHECK(timed.ran("shapes.refused") == (what != "older"));
    CHECK(bodiesOf(session, opened) == imported);
    // Saved again, the part carries a stored form of its own.
    const Json again = Json::parse(call(session, "doc.save", {{"doc", opened["doc"]}})["content"].get<std::string>());
    for (const Json& part : again["parts"]) {
      for (const Json& feature : part["content"]["features"]) {
        CHECK(feature.contains("pooledShapes"));
      }
    }
  }
}

}  // namespace

namespace {

// A part of several solids, the first drilled, as one STEP text.
std::string severalBodies() { return kernel::detail::stepText(synth::partBodies(0, 8, 3)); }

std::atomic<int> storeTries{0};

void failStore(const char* what) {
  if (std::string_view(what) == "store shapes") {
    ++storeTries;
    throw Standard_Failure("injected");
  }
}

struct Injected {
  explicit Injected(void (*hook)(const char*)) { kernel::detail::faultInjection = hook; }
  Injected(const Injected&) = delete;
  Injected& operator=(const Injected&) = delete;
  ~Injected() { kernel::detail::faultInjection = nullptr; }
};

std::optional<std::string> decoded(std::string_view text) {
  static constexpr std::string_view digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string bytes;
  std::uint32_t word = 0;
  int bits = 0;
  for (const char c : text) {
    if (c == '=') {
      break;
    }
    const auto digit = digits.find(c);
    if (digit == std::string_view::npos) {
      return std::nullopt;
    }
    word = (word << 6U) | static_cast<std::uint32_t>(digit);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push_back(static_cast<char>((word >> static_cast<unsigned>(bits)) & 255U));
    }
  }
  return bytes;
}

Json bodiesIn(Session& session, std::uint32_t doc) {
  Json bodies = Json::array();
  const Json state = call(session, "doc.state", {{"doc", doc}});
  for (const Json& body : state["bodies"]) {
    bodies.push_back({{"name", body["name"]}, {"stats", body["stats"]}});
  }
  return bodies;
}

}  // namespace

TEST_CASE("In a file written before parts were their stored form, a stored binary form missing, of another format or of another text leaves the STEP text to be read", "[import][assembly]") {
  checkRefusedStoredForms(0, 3);
}

TEST_CASE("In a file written before parts were their stored form, a stored binary form altered, cut or unreadable leaves the STEP text to be read", "[import][assembly]") {
  checkRefusedStoredForms(3, 7);
}

TEST_CASE("In a file written before parts were their stored form, a stored binary form whose counts do not match leaves the STEP text to be read", "[import][assembly]") {
  checkRefusedStoredForms(7, 11);
}

TEST_CASE("Pieces read back from their stored binary form are valid solids of the measures imported", "[import]") {
  const std::string text = severalBodies();
  std::string stored;
  std::vector<kernel::ShapeStats> imported;
  {
    const kernel::StepImport first = kernel::importStep(text, "p");
    for (const kernel::Solid& solid : first.solids) {
      imported.push_back(solid.stats());
    }
    const auto shapes = kernel::importedShapes(first.source);
    REQUIRE(shapes.has_value());
    if (shapes) {
      CHECK(shapes->key == kernel::textKey(*shapes->text));
      stored = *shapes->text;
    }
  }
  REQUIRE(imported.size() >= 3);

  // The body, read by the library itself and checked.
  std::string_view body = stored;
  for (int k = 0; k < 5; ++k) {
    body.remove_prefix(body.find('\n') + 1);
  }
  const std::string bytes = decoded(body).value_or("");
  REQUIRE_FALSE(bytes.empty());
  TopoDS_Shape all;
  std::istringstream binary(bytes, std::ios::binary);
  BinTools::Read(all, binary);
  REQUIRE_FALSE(all.IsNull());
  std::size_t pieces = 0;
  for (TopoDS_Iterator piece(all); piece.More(); piece.Next(), ++pieces) {
    INFO(pieces);
    CHECK(piece.Value().ShapeType() == TopAbs_SOLID);
    CHECK(BRepCheck_Analyzer(piece.Value()).IsValid());
  }
  CHECK(pieces == imported.size());

  // Held, an import of the same text takes the stored pieces, measured and checked anew.
  Timed timed;
  std::vector<kernel::ShapeStats> measured;
  {
    // Timings are written when a request ends.
    const timing::Request request;
    const auto held = kernel::holdShapes(text, stored);
    REQUIRE(held != nullptr);
    const kernel::StepImport again = kernel::importStep(text, "p");
    for (const kernel::Solid& solid : again.solids) {
      measured.push_back(solid.stats());
    }
  }
  CHECK(timed.ran("shapes.read"));
  CHECK_FALSE(timed.ran("stepPart.read"));
  REQUIRE(measured.size() == imported.size());
  for (std::size_t k = 0; k < imported.size(); ++k) {
    INFO(k);
    const kernel::ShapeStats& stats = measured[k];
    CHECK_THAT(stats.volume, WithinRel(imported[k].volume, 1e-12));
    CHECK_THAT(stats.area, WithinRel(imported[k].area, 1e-12));
    CHECK(stats.faces == imported[k].faces);
    CHECK(stats.edges == imported[k].edges);
    CHECK(stats.vertices == imported[k].vertices);
    CHECK(stats.valid);
  }
  CHECK(timed.ran("stats.check"));
}

TEST_CASE("A stored binary form that cannot be written leaves the part editable and saved with its STEP text alone", "[import]") {
  const std::string text = severalBodies();
  storeTries = 0;
  Json saved;
  Json bodies;
  {
    // Let go before the file is opened again, so that the text is not found held.
    Session session("test");
    const std::uint32_t doc = newPart(session, "model1");
    const Injected injected(failStore);
    REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "importedBody"}, {"params", {{"content", text}}}})).empty());
    REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}}}})).empty());
    REQUIRE(errorOf(call(session, "doc.undo", {{"doc", doc}})).empty());
    REQUIRE(errorOf(call(session, "doc.redo", {{"doc", doc}})).empty());
    saved = Json::parse(call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>());
    CHECK(errorOf(call(session, "session.save", {{"history", true}})).empty());
    bodies = bodiesIn(session, doc);
  }
  // Tried once, at the first snapshot, and remembered.
  CHECK(storeTries == 1);
  CHECK(bodies.size() == kernel::importStep(text, "p").solids.size() + 1);
  REQUIRE(saved["features"].size() == 2);
  CHECK(saved["features"][0].contains("pooledContent"));
  CHECK_FALSE(saved["features"][0].contains("pooledShapes"));
  CHECK(withoutFacets(saved["contents"]) == 1);

  Timed timed;
  Session other("test");
  const Json opened = call(other, "doc.load", {{"content", saved.dump()}});
  REQUIRE(errorOf(opened).empty());
  CHECK(timed.ran("stepPart.read"));
  CHECK(bodiesIn(other, opened["doc"].get<std::uint32_t>()) == bodies);
}

TEST_CASE("Undo, redo and a session saved with its history take the stored binary form", "[import]") {
  const std::string text = severalBodies();
  std::uint32_t doc = 0;
  Json imported;
  Json withBlock;
  Json saved;
  {
    // Let go before the session is restored, so that the text is not found held.
    Session session("test");
    doc = newPart(session, "model1");
    REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "importedBody"}, {"params", {{"content", text}}}})).empty());
    imported = bodiesIn(session, doc);
    REQUIRE(imported.size() >= 3);
    REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}}}})).empty());
    withBlock = bodiesIn(session, doc);
    REQUIRE(errorOf(call(session, "doc.undo", {{"doc", doc}})).empty());
    CHECK(bodiesIn(session, doc) == imported);
    saved = call(session, "session.save", {{"history", true}});
  }
  REQUIRE(saved["documents"].size() == 1);
  const Json& entry = saved["documents"][0];
  // The STEP text, its stored form and the facets of the part.
  CHECK(entry["contents"].size() == 3);
  CHECK(entry["contentKeys"].size() == 3);

  Timed timed;
  Session other("test");
  const Json restored = call(other, "session.restore", saved);
  REQUIRE(errorOf(restored).empty());
  CHECK(restored["problems"].empty());
  CHECK(timed.ran("shapes.read"));
  CHECK(bodiesIn(other, doc) == imported);
  REQUIRE(errorOf(call(other, "doc.redo", {{"doc", doc}})).empty());
  CHECK(bodiesIn(other, doc) == withBlock);
  REQUIRE(errorOf(call(other, "doc.undo", {{"doc", doc}})).empty());
  CHECK(bodiesIn(other, doc) == imported);
  CHECK_FALSE(timed.ran("stepPart.read"));
  // Saved again, the part names the same texts.
  const Json again = Json::parse(call(other, "doc.save", {{"doc", doc}})["content"].get<std::string>());
  for (const auto& [key, value] : again["contents"].items()) {
    INFO(key);
    CHECK((entry["contents"].contains(key) || value.get<std::string>().starts_with("monge3d-facets ")));
  }
}

TEST_CASE("A part of an assembly file naming the stored form of another part reads its own STEP text", "[import][assembly]") {
  std::string saved;
  std::map<std::string, Json> imported;
  {
    const StepTextParts asBefore;
    Session session("test");
    const Json made = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", storedAssembly()}});
    imported = bodiesOf(session, made);
    saved = call(session, "doc.save", {{"doc", made["doc"]}})["content"].get<std::string>();
  }
  Json file = Json::parse(saved);
  std::vector<Json*> stored;
  for (Json& part : file["parts"]) {
    for (Json& feature : part["content"]["features"]) {
      stored.push_back(&feature);
    }
  }
  REQUIRE(stored.size() == 3);
  (*stored[1])["pooledShapes"] = (*stored[0])["pooledShapes"];

  Timed timed;
  Session session("test");
  const Json opened = call(session, "doc.load", {{"content", file.dump()}});
  REQUIRE(errorOf(opened).empty());
  CHECK(opened["problems"].empty());
  CHECK(timed.ran("shapes.refused"));
  CHECK(timed.ran("stepPart.read"));
  CHECK(bodiesOf(session, opened) == imported);
  // Saved again, each part has a stored form of its own.
  const Json again = Json::parse(call(session, "doc.save", {{"doc", opened["doc"]}})["content"].get<std::string>());
  std::set<std::string> keys;
  for (const Json& part : again["parts"]) {
    for (const Json& feature : part["content"]["features"]) {
      keys.insert(feature["pooledShapes"].get<std::string>());
    }
  }
  CHECK(keys.size() == 3);
}

namespace {

// The assembly of `storedAssembly` with plainer parts: an import of it under the sanitizers takes seconds,
// not a minute, and as many of these run at once as the machine has cores.
std::string facetedAssembly() {
  synth::Spec spec;
  spec.parts = 3;
  spec.occurrences = 2;
  spec.subassemblies = 1;
  spec.copies = 2;
  spec.detail = 4;
  spec.bodies = 2;
  return synth::assembly(spec).text;
}

// The occurrences an assembly draws of parts that have bodies, and the names of each such part.
struct Drawn {
  std::size_t occurrences = 0;
  std::map<std::string, Json> names;
  // The placement of each drawn occurrence, in the order of `assembly.state`.
  std::vector<Json> matrices;
  // The summed area of the bodies of each part.
  std::map<std::string, double> areas;
};

// The area of the triangles of `mesh`.
double meshArea(const kernel::Mesh& mesh) {
  double area = 0;
  for (std::size_t k = 0; k + 2 < mesh.indices.size(); k += 3) {
    std::array<std::array<double, 3>, 3> p{};
    for (std::size_t c = 0; c < 3; ++c) {
      for (std::size_t axis = 0; axis < 3; ++axis) {
        p[c][axis] = mesh.positions[(std::size_t{3} * mesh.indices[k + c]) + axis];
      }
    }
    const std::array<double, 3> u{p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]};
    const std::array<double, 3> v{p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]};
    const std::array<double, 3> n{u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]};
    area += std::sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) / 2;
  }
  return area;
}

Drawn drawnOf(Session& session, const Json& doc) {
  Drawn drawn;
  const Json assembly = call(session, "assembly.state", {{"doc", doc}});
  std::set<std::string> bodied;
  for (const Json& part : assembly["parts"]) {
    if (part["bodies"].get<int>() > 0) {
      bodied.insert(part["part"].get<std::string>());
      drawn.names[part["part"].get<std::string>()] = call(session, "doc.names", {{"doc", part["doc"]}});
      double area = 0;
      const Json state = call(session, "doc.state", {{"doc", part["doc"]}});
      for (const Json& body : state["bodies"]) {
        area += body["stats"]["area"].get<double>();
      }
      drawn.areas[part["part"].get<std::string>()] = area;
    }
  }
  for (const Json& occurrence : assembly["occurrences"]) {
    if (occurrence["visible"].get<bool>() && occurrence["referenceSet"] != "empty" && bodied.contains(occurrence["part"].get<std::string>())) {
      ++drawn.occurrences;
      drawn.matrices.push_back(occurrence["matrix"]);
    }
  }
  return drawn;
}

// The key of the facets each part of an assembly file names, by part identity.
std::map<std::string, std::string> facetsKeys(const Json& file) {
  std::map<std::string, std::string> keys;
  for (const Json& part : file["parts"]) {
    if (part["content"].contains("facets")) {
      keys[part["id"].get<std::string>()] = part["content"]["facets"]["key"].get<std::string>();
    }
  }
  return keys;
}

}  // namespace

TEST_CASE("A saved assembly carries the facets of its parts and the picture of its occurrences, read without building", "[import][assembly][facets]") {
  std::string saved;
  Drawn drawn;
  {
    Session session("test");
    const Json made = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", facetedAssembly()}});
    REQUIRE(errorOf(made).empty());
    saved = call(session, "doc.save", {{"doc", made["doc"]}})["content"].get<std::string>();
    drawn = drawnOf(session, made["doc"]);
  }
  const Json file = Json::parse(saved);
  const std::map<std::string, std::string> keys = facetsKeys(file);
  REQUIRE(keys.size() == drawn.names.size());
  REQUIRE(keys.size() == 3);
  for (const Json& part : file["parts"]) {
    const std::string identity = part["id"].get<std::string>();
    if (!keys.contains(identity)) {
      continue;
    }
    INFO(identity);
    const auto read = model::facets::read(file["contents"][keys.at(identity)].get<std::string>());
    REQUIRE(read.has_value());
    const model::facets::Read got = read.value_or(model::facets::Read{});
    CHECK(got.model == model::facets::modelKey(part["content"]));
    CHECK(model::facets::sameTolerance(got.tolerance, model::facets::componentTolerance));
    CHECK(got.names == drawn.names.at(identity));
    CHECK(got.mesh.indices.size() > std::size_t{90});
    CHECK(got.mesh.faceRanges.size() / 3 == got.names["faces"].size());
    // An edge without a polygon (a seam, a degenerate edge) is named but not drawn.
    CHECK(got.mesh.edgeRanges.size() / 3 <= got.names["edges"].size());
    CHECK(got.mesh.edgeRanges.size() > 0);
    // Facets of these bodies, not of others under the right key: a chord error of 0.08 mm on parts of
    // tens of millimetres loses well under 2 % of the area.
    CHECK_THAT(meshArea(got.mesh), WithinRel(drawn.areas.at(identity), 0.02));
  }

  Timed timed;
  Session other("test");
  const Json peek = call(other, "doc.facets", {{"content", saved}});
  REQUIRE(errorOf(peek).empty());
  CHECK_FALSE(timed.ran("document.load"));
  CHECK(peek["engine"] == model::facets::engine());
  for (const auto& [identity, key] : keys) {
    CHECK(peek["parts"][identity]["facets"] == key);
    CHECK(peek["texts"].contains(key));
  }
  REQUIRE(peek["picture"].is_string());
  const std::string pictureText = peek["texts"][peek["picture"].get<std::string>()].get<std::string>();
  REQUIRE(pictureText.starts_with("monge3d-picture 1\n"));
  const Json picture = Json::parse(pictureText.substr(pictureText.find('\n') + 1));
  CHECK(picture["occurrences"].size() == drawn.occurrences);
  for (std::size_t k = 0; k < std::min(drawn.matrices.size(), picture["occurrences"].size()); ++k) {
    INFO(k);
    CHECK(picture["occurrences"][k][1] == drawn.matrices[k]);
  }
  for (const Json& part : picture["parts"]) {
    CHECK(part["facets"] == keys.at(part["part"].get<std::string>()));
    CHECK(part["model"] == peek["parts"][part["part"].get<std::string>()]["model"]);
  }

  // Opened and saved again: the facets are taken from the file, the same text, not made again.
  timed.mark();
  const Json opened = call(other, "doc.load", {{"content", saved}});
  REQUIRE(errorOf(opened).empty());
  const Json again = Json::parse(call(other, "doc.save", {{"doc", opened["doc"]}})["content"].get<std::string>());
  CHECK_FALSE(timed.ran("facets.make"));
  CHECK_FALSE(timed.ran("facets.refused"));
  CHECK(facetsKeys(again) == keys);
  for (const auto& [identity, key] : keys) {
    CHECK(again["contents"][key] == file["contents"][key]);
  }
  CHECK(again["contents"].contains(peek["picture"].get<std::string>()));
}

TEST_CASE("Facets of another content, altered or cut are not used and are made again, and a file without facets opens", "[import][assembly][facets]") {
  std::string saved;
  {
    Session session("test");
    const Json made = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", facetedAssembly()}});
    REQUIRE(errorOf(made).empty());
    saved = call(session, "doc.save", {{"doc", made["doc"]}})["content"].get<std::string>();
  }
  Json file = Json::parse(saved);
  const std::map<std::string, std::string> keys = facetsKeys(file);
  REQUIRE_FALSE(keys.empty());
  std::size_t index = 0;
  while (!file["parts"][index]["content"].contains("facets")) {
    ++index;
  }
  const std::string identity = file["parts"][index]["id"].get<std::string>();
  auto& text = file["contents"][keys.at(identity)].get_ref<std::string&>();
  bool refused = true;

  SECTION("another content") {
    file["parts"][index]["content"]["features"][0]["layer"] = 7;
    refused = false;
  }
  SECTION("another engine") {
    const std::size_t from = text.find('\n') + 1;
    const std::size_t to = text.find('\n', from);
    Json header = Json::parse(text.substr(from, to - from));
    REQUIRE(header["engine"] == model::facets::engine());
    header["engine"] = "Open CASCADE 7.0.0, facets 1";
    text.replace(from, to - from, header.dump());
    CHECK_FALSE(model::facets::read(text).has_value());
  }
  SECTION("altered") {
    char& digit = text[text.size() - 8];
    digit = digit == 'A' ? 'B' : 'A';
    CHECK_FALSE(model::facets::read(text).has_value());
  }
  SECTION("cut") {
    text.resize(text.size() / 2);
    CHECK_FALSE(model::facets::read(text).has_value());
  }
  SECTION("written before facets") {
    for (Json& part : file["parts"]) {
      part["content"].erase("facets");
      part["content"].erase("picture");
    }
    for (auto entry = file["contents"].begin(); entry != file["contents"].end();) {
      const auto& value = entry.value().get_ref<const std::string&>();
      if (value.starts_with("monge3d-facets ") || value.starts_with("monge3d-picture ")) {
        entry = file["contents"].erase(entry);
      } else {
        ++entry;
      }
    }
    refused = false;
  }

  Timed timed;
  Session other("test");
  const Json peek = call(other, "doc.facets", {{"content", file.dump()}});
  REQUIRE(errorOf(peek).empty());
  // The page checks the fingerprint of the facets it is given; the engine checks what they were made for.
  if (!refused) {
    CHECK(peek["parts"][identity]["facets"].is_null());
  }
  const Json opened = call(other, "doc.load", {{"content", file.dump()}});
  REQUIRE(errorOf(opened).empty());
  CHECK(opened["problems"].empty());
  CHECK(timed.ran("facets.refused") == refused);
  const Json again = Json::parse(call(other, "doc.save", {{"doc", opened["doc"]}})["content"].get<std::string>());
  CHECK(timed.ran("facets.make"));
  const std::map<std::string, std::string> made = facetsKeys(again);
  REQUIRE(made.contains(identity));
  for (const Json& part : again["parts"]) {
    if (part["id"] == identity) {
      const auto read = model::facets::read(again["contents"][made.at(identity)].get<std::string>());
      REQUIRE(read.has_value());
      CHECK(read.value_or(model::facets::Read{}).model == model::facets::modelKey(part["content"]));
    }
  }
  CHECK(made.size() == keys.size());
}

TEST_CASE("Undo, redo and a session saved with its history keep the facets of each content", "[import][facets]") {
  const std::string text = severalBodies();
  const auto keyOf = [](Session& session, std::uint32_t doc) {
    const Json file = Json::parse(call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>());
    REQUIRE(file.contains("facets"));
    REQUIRE(model::facets::read(file["contents"][file["facets"]["key"].get<std::string>()].get<std::string>()).has_value());
    return file["facets"]["key"].get<std::string>();
  };
  Timed timed;
  Json saved;
  std::uint32_t doc = 0;
  std::string imported;
  std::string withBlock;
  {
    Session session("test");
    doc = newPart(session, "model1");
    REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "importedBody"}, {"params", {{"content", text}}}})).empty());
    imported = keyOf(session, doc);
    REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}}}})).empty());
    withBlock = keyOf(session, doc);
    CHECK(withBlock != imported);
    timed.mark();
    REQUIRE(errorOf(call(session, "doc.undo", {{"doc", doc}})).empty());
    CHECK(keyOf(session, doc) == imported);
    REQUIRE(errorOf(call(session, "doc.redo", {{"doc", doc}})).empty());
    CHECK(keyOf(session, doc) == withBlock);
    CHECK_FALSE(timed.ran("facets.make"));
    saved = call(session, "session.save", {{"history", true}});
  }
  timed.mark();
  Session other("test");
  REQUIRE(errorOf(call(other, "session.restore", saved)).empty());
  CHECK(keyOf(other, doc) == withBlock);
  REQUIRE(errorOf(call(other, "doc.undo", {{"doc", doc}})).empty());
  CHECK(keyOf(other, doc) == imported);
  CHECK_FALSE(timed.ran("facets.make"));
}

TEST_CASE("Automatic saves past their budget make the facets of the next parts, and write those parts again", "[facets]") {
  Session session("test");
  session.setAutosaveFacetSeconds(1e-9);
  std::vector<std::uint32_t> docs;
  for (int k = 0; k < 40; ++k) {
    docs.push_back(newPart(session, "part" + std::to_string(k)));
    REQUIRE(errorOf(call(session, "feature.add", {{"doc", docs.back()}, {"type", "block"}, {"params", {{"dx", 5.0 + k}, {"dy", 5.0}, {"dz", 5.0}}}})).empty());
  }
  const auto withFacets = [](const Json& saved, std::map<std::uint32_t, std::int64_t>& revisions) {
    std::size_t facetted = 0;
    for (const Json& entry : saved["documents"]) {
      if (entry.value("unchanged", false)) {
        continue;
      }
      revisions[entry["doc"].get<std::uint32_t>()] = entry["revision"].get<std::int64_t>();
      facetted += Json::parse(entry["content"].get<std::string>()).contains("facets") ? 1 : 0;
    }
    return facetted;
  };
  std::map<std::uint32_t, std::int64_t> revisions;
  const Json first = call(session, "session.save", {{"history", true}});
  CHECK(withFacets(first, revisions) == 8);
  CHECK(revisions.size() == 40);
  Json since = {{"instance", first["instance"]}, {"revisions", Json::object()}};
  for (const auto& [doc, revision] : revisions) {
    since["revisions"][std::to_string(doc)] = revision;
  }
  revisions.clear();
  const Json second = call(session, "session.save", {{"history", true}, {"since", since}});
  CHECK(withFacets(second, revisions) == 8);
  CHECK(revisions.size() == 8);
  session.setAutosaveFacetSeconds(0);
  revisions.clear();
  CHECK(withFacets(call(session, "session.save", {{"history", true}, {"since", since}}), revisions) == 24);
  CHECK(revisions.size() == 24);
  revisions.clear();
  CHECK(withFacets(call(session, "session.save", {{"history", true}, {"since", since}}), revisions) == 0);
  CHECK(revisions.empty());
}

TEST_CASE("A session saved for its part names only makes no facets", "[facets]") {
  Session session("test");
  const std::uint32_t doc = newPart(session, "model1");
  const Json block = call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}}}});
  REQUIRE(errorOf(block).empty());
  Timed timed;
  const Json names = call(session, "session.save", {{"history", false}, {"kept", false}});
  REQUIRE(names["documents"].size() == 1);
  CHECK_FALSE(timed.ran("facets.make"));
  CHECK_FALSE(Json::parse(names["documents"][0]["content"].get<std::string>()).contains("facets"));
  timed.mark();
  const Json autosave = call(session, "session.save", {{"history", true}});
  CHECK(timed.ran("facets.make"));
  const Json content = Json::parse(autosave["documents"][0]["content"].get<std::string>());
  REQUIRE(content.contains("facets"));
  // A dimension and an expression move the key as a feature added does.
  const auto modelOf = [&] { return Json::parse(call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>())["facets"]["model"]; };
  const Json first = modelOf();
  CHECK(first == content["facets"]["model"]);
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", doc}, {"id", block["id"]}, {"params", {{"dx", 6.0}, {"dy", 5.0}, {"dz", 5.0}}}})).empty());
  const Json wider = modelOf();
  CHECK(wider != first);
  REQUIRE(errorOf(call(session, "expression.add", {{"doc", doc}, {"name", "gap"}, {"formula", "4"}, {"unit", "length"}})).empty());
  const Json withGap = modelOf();
  CHECK(withGap != wider);
  REQUIRE(errorOf(call(session, "expression.update", {{"doc", doc}, {"name", "gap"}, {"formula", "6"}})).empty());
  CHECK(modelOf() != withGap);
  const auto read = model::facets::read(content["contents"][content["facets"]["key"].get<std::string>()].get<std::string>());
  REQUIRE(read.has_value());
  // A block of 5 mm: 12 triangles over 6 faces, an area of 150 mm2.
  CHECK(read.value_or(model::facets::Read{}).mesh.indices.size() == 36);
  CHECK(read.value_or(model::facets::Read{}).mesh.faceRanges.size() == 18);
  CHECK_THAT(meshArea(read.value_or(model::facets::Read{}).mesh), WithinAbs(150.0, 1e-6));
}

TEST_CASE("An assembly opened lightweight draws and counts its parts from their facets and builds a part only when its geometry is needed", "[import][assembly][facets][load]") {
  std::string saved;
  Drawn drawn;
  std::map<std::string, double> volumes;
  Json exactState;
  {
    Session session("test");
    const Json made = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", facetedAssembly()}});
    REQUIRE(errorOf(made).empty());
    saved = call(session, "doc.save", {{"doc", made["doc"]}})["content"].get<std::string>();
    drawn = drawnOf(session, made["doc"]);
    exactState = call(session, "assembly.state", {{"doc", made["doc"]}});
    for (const Json& part : exactState["parts"]) {
      if (part["bodies"].get<int>() == 0) {
        continue;
      }
      volumes[part["part"].get<std::string>()] = call(session, "doc.state", {{"doc", part["doc"]}})["stats"]["volume"].get<double>();
    }
  }
  const std::map<std::string, std::string> keys = facetsKeys(Json::parse(saved));
  REQUIRE(keys.size() == 3);

  // Below the automatic size, and when asked exact, every part is built as before.
  for (const Json& asked : {Json{{"content", saved}}, Json{{"content", saved}, {"load", "exact"}}}) {
    Session other("test");
    const Json opened = call(other, "doc.load", asked);
    REQUIRE(errorOf(opened).empty());
    CHECK(opened["lightweight"] == Json::array());
  }
  Session other("test");
  CHECK_THAT(errorOf(call(other, "doc.load", {{"content", saved}, {"load", "some"}})), ContainsSubstring("automatic"));

  Timed timed;
  const Json opened = call(other, "doc.load", {{"content", saved}, {"load", "lightweight"}});
  REQUIRE(errorOf(opened).empty());
  CHECK(opened["lightweight"].size() == 3);
  const Json state = call(other, "assembly.state", {{"doc", opened["doc"]}});
  std::map<std::string, std::uint32_t> docs;
  for (const Json& part : state["parts"]) {
    const std::string identity = part["part"].get<std::string>();
    INFO(identity);
    docs[identity] = part["doc"].get<std::uint32_t>();
    if (!keys.contains(identity)) {
      CHECK(part["loadState"] == "exact");
      continue;
    }
    CHECK(part["loadState"] == "lightweight");
    CHECK(part["bodies"].get<int>() > 0);
    CHECK(call(other, "doc.names", {{"doc", part["doc"]}}) == drawn.names.at(identity));
  }
  // The counts that give each occurrence its ids are those of the exact bodies.
  REQUIRE(state["occurrences"].size() == exactState["occurrences"].size());
  for (std::size_t k = 0; k < state["occurrences"].size(); ++k) {
    INFO(k);
    for (const char* member : {"faceCount", "edgeCount", "vertexCount", "faceBase", "edgeBase", "bodies", "matrix"}) {
      CHECK(state["occurrences"][k][member] == exactState["occurrences"][k][member]);
    }
  }
  // An automatic save with its history neither builds nor meshes, and keeps the facets.
  const Json session = call(other, "session.save", {{"history", true}});
  REQUIRE(errorOf(session).empty());
  CHECK(facetsKeys(Json::parse(call(other, "doc.save", {{"doc", opened["doc"]}})["content"].get<std::string>())) == keys);
  CHECK_FALSE(timed.ran("feature.importedBody"));
  CHECK_FALSE(timed.ran("shapes.read"));
  CHECK_FALSE(timed.ran("facets.make"));

  // Making a component the work part builds its part, and only it.
  const Json work = *std::ranges::find_if(state["occurrences"], [&](const Json& occurrence) { return keys.contains(occurrence["part"].get<std::string>()); });
  const std::string workPart = work["part"].get<std::string>();
  REQUIRE(errorOf(call(other, "assembly.setWorkPart", {{"doc", opened["doc"]}, {"occurrence", work["path"]}})).empty());
  CHECK(timed.ran("feature.importedBody"));
  std::map<std::string, std::string> loadStates;
  const Json worked = call(other, "assembly.state", {{"doc", opened["doc"]}});
  for (const Json& part : worked["parts"]) {
    if (!keys.contains(part["part"].get<std::string>())) {
      continue;
    }
    loadStates[part["part"].get<std::string>()] = part["loadState"].get<std::string>();
  }
  CHECK(loadStates.at(workPart) == "exact");
  CHECK(std::ranges::count(loadStates | std::views::values, std::string("lightweight")) == 2);

  // The work part cannot be shown lightweight; another part goes exact on demand, with the volume of its bodies, and back.
  const Json refused = call(other, "doc.loadState", {{"docs", {docs.at(workPart)}}, {"state", "lightweight"}});
  REQUIRE(refused["refused"].size() == 1);
  CHECK_THAT(refused["refused"][0]["message"].get<std::string>(), ContainsSubstring("work part"));
  const auto another = std::ranges::find_if(docs, [&](const auto& entry) { return entry.first != workPart && loadStates.contains(entry.first) && loadStates.at(entry.first) == "lightweight"; });
  REQUIRE(another != docs.end());
  CHECK(call(other, "doc.loadState", {{"docs", {another->second}}, {"state", "exact"}})["lightweight"].size() == 1);
  CHECK_THAT(call(other, "doc.state", {{"doc", another->second}})["stats"]["volume"].get<double>(), WithinRel(volumes.at(another->first), 1e-9));
  const Json back = call(other, "doc.loadState", {{"docs", {another->second}}, {"state", "lightweight"}});
  CHECK(back["refused"] == Json::array());
  CHECK(back["lightweight"].size() == 2);
  // Any reading of the geometry of a lightweight part, here its state, builds it.
  CHECK_THAT(call(other, "doc.state", {{"doc", another->second}})["stats"]["volume"].get<double>(), WithinRel(volumes.at(another->first), 1e-9));
  CHECK(call(other, "doc.loadState", {{"docs", Json::array()}, {"state", "exact"}})["lightweight"].size() == 1);
  CHECK_THAT(errorOf(call(other, "doc.loadState", {{"docs", Json::array()}, {"state", "partial"}})), ContainsSubstring("exact"));

  // Measuring a face of a lightweight component builds its part, the last one lightweight.
  const auto third = std::ranges::find_if(state["occurrences"], [&](const Json& occurrence) {
    return keys.contains(occurrence["part"].get<std::string>()) && occurrence["part"] != workPart && occurrence["part"] != another->first;
  });
  REQUIRE(third != state["occurrences"].end());
  const Json area = call(other, "measure.area", {{"doc", opened["doc"]}, {"entity", {{"occurrence", (*third)["path"]}, {"ref", {{"type", "face"}, {"id", 1}}}}}});
  REQUIRE(errorOf(area).empty());
  CHECK(area["area"].get<double>() > 0.0);
  CHECK(call(other, "doc.loadState", {{"docs", Json::array()}, {"state", "exact"}})["lightweight"] == Json::array());

  // A session restored lightweight keeps its parts so and builds the part of the work part.
  Session restored("test");
  Json archive = call(other, "session.save", {{"history", true}});
  REQUIRE(archive["workParts"].size() == 1);
  archive["load"] = "lightweight";
  REQUIRE(errorOf(call(restored, "session.restore", archive)).empty());
  std::size_t light = 0;
  const Json back3 = call(restored, "assembly.state", {{"doc", opened["doc"]}});
  for (const Json& part : back3["parts"]) {
    INFO(part["part"]);
    light += part["loadState"] == "lightweight" ? 1 : 0;
    if (part["part"] == workPart) {
      CHECK(part["loadState"] == "exact");
    }
  }
  CHECK(light == 2);
}

TEST_CASE("The parts of a work folder open lightweight from their own files and an unchanged one is not written again", "[import][assembly][files][load]") {
  Json saved;
  std::map<std::string, Json> exactStats;
  {
    Session session("test");
    const Json made = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", facetedAssembly()}});
    REQUIRE(errorOf(made).empty());
    const Json madeState = call(session, "assembly.state", {{"doc", made["doc"]}});
    for (const Json& part : madeState["parts"]) {
      if (part["bodies"].get<int>() > 0) {
        exactStats[part["part"].get<std::string>()] = call(session, "doc.state", {{"doc", part["doc"]}})["stats"];
      }
    }
    saved = call(session, "doc.saveFiles", {{"doc", made["doc"]}});
  }
  REQUIRE(exactStats.size() == 3);
  Json given = Json::object();
  Json known = Json::object();
  for (const Json& file : saved["files"]) {
    known[file["part"].get<std::string>()] = file["key"];
    if (file != saved["files"][0]) {
      given[file["part"].get<std::string>()] = {{"content", file["content"]}, {"path", file["file"]}};
    }
  }
  const Json root = saved["files"][0];

  // Three parts are below the automatic size.
  {
    Session session("test");
    const Json opened = call(session, "doc.load", {{"content", root["content"]}, {"path", root["file"]}, {"files", given}});
    REQUIRE(errorOf(opened).empty());
    CHECK(opened["lightweight"] == Json::array());
  }

  // A part missing from the folder stays a stand-in, neither lightweight nor exact.
  {
    Session session("test");
    Json fewer = given;
    std::string absent;
    for (auto file = fewer.begin(); absent.empty() && file != fewer.end(); ++file) {
      absent = exactStats.contains(file.key()) ? file.key() : std::string();
    }
    REQUIRE_FALSE(absent.empty());
    fewer.erase(absent);
    const Json opened = call(session, "doc.load", {{"content", root["content"]}, {"path", root["file"]}, {"files", fewer}, {"load", "lightweight"}});
    REQUIRE(errorOf(opened).empty());
    CHECK(opened["lightweight"].size() == 2);
    REQUIRE(opened["unresolved"].size() == 1);
    CHECK(opened["unresolved"][0]["part"] == absent);
    const Json fewerState = call(session, "assembly.state", {{"doc", opened["doc"]}});
    for (const Json& part : fewerState["parts"]) {
      CHECK(part["part"] != absent);
    }
  }

  Timed timed;
  Session session("test");
  const Json opened = call(session, "doc.load", {{"content", root["content"]}, {"path", root["file"]}, {"files", given}, {"load", "lightweight"}});
  REQUIRE(errorOf(opened).empty());
  CHECK(opened["rejected"] == Json::array());
  CHECK(opened["lightweight"].size() == 3);
  std::map<std::string, std::uint32_t> docs;
  const Json openedState = call(session, "assembly.state", {{"doc", opened["doc"]}});
  for (const Json& part : openedState["parts"]) {
    const std::string identity = part["part"].get<std::string>();
    CHECK(part["loadState"] == (exactStats.contains(identity) ? "lightweight" : "exact"));
    docs[identity] = part["doc"].get<std::uint32_t>();
  }

  // Saved as read: nothing built, meshed or written again.
  const Json again = call(session, "doc.saveFiles", {{"doc", opened["doc"]}, {"known", known}});
  REQUIRE(errorOf(again).empty());
  REQUIRE(again["files"].size() == saved["files"].size());
  for (const Json& file : again["files"]) {
    INFO(file["name"]);
    CHECK(file["changed"] == false);
    CHECK(file["key"] == known[file["part"].get<std::string>()]);
  }
  CHECK_FALSE(timed.ran("feature.importedBody"));
  CHECK_FALSE(timed.ran("shapes.read"));
  CHECK_FALSE(timed.ran("facets.make"));

  // Built on demand from its own file, with the faces, edges and volume of the exact part; still not written again.
  const auto [identity, doc] = *std::ranges::find_if(docs, [&](const auto& entry) { return exactStats.contains(entry.first); });
  CHECK(call(session, "doc.loadState", {{"docs", {doc}}, {"state", "exact"}})["lightweight"].size() == 2);
  const Json stats = call(session, "doc.state", {{"doc", doc}})["stats"];
  CHECK(stats["faces"] == exactStats.at(identity)["faces"]);
  CHECK(stats["edges"] == exactStats.at(identity)["edges"]);
  CHECK_THAT(stats["volume"].get<double>(), WithinRel(exactStats.at(identity)["volume"].get<double>(), 1e-9));
  CHECK(timed.ran("feature.importedBody"));
  const Json builtFiles = call(session, "doc.saveFiles", {{"doc", opened["doc"]}, {"known", known}});
  for (const Json& file : builtFiles["files"]) {
    INFO(file["name"]);
    CHECK(file["changed"] == false);
  }

  // A restarted engine knows no box from the files that showed the parts: each takes the exact box its facets carry.
  for (const auto& [part, file] : given.items()) {
    if (exactStats.contains(part)) {
      const Json content = Json::parse(file["content"].get<std::string>());
      const auto read = model::facets::read(content["contents"][content["facets"]["key"].get<std::string>()].get<std::string>());
      REQUIRE(read.has_value());
      CHECK(read.value_or(model::facets::Read{}).box.has_value());
    }
  }
  Json archive = call(session, "session.save", {{"history", true}});
  archive["load"] = "lightweight";
  Session restarted("test");
  REQUIRE(errorOf(call(restarted, "session.restore", archive)).empty());
  Json paths = Json::object();
  for (const Json& file : saved["files"]) {
    paths[file["part"].get<std::string>()] = file["file"];
  }
  std::size_t light = 0;
  const Json restartedState = call(restarted, "assembly.state", {{"doc", opened["doc"]}});
  for (const Json& part : restartedState["parts"]) {
    light += part["loadState"] == "lightweight" ? 1 : 0;
  }
  CHECK(light == 3);
  const Json restartedFiles = call(restarted, "doc.saveFiles", {{"doc", opened["doc"]}, {"known", known}, {"paths", paths}});
  REQUIRE(errorOf(restartedFiles).empty());
  for (const Json& file : restartedFiles["files"]) {
    INFO(file["name"]);
    CHECK(file["changed"] == false);
  }
}

TEST_CASE("Each part file of an imported assembly carries its own STEP text, stored binary form and facets, and opens from them", "[import][assembly][files]") {
  std::map<std::string, Json> imported;
  Json saved;
  {
    const StepTextParts asBefore;
    Session session("test");
    const Json made = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", storedAssembly(1)}});
    REQUIRE(errorOf(made).empty());
    imported = bodiesOf(session, made);
    saved = call(session, "doc.saveFiles", {{"doc", made["doc"]}});
  }
  std::size_t stored = 0;
  std::size_t faceted = 0;
  std::map<std::string, int> holders;
  Json given = Json::object();
  for (const Json& file : saved["files"]) {
    INFO(file["name"]);
    const Json content = Json::parse(file["content"].get<std::string>());
    for (const Json& feature : content["features"]) {
      if (!feature.contains("pooledContent")) {
        continue;
      }
      CHECK(content["contents"].contains(feature["pooledContent"].get<std::string>()));
      REQUIRE(feature.contains("pooledShapes"));
      CHECK(content["contents"][feature["pooledShapes"].get<std::string>()].get<std::string>().starts_with("monge3d-shapes "));
      ++stored;
    }
    if (content.contains("facets")) {
      CHECK(content["contents"].contains(content["facets"]["key"].get<std::string>()));
      ++faceted;
    }
    // A text is in the file of the part that names it, and in no other.
    const Json texts = content.value("contents", Json::object());
    for (auto text = texts.begin(); text != texts.end(); ++text) {
      ++holders[text.key()];
    }
    if (file != saved["files"][0]) {
      given[file["part"].get<std::string>()] = {{"content", file["content"]}, {"path", file["file"]}};
    }
  }
  CHECK(stored == 3);
  CHECK(faceted == 3);
  CHECK(std::all_of(holders.begin(), holders.end(), [](const auto& held) { return held.second == 1; }));

  Timed timed;
  Session session("test");
  const Json root = saved["files"][0];
  const Json opened = call(session, "doc.load", {{"content", root["content"]}, {"path", root["file"]}, {"files", given}});
  REQUIRE(errorOf(opened).empty());
  CHECK(opened["unresolved"] == Json::array());
  CHECK(opened["rejected"] == Json::array());
  CHECK(timed.ran("shapes.read"));
  CHECK_FALSE(timed.ran("stepPart.read"));
  CHECK(bodiesOf(session, opened) == imported);
}

TEST_CASE("Showing an imported part lightweight lets go of its file as read, and the replay gives the same bodies", "[import][facets][load]") {
  model::Document part;
  part.add("importedBody", {{"content", severalBodies()}});
  const Json before = part.state()["stats"];
  CHECK(part.heldSources() > 0);
  const std::string model = part.modelKey();
  part.setFacets(model, model::facets::write(kernel::Mesh{}, Json::object(), model, model::facets::componentTolerance));
  const Json exactFile = Json::parse(part.save());
  REQUIRE(part.makeLightweight());
  CHECK(part.heldSources() == 0);
  // Saved lightweight, the part keeps the stored form and measures of its import.
  CHECK(Json::parse(part.save()) == exactFile);
  const Json after = part.state()["stats"];
  CHECK_FALSE(part.lightweight());
  CHECK(after["faces"] == before["faces"]);
  CHECK(after["edges"] == before["edges"]);
  CHECK_THAT(after["volume"].get<double>(), WithinRel(before["volume"].get<double>(), 1e-9));
  CHECK(Json::parse(part.save()) == exactFile);
}

namespace {

struct Reported {
  std::vector<std::uint32_t> requests;
  std::vector<Json> reports;
  // The stages in the order they came, each once for each run of it.
  std::vector<std::string> stages() const {
    std::vector<std::string> runs;
    for (const Json& report : reports) {
      if (runs.empty() || runs.back() != report["stage"].get<std::string>()) {
        runs.push_back(report["stage"].get<std::string>());
      }
    }
    return runs;
  }
};

void listen(Session& session, Reported& into, std::chrono::milliseconds interval) {
  session.onProgress(
      [&into](const std::vector<std::byte>& frame) {
        protocol::Reader in(frame);
        into.requests.push_back(in.u32());
        CHECK(in.u16() == static_cast<std::uint16_t>(protocol::Status::Progress));
        CHECK(in.u16() == 0);
        into.reports.push_back(Json::parse(in.string()));
      },
      interval);
}

}  // namespace

TEST_CASE("Opening and importing an assembly report their stages before the response, counted where they can be",
          "[import][assembly][progress]") {
  Session session("test");
  Reported reported;
  listen(session, reported, std::chrono::milliseconds(0));
  const auto into = newPart(session, "model1");
  // A call that does not open reports nothing.
  CHECK(reported.reports.empty());

  const Json imported = call(session, "doc.importStep", {{"doc", into}, {"content", storedAssembly()}, {"name", "file"}});
  REQUIRE(errorOf(imported).empty());
  CHECK(reported.stages() == std::vector<std::string>{"reading", "transferring", "building", "assembling", "measuring"});
  CHECK(std::all_of(reported.requests.begin(), reported.requests.end(), [](std::uint32_t id) { return id == 1; }));
  std::size_t lastPercent = 0;
  std::size_t built = 0;
  for (const Json& report : reported.reports) {
    if (report["stage"] == "transferring") {
      CHECK(report["total"] == 100);
      CHECK(report["done"].get<std::size_t>() >= lastPercent);
      CHECK(report["done"].get<std::size_t>() <= 100);
      lastPercent = report["done"].get<std::size_t>();
    } else if (report["stage"] == "building") {
      // Each product once, counted from none done.
      CHECK(report["done"] == built);
      ++built;
      CHECK(report["total"] == imported["documents"].size());
    } else {
      CHECK(report["total"] == 0);
    }
  }
  CHECK(built == imported["documents"].size());

  // Meshing the parts of the assembly in one request is a stage of its own, not counted: the parts are meshed together.
  reported = {};
  protocol::Writer parts;
  parts.u32(static_cast<std::uint32_t>(imported["documents"].size()));
  for (const Json& doc : imported["documents"]) {
    parts.u32(doc.get<std::uint32_t>());
  }
  parts.f64(0.5);
  parts.f64(0.0);
  parts.f64(0.5);
  std::uint16_t status = 1;
  exchange(session, std::move(parts), protocol::Opcode::TessellateParts, status);
  CHECK(status == 0);
  REQUIRE(reported.reports.size() == 1);
  CHECK(reported.reports.front() == Json{{"stage", "meshing"}, {"done", 0}, {"total", 0}});

  const std::string saved = call(session, "doc.save", {{"doc", imported["doc"]}})["content"].get<std::string>();
  Session again("test");
  Reported reopened;
  listen(again, reopened, std::chrono::milliseconds(0));
  const Json opened = call(again, "doc.load", {{"content", saved}});
  REQUIRE(errorOf(opened).empty());
  CHECK(reopened.stages() == std::vector<std::string>{"building", "assembling", "measuring"});
  CHECK(reopened.reports.front()["total"] == opened["documents"].size());
}

TEST_CASE("Within a stage, progress is sent at most once per interval", "[import][assembly][progress]") {
  Session session("test");
  Reported reported;
  listen(session, reported, std::chrono::hours(1));
  const Json imported = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", storedAssembly()}, {"name", "file"}});
  REQUIRE(errorOf(imported).empty());
  // One report for each stage: its first.
  CHECK(reported.reports.size() == reported.stages().size());
  CHECK(reported.stages() == std::vector<std::string>{"reading", "transferring", "building", "assembling", "measuring"});
}

namespace {

const Quantity_ColorRGBA blue(Quantity_Color(0, 0, 1, Quantity_TOC_RGB), 1.0F);
const Quantity_ColorRGBA red(Quantity_Color(1, 0, 0, Quantity_TOC_RGB), 1.0F);

// A plate 10 x 20 x 5, blue, whose face of rank `redFace` is red; the file only (a part, no assembly).
std::string bluePlateWithRedFace(int redFace, float solidOpacity = 1.0F) {
  Handle(TDocStd_Document) document = newDocument();
  const Handle(XCAFDoc_ShapeTool) shapes = XCAFDoc_DocumentTool::ShapeTool(document->Main());
  const Handle(XCAFDoc_ColorTool) colours = XCAFDoc_DocumentTool::ColorTool(document->Main());
  const TopoDS_Shape plate = BRepPrimAPI_MakeBox(10, 20, 5).Shape();
  const TDF_Label label = shapes->AddShape(plate, Standard_False);
  TDataStd_Name::Set(label, "plate");
  colours->SetColor(label, Quantity_ColorRGBA(Quantity_Color(0, 0, 1, Quantity_TOC_RGB), solidOpacity), XCAFDoc_ColorSurf);
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(plate, TopAbs_FACE, faces);
  colours->SetColor(shapes->AddSubShape(label, faces(redFace)), red, XCAFDoc_ColorSurf);
  std::string text = written(document);
  XCAFApp_Application::GetApplication()->Close(document);
  return text;
}

}  // namespace

TEST_CASE("The colours of a STEP part are read per solid and per face", "[import][colour]") {
  const std::string text = bluePlateWithRedFace(3);
  // A colour the writer has a name for, as blue and red, is written by that name rather than as RGB values.
  REQUIRE(text.find("DRAUGHTING_PRE_DEFINED_COLOUR") != std::string::npos);
  std::string why;
  const std::optional<kernel::StepAssembly> found = kernel::readStepAssembly(text, why);
  REQUIRE(found.has_value());
  const kernel::StepAssembly& read = held(found);
  CHECK(read.single);
  REQUIRE(read.products.size() == 1);
  const kernel::StepProduct& part = read.products.front();
  REQUIRE(part.colours.size() == 1);
  REQUIRE(part.colours[0].has_value());
  CHECK_THAT(held(part.colours[0]).colour[2], WithinAbs(1.0, 1e-6));
  CHECK_THAT(held(part.colours[0]).colour[0], WithinAbs(0.0, 1e-6));
  CHECK_THAT(held(part.colours[0]).alpha, WithinAbs(1.0, 1e-6));
  REQUIRE(part.faceCounts == std::vector<std::size_t>{6});
  REQUIRE(part.faceColours.size() == 1);
  REQUIRE(part.faceColours[0].size() == 1);
  CHECK_THAT(part.faceColours[0].begin()->second.colour[0], WithinAbs(1.0, 1e-6));
}

TEST_CASE("A coloured STEP part opens as a body with a red face, and keeps both through a save and a reopening", "[import][colour]") {
  const std::string text = bluePlateWithRedFace(3, 0.5F);
  const auto bodyOf = [](Session& session, std::uint32_t doc) {
    const Json state = call(session, "doc.state", {{"doc", doc}});
    REQUIRE(state["bodies"].size() == 1);
    return state["bodies"][0];
  };
  const auto check = [](const Json& body) {
    CHECK(body["attributes"]["color"] == Json::array({0.0, 0.0, 1.0}));
    CHECK_THAT(body["attributes"]["translucency"].get<double>(), WithinAbs(50.0, 1.0));
    CHECK(body["stats"]["faces"] == 6);
    REQUIRE(body["visual"]["faces"].size() == 1);
    const Json& face = body["visual"]["faces"][0];
    CHECK(face["material"]["color"] == Json::array({1.0, 0.0, 0.0}));
    CHECK_THAT(face["material"]["transmission"].get<double>(), WithinAbs(0.0, 1e-6));
    CHECK(face["id"] == 3);
  };
  std::string saved;
  {
    Session session("test");
    const auto doc = newPart(session, "model1");
    const Json imported = call(session, "doc.importStep", {{"doc", doc}, {"content", text}});
    REQUIRE(errorOf(imported).empty());
    CHECK(imported["assembly"] == false);
    check(bodyOf(session, doc));
    // What the page asks of a part that is not built.
    const Json looks = call(session, "doc.looks", {{"doc", doc}});
    REQUIRE(looks["bodies"].size() == 1);
    CHECK(looks["bodies"][0]["attributes"]["color"] == Json::array({0.0, 0.0, 1.0}));
    CHECK(looks["bodies"][0]["visual"]["faces"].size() == 1);
    saved = call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>();
  }
  Session reopened("test");
  const Json opened = call(reopened, "doc.load", {{"content", saved}});
  REQUIRE(errorOf(opened).empty());
  check(bodyOf(reopened, opened["doc"].get<std::uint32_t>()));
}

TEST_CASE("A coloured STEP part imported into a work part that holds a block keeps its colours", "[import][colour]") {
  Session session("test");
  const auto doc = newPart(session, "model1");
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}}}})).empty());
  const Json imported = call(session, "doc.importStep", {{"doc", doc}, {"content", bluePlateWithRedFace(3)}, {"bodies", true}});
  REQUIRE(errorOf(imported).empty());
  CHECK(imported["assembly"] == false);
  CHECK(call(session, "session.save", {{"kept", false}})["documents"].size() == 1);
  const Json state = call(session, "doc.state", {{"doc", doc}});
  REQUIRE(state["bodies"].size() == 2);
  int coloured = 0;
  for (const Json& body : state["bodies"]) {
    CHECK(body["stats"]["valid"] == true);
    CHECK(body["stats"]["faces"] == 6);
    CHECK(body["stats"]["edges"] == 12);
    if (body["attributes"].contains("color")) {
      ++coloured;
      CHECK_THAT(call(session, "measure.body", {{"doc", doc}, {"body", body["name"]}})["volume"].get<double>(), WithinAbs(1000.0, 1e-6));
      CHECK(body["attributes"]["color"] == Json::array({0.0, 0.0, 1.0}));
      REQUIRE(body["visual"]["faces"].size() == 1);
      CHECK(body["visual"]["faces"][0]["material"]["color"] == Json::array({1.0, 0.0, 0.0}));
      // Faces are counted across the part, after the six of the block.
      CHECK(body["visual"]["faces"][0]["id"] == 6 + 3);
    }
  }
  CHECK(coloured == 1);
}

TEST_CASE("The colours of a STEP assembly reach its parts and its occurrences, and a lightweight part shows them unbuilt", "[import][colour][load]") {
  Handle(TDocStd_Document) document = newDocument();
  const Handle(XCAFDoc_ShapeTool) shapes = XCAFDoc_DocumentTool::ShapeTool(document->Main());
  const Handle(XCAFDoc_ColorTool) colours = XCAFDoc_DocumentTool::ColorTool(document->Main());
  const TopoDS_Shape plate = BRepPrimAPI_MakeBox(10, 20, 5).Shape();
  const TDF_Label part = shapes->AddShape(plate, Standard_False);
  TDataStd_Name::Set(part, "plate");
  colours->SetColor(part, blue, XCAFDoc_ColorSurf);
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(plate, TopAbs_FACE, faces);
  colours->SetColor(shapes->AddSubShape(part, faces(2)), red, XCAFDoc_ColorSurf);
  const TDF_Label top = shapes->NewShape();
  TDataStd_Name::Set(top, "top");
  shapes->AddComponent(top, part, placed(0, 0, 0));
  const TDF_Label second = shapes->AddComponent(top, part, placed(30, 0, 0));
  colours->SetColor(second, Quantity_ColorRGBA(Quantity_Color(0, 1, 0, Quantity_TOC_RGB), 0.6F), XCAFDoc_ColorSurf);
  shapes->UpdateAssemblies();
  const std::string text = written(document);
  XCAFApp_Application::GetApplication()->Close(document);

  std::string why;
  const std::optional<kernel::StepAssembly> found = kernel::readStepAssembly(text, why);
  REQUIRE(found.has_value());
  const kernel::StepAssembly& read = held(found);
  CHECK_FALSE(read.single);
  const kernel::StepProduct& root = read.products.front();
  REQUIRE(root.components.size() == 2);
  CHECK_FALSE(root.components[0].colour.has_value());
  REQUIRE(root.components[1].colour.has_value());
  CHECK_THAT(held(root.components[1].colour).colour[1], WithinAbs(1.0, 1e-6));
  CHECK_THAT(held(root.components[1].colour).alpha, WithinAbs(0.6, 1e-2));

  std::string saved;
  {
    Session session("test");
    const Json imported = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", text}});
    REQUIRE(errorOf(imported).empty());
    const Json state = call(session, "assembly.state", {{"doc", imported["doc"]}});
    CHECK_FALSE(state["components"][0].contains("color"));
    CHECK(state["components"][1]["color"] == Json::array({0.0, 1.0, 0.0}));
    CHECK_THAT(state["components"][1]["translucency"].get<double>(), WithinAbs(40.0, 1.0));
    saved = call(session, "doc.save", {{"doc", imported["doc"]}})["content"].get<std::string>();
  }
  Session session("test");
  const Json opened = call(session, "doc.load", {{"content", saved}, {"load", "lightweight"}});
  REQUIRE(errorOf(opened).empty());
  const Json state = call(session, "assembly.state", {{"doc", opened["doc"]}});
  CHECK(state["components"][1]["color"] == Json::array({0.0, 1.0, 0.0}));
  const Json looks = call(session, "doc.looks", {{"doc", docNamed(state, "plate")}});
  REQUIRE(looks["bodies"].size() == 1);
  CHECK(looks["bodies"][0]["attributes"]["color"] == Json::array({0.0, 0.0, 1.0}));
  REQUIRE(looks["bodies"][0]["visual"]["faces"].size() == 1);
  CHECK(looks["bodies"][0]["visual"]["faces"][0]["id"] == 2);
  CHECK(looks["bodies"][0]["visual"]["faces"][0]["material"]["color"] == Json::array({1.0, 0.0, 0.0}));
  for (const Json& each : state["parts"]) {
    if (each["name"] == "plate") {
      CHECK(each["loadState"] == "lightweight");
    }
  }
}

TEST_CASE("A colour given to an occurrence in a nested context reaches that occurrence only", "[import][colour]") {
  Handle(TDocStd_Document) document = newDocument();
  const Handle(XCAFDoc_ShapeTool) shapes = XCAFDoc_DocumentTool::ShapeTool(document->Main());
  const Handle(XCAFDoc_ColorTool) colours = XCAFDoc_DocumentTool::ColorTool(document->Main());
  const TDF_Label part = shapes->AddShape(BRepPrimAPI_MakeBox(10, 20, 5).Shape(), Standard_False);
  TDataStd_Name::Set(part, "plate");
  colours->SetColor(part, Quantity_Color(1, 0, 0, Quantity_TOC_RGB), XCAFDoc_ColorSurf);
  const TDF_Label sub = shapes->NewShape();
  TDataStd_Name::Set(sub, "sub");
  shapes->AddComponent(sub, part, placed(0, 0, 0));
  shapes->AddComponent(sub, part, placed(30, 0, 0));
  const TDF_Label top = shapes->NewShape();
  TDataStd_Name::Set(top, "top");
  shapes->AddComponent(top, sub, placed(0, 50, 0));
  shapes->UpdateAssemblies();
  TopoDS_Iterator inSub(XCAFDoc_ShapeTool::GetShape(top));
  REQUIRE(inSub.More());
  TopoDS_Iterator inPart(inSub.Value());
  REQUIRE(inPart.More());
  inPart.Next();
  REQUIRE(inPart.More());
  REQUIRE(colours->SetInstanceColor(inPart.Value(), XCAFDoc_ColorSurf, Quantity_Color(0, 1, 0, Quantity_TOC_RGB)));
  const std::string text = written(document);
  // The occurrences in a context hold each other, which only forgetting their attributes lets go.
  kernel::detail::closeXcaf(document);
  CHECK(text.find("SPECIFIED_HIGHER_USAGE_OCCURRENCE") != std::string::npos);

  std::string why;
  const std::optional<kernel::StepAssembly> found = kernel::readStepAssembly(text, why);
  REQUIRE(found.has_value());
  const kernel::StepAssembly& read = held(found);
  std::size_t coloured = 0;
  std::size_t occurrences = 0;
  for (const kernel::StepProduct& product : read.products) {
    if (product.name == "plate") {
      REQUIRE_FALSE(product.colours.empty());
      CHECK_THAT(held(product.colours.front()).colour[0], WithinAbs(1.0, 1e-6));
    }
    for (const auto& component : product.components) {
      ++occurrences;
      if (component.colour) {
        ++coloured;
        CHECK_THAT(held(component.colour).colour[1], WithinAbs(1.0, 1e-6));
        CHECK_THAT(held(component.colour).colour[0], WithinAbs(0.0, 1e-6));
        CHECK_THAT(component.matrix[12], WithinAbs(30.0, 1e-9));
      }
    }
  }
  CHECK(occurrences == 3);
  CHECK(coloured == 1);
}

TEST_CASE("Colours are written back when bodies are exported to STEP", "[import][colour][export]") {
  const kernel::StepImport imported = kernel::importStep(bluePlateWithRedFace(3), "imported:1");
  REQUIRE(imported.solids.size() == 1);
  const std::vector<const kernel::Solid*> solids{&imported.solids.front()};
  kernel::StepBodyLook look;
  look.body = std::array<double, 4>{0.0, 0.0, 1.0, 1.0};
  look.faces[3] = std::array<double, 4>{1.0, 0.0, 0.0, 1.0};
  const std::vector<kernel::StepBodyLook> looks{look};
  const std::string text = kernel::exportStep(solids, "mm", looks);
  std::string why;
  const std::optional<kernel::StepAssembly> found = kernel::readStepAssembly(text, why);
  REQUIRE(found.has_value());
  const kernel::StepAssembly& read = held(found);
  const kernel::StepProduct& part = read.products.front();
  REQUIRE(part.colours.size() == 1);
  REQUIRE(part.colours[0].has_value());
  CHECK_THAT(held(part.colours[0]).colour[2], WithinAbs(1.0, 1e-6));
  REQUIRE(part.faceColours[0].size() == 1);
  CHECK_THAT(part.faceColours[0].begin()->second.colour[0], WithinAbs(1.0, 1e-6));
}

namespace {

const Quantity_ColorRGBA green(Quantity_Color(0, 1, 0, Quantity_TOC_RGB), 1.0F);

// The text of an XCAF document made by `fill`, closed once written.
std::string writtenWith(const std::function<void(const Handle(XCAFDoc_ShapeTool)&, const Handle(XCAFDoc_ColorTool)&)>& fill) {
  Handle(TDocStd_Document) document = newDocument();
  fill(XCAFDoc_DocumentTool::ShapeTool(document->Main()), XCAFDoc_DocumentTool::ColorTool(document->Main()));
  std::string text = written(document);
  XCAFApp_Application::GetApplication()->Close(document);
  return text;
}

// A block 20 x 20 x 10 with a boss of radius 3 and height 5 on its top, in the middle.
TopoDS_Shape bossedBlock() {
  return BRepAlgoAPI_Fuse(BRepPrimAPI_MakeBox(20, 20, 10).Shape(), BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(10, 10, 10), gp_Dir(0, 0, 1)), 3, 5).Shape()).Shape();
}

double faceArea(Session& session, std::uint32_t doc, std::uint32_t face) {
  return call(session, "measure.area", {{"doc", doc}, {"entity", {{"type", "face"}, {"id", face}}}})["area"].get<double>();
}

}  // namespace

TEST_CASE("The colour of the side of a boss is kept on that face, through an undo, a save and a reading of the text in a new session",
          "[import][colour]") {
  const std::string text = writtenWith([](const auto& shapes, const auto& colours) {
    const TopoDS_Shape block = bossedBlock();
    const TDF_Label label = shapes->AddShape(block, Standard_False);
    for (TopExp_Explorer face(block, TopAbs_FACE); face.More(); face.Next()) {
      if (BRepAdaptor_Surface(TopoDS::Face(face.Current())).GetType() == GeomAbs_Cylinder) {
        colours->SetColor(shapes->AddSubShape(label, face.Current()), red, XCAFDoc_ColorSurf);
      }
    }
  });
  const double side = 2.0 * pi * 3.0 * 5.0;
  const auto check = [&](Session& session, std::uint32_t doc) {
    const Json state = call(session, "doc.state", {{"doc", doc}});
    REQUIRE(state["bodies"].size() == 1);
    const Json& body = state["bodies"][0];
    CHECK(body["stats"]["faces"] == 8);
    CHECK_FALSE(body["attributes"].contains("color"));
    REQUIRE(body["visual"]["faces"].size() == 1);
    const Json& face = body["visual"]["faces"][0];
    CHECK(face["material"]["color"] == Json::array({1.0, 0.0, 0.0}));
    CHECK(face["material"]["name"] == "Imported FF0000");
    CHECK_THAT(faceArea(session, doc, face["id"].get<std::uint32_t>()), WithinRel(side, 1e-6));
  };
  std::string saved;
  {
    Session session("test");
    const auto doc = newPart(session, "model1");
    const auto steps = call(session, "doc.steps", {{"doc", doc}})["steps"].get<std::size_t>();
    const Json imported = call(session, "doc.importStep", {{"doc", doc}, {"content", text}});
    REQUIRE(errorOf(imported).empty());
    CHECK_FALSE(imported.contains("warnings"));
    check(session, doc);
    // The import and its colours are one step of undo.
    CHECK(call(session, "doc.steps", {{"doc", doc}})["steps"] == steps + 1);
    call(session, "doc.undo", {{"doc", doc}});
    CHECK(call(session, "doc.state", {{"doc", doc}})["bodies"].empty());
    call(session, "doc.redo", {{"doc", doc}});
    check(session, doc);
    saved = call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>();
  }
  Session reopened("test");
  const Json opened = call(reopened, "doc.load", {{"content", saved}});
  REQUIRE(errorOf(opened).empty());
  check(reopened, opened["doc"].get<std::uint32_t>());
}

TEST_CASE("Faces all of one colour on a solid without one give the solid that colour", "[import][colour]") {
  const std::string text = writtenWith([](const auto& shapes, const auto& colours) {
    const TopoDS_Shape plate = BRepPrimAPI_MakeBox(10, 20, 5).Shape();
    const TDF_Label label = shapes->AddShape(plate, Standard_False);
    for (TopExp_Explorer face(plate, TopAbs_FACE); face.More(); face.Next()) {
      colours->SetColor(shapes->AddSubShape(label, face.Current()), green, XCAFDoc_ColorSurf);
    }
  });
  std::string why;
  const std::optional<kernel::StepAssembly> found = kernel::readStepAssembly(text, why);
  REQUIRE(found.has_value());
  const kernel::StepAssembly& read = held(found);
  const kernel::StepProduct& part = read.products.front();
  REQUIRE(part.colours.size() == 1);
  REQUIRE(part.colours[0].has_value());
  CHECK_THAT(held(part.colours[0]).colour[1], WithinAbs(1.0, 1e-6));
  REQUIRE(part.faceColours.size() == 1);
  CHECK(part.faceColours[0].empty());
}

TEST_CASE("A face cut in two for the STEP writer gives its colour to both halves", "[import][colour][export]") {
  // Built here, not imported: a file written without the halves reads back as the cap, which has no pole.
  const kernel::Solid ball = kernel::Solid::sphere({0.0, 0.0, 0.0}, 4.0, "ball").subtracted(kernel::Solid::box({2.0, -5.0, -5.0}, 5.0, 10.0, 10.0, "cut"));
  REQUIRE(ball.stats().faces == 2);
  std::uint32_t sphere = 0;
  for (std::uint32_t face = 1; face <= 2; ++face) {
    if (ball.faceGeometry(face).kind == kernel::FaceGeometry::Kind::Sphere) {
      sphere = face;
    }
  }
  REQUIRE(sphere != 0);
  const double area = ball.faceGeometry(sphere).area;
  // The ball less a cap of height 2: 4 pi 4^2 - 2 pi 4 2.
  CHECK_THAT(area, WithinRel(48.0 * pi, 1e-6));
  // Once the ball face is cut in two, the ranks after it shift by one in the file written.
  kernel::StepBodyLook look;
  look.faces[sphere] = std::array<double, 4>{1.0, 0.0, 0.0, 1.0};
  look.faces[3 - sphere] = std::array<double, 4>{0.0, 0.0, 1.0, 1.0};
  const std::vector<const kernel::Solid*> solids{&ball};
  const std::vector<kernel::StepBodyLook> looks{look};
  std::string why;
  const std::optional<kernel::StepAssembly> found = kernel::readStepAssembly(kernel::exportStep(solids, "mm", looks), why);
  REQUIRE(found.has_value());
  const kernel::StepAssembly& read = held(found);
  const kernel::StepProduct& part = read.products.front();
  REQUIRE(part.faceCounts == std::vector<std::size_t>{3});
  REQUIRE(part.faceColours[0].size() == 3);
  const kernel::StepImport again = kernel::importStep(part.content, "imported:2");
  REQUIRE(again.solids.size() == 1);
  double redArea = 0.0;
  for (const auto& [rank, colour] : part.faceColours[0]) {
    INFO(rank);
    const kernel::FaceGeometry geometry = again.solids.front().faceGeometry(static_cast<std::uint32_t>(rank));
    if (geometry.kind == kernel::FaceGeometry::Kind::Sphere) {
      CHECK_THAT(colour.colour[0], WithinAbs(1.0, 1e-6));
      redArea += geometry.area;
    } else {
      CHECK(geometry.kind == kernel::FaceGeometry::Kind::Plane);
      CHECK_THAT(colour.colour[2], WithinAbs(1.0, 1e-6));
    }
  }
  CHECK_THAT(redArea, WithinRel(area, 1e-6));
}

TEST_CASE("A part of two coloured bodies is exported and read back as one part with both colours", "[import][colour][export]") {
  // Two products side by side, no assembly: as the colours of a part of several bodies are written.
  const std::string text = writtenWith([](const auto& shapes, const auto& colours) {
    const TopoDS_Shape plate = BRepPrimAPI_MakeBox(10, 20, 5).Shape();
    const TDF_Label first = shapes->AddShape(plate, Standard_False);
    colours->SetColor(first, blue, XCAFDoc_ColorSurf);
    const TDF_Label second = shapes->AddShape(BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(30, 0, 0), gp_Dir(0, 0, 1)), 2, 10).Shape(), Standard_False);
    colours->SetColor(second, green, XCAFDoc_ColorSurf);
  });
  const auto checkRead = [](const std::string& file) {
    std::string why;
    const std::optional<kernel::StepAssembly> found = kernel::readStepAssembly(file, why);
    REQUIRE(found.has_value());
    const kernel::StepAssembly& read = held(found);
    CHECK(read.single);
    REQUIRE(read.products.size() == 1);
    const kernel::StepProduct& part = read.products.front();
    REQUIRE(part.colours.size() == 2);
    REQUIRE(part.colours[0].has_value());
    REQUIRE(part.colours[1].has_value());
    CHECK(part.faceCounts == std::vector<std::size_t>{6, 3});
    CHECK_THAT(held(part.colours[0]).colour[2], WithinAbs(1.0, 1e-6));
    CHECK_THAT(held(part.colours[1]).colour[1], WithinAbs(1.0, 1e-6));
  };
  checkRead(text);
  const kernel::StepImport imported = kernel::importStep(text, "imported:1");
  REQUIRE(imported.solids.size() == 2);
  const std::vector<const kernel::Solid*> solids{&imported.solids[0], &imported.solids[1]};
  std::vector<kernel::StepBodyLook> looks(2);
  looks[0].body = std::array<double, 4>{0.0, 0.0, 1.0, 1.0};
  looks[1].body = std::array<double, 4>{0.0, 1.0, 0.0, 1.0};
  const std::string exported = kernel::exportStep(solids, "mm", looks);
  checkRead(exported);

  Session session("test");
  const auto doc = newPart(session, "model1");
  const Json reimported = call(session, "doc.importStep", {{"doc", doc}, {"content", exported}});
  REQUIRE(errorOf(reimported).empty());
  CHECK(reimported["assembly"] == false);
  const Json state = call(session, "doc.state", {{"doc", doc}});
  REQUIRE(state["bodies"].size() == 2);
  CHECK(state["bodies"][0]["attributes"]["color"] == Json::array({0.0, 0.0, 1.0}));
  CHECK(state["bodies"][0]["stats"]["faces"] == 6);
  CHECK(state["bodies"][1]["attributes"]["color"] == Json::array({0.0, 1.0, 0.0}));
  CHECK(state["bodies"][1]["stats"]["faces"] == 3);
}

TEST_CASE("Every face of a part of hundreds of faces keeps its colour, read in a time that does not grow with faces times labels",
          "[import][colour]") {
  constexpr int sides = 300;
  constexpr std::size_t faceCount = sides + 2;
  const std::string text = writtenWith([](const auto& shapes, const auto& colours) {
    BRepBuilderAPI_MakePolygon outline;
    for (int k = 0; k < sides; ++k) {
      const double angle = 2.0 * pi * k / sides;
      outline.Add(gp_Pnt(50.0 * std::cos(angle), 50.0 * std::sin(angle), 0.0));
    }
    outline.Close();
    const TopoDS_Shape prism = BRepPrimAPI_MakePrism(BRepBuilderAPI_MakeFace(outline.Wire()).Face(), gp_Vec(0, 0, 10)).Shape();
    const TDF_Label label = shapes->AddShape(prism, Standard_False);
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(prism, TopAbs_FACE, faces);
    for (int rank = 1; rank <= faces.Extent(); ++rank) {
      colours->SetColor(shapes->AddSubShape(label, faces(rank)), rank % 2 == 0 ? red : blue, XCAFDoc_ColorSurf);
    }
  });
  Timed timed;
  std::map<std::string, std::pair<double, int>> stages;
  std::optional<kernel::StepAssembly> read;
  {
    const timing::Request request;
    std::string why;
    read = kernel::readStepAssembly(text, why);
    stages = timing::snapshot();
  }
  REQUIRE(read.has_value());
  const kernel::StepProduct& part = held(read).products.front();
  REQUIRE(part.faceCounts == std::vector<std::size_t>{faceCount});
  CHECK_FALSE(part.colours[0].has_value());
  CHECK(part.faceColours[0].size() == faceCount);
  // Reading the colours of every face costs less than reading the shapes they colour.
  REQUIRE(stages.contains("step.colours"));
  REQUIRE(stages.contains("step.transfer"));
  CHECK(stages.at("step.colours").first < stages.at("step.transfer").first);

  Session session("test");
  const auto doc = newPart(session, "model1");
  const Json imported = call(session, "doc.importStep", {{"doc", doc}, {"content", text}});
  REQUIRE(errorOf(imported).empty());
  const Json state = call(session, "doc.state", {{"doc", doc}});
  REQUIRE(state["bodies"].size() == 1);
  CHECK(state["bodies"][0]["visual"]["faces"].size() == faceCount);
  // One material for each colour.
  std::set<std::string> materials;
  for (const Json& face : state["bodies"][0]["visual"]["faces"]) {
    materials.insert(face["material"]["name"].get<std::string>());
  }
  CHECK(materials == std::set<std::string>{"Imported FF0000", "Imported 0000FF"});
}

TEST_CASE("Asking how a lightweight part looks never builds it", "[import][colour][load]") {
  const std::string text = writtenWith([](const auto& shapes, const auto& colours) {
    const TDF_Label part = shapes->AddShape(BRepPrimAPI_MakeBox(10, 20, 5).Shape(), Standard_False);
    TDataStd_Name::Set(part, "plate");
    colours->SetColor(part, blue, XCAFDoc_ColorSurf);
    const TDF_Label top = shapes->NewShape();
    TDataStd_Name::Set(top, "top");
    shapes->AddComponent(top, part, placed(0, 0, 0));
    shapes->AddComponent(top, part, placed(30, 0, 0));
    shapes->UpdateAssemblies();
  });
  std::string saved;
  {
    Session session("test");
    const Json imported = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", text}});
    REQUIRE(errorOf(imported).empty());
    saved = call(session, "doc.save", {{"doc", imported["doc"]}})["content"].get<std::string>();
  }
  // Facets made for another state of the part: there is nothing to read the looks from.
  Json stale = Json::parse(saved);
  for (Json& part : stale["parts"]) {
    if (part["content"].is_object() && part["content"].contains("facets") && part["content"]["facets"].is_object()) {
      part["content"]["facets"]["model"] = "stale";
    }
  }
  const auto loadStateOf = [](const Json& state, const std::string& name) {
    for (const Json& each : state["parts"]) {
      if (each["name"] == name) {
        return each.value("loadState", std::string());
      }
    }
    return std::string();
  };
  for (const std::string& file : {saved, stale.dump()}) {
    Session session("test");
    const Json opened = call(session, "doc.load", {{"content", file}, {"load", "lightweight"}});
    REQUIRE(errorOf(opened).empty());
    const Json before = call(session, "assembly.state", {{"doc", opened["doc"]}});
    const Json looks = call(session, "doc.looks", {{"doc", docNamed(before, "plate")}});
    const Json after = call(session, "assembly.state", {{"doc", opened["doc"]}});
    CHECK(loadStateOf(after, "plate") == loadStateOf(before, "plate"));
    if (file == saved) {
      CHECK(loadStateOf(after, "plate") == "lightweight");
      REQUIRE(looks["bodies"].size() == 1);
      CHECK(looks["bodies"][0]["attributes"]["color"] == Json::array({0.0, 0.0, 1.0}));
    } else if (loadStateOf(after, "plate") == "lightweight") {
      CHECK(looks["bodies"].empty());
    }
  }
}
TEST_CASE("A part whose representation holds three solids gives three bodies, each with its name and colour", "[import][assembly][colour]") {
  // One product of three solids, two named in the file, each its own colour, placed in an assembly beside a block.
  const TopoDS_Shape cube = BRepPrimAPI_MakeBox(10, 10, 10).Shape();
  const TopoDS_Shape pin = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(20, 0, 0), gp_Dir(0, 0, 1)), 2, 10).Shape();
  const TopoDS_Shape plate = BRepPrimAPI_MakeBox(gp_Pnt(30, 0, 0), 1, 2, 3).Shape();
  BRep_Builder builder;
  TopoDS_Compound together;
  builder.MakeCompound(together);
  for (const TopoDS_Shape& solid : {cube, pin, plate}) {
    builder.Add(together, solid);
  }
  std::string content;
  {
    Handle(TDocStd_Document) document = newDocument();
    const Handle(XCAFDoc_ShapeTool) shapes = XCAFDoc_DocumentTool::ShapeTool(document->Main());
    const Handle(XCAFDoc_ColorTool) colours = XCAFDoc_DocumentTool::ColorTool(document->Main());
    const TDF_Label triple = shapes->AddShape(together, Standard_False);
    TDataStd_Name::Set(triple, "triple");
    const TDF_Label cubeLabel = shapes->AddSubShape(triple, cube);
    TDataStd_Name::Set(cubeLabel, "cube");
    colours->SetColor(cubeLabel, Quantity_Color(1, 0, 0, Quantity_TOC_RGB), XCAFDoc_ColorSurf);
    const TDF_Label pinLabel = shapes->AddSubShape(triple, pin);
    TDataStd_Name::Set(pinLabel, "pin");
    colours->SetColor(pinLabel, Quantity_Color(0, 1, 0, Quantity_TOC_RGB), XCAFDoc_ColorSurf);
    colours->SetColor(shapes->AddSubShape(triple, plate), Quantity_Color(0, 0, 1, Quantity_TOC_RGB), XCAFDoc_ColorSurf);
    const TDF_Label block = shapes->AddShape(BRepPrimAPI_MakeBox(1, 1, 1).Shape(), Standard_False);
    TDataStd_Name::Set(block, "block");
    const TDF_Label top = shapes->NewShape();
    TDataStd_Name::Set(top, "top");
    shapes->AddComponent(top, triple, placed(0, 0, 0));
    shapes->AddComponent(top, block, placed(50, 0, 0));
    shapes->UpdateAssemblies();
    // The setting exists once a writer has registered it.
    const STEPCAFControl_Writer registers;
    REQUIRE(Interface_Static::SetIVal("write.stepcaf.subshapes.name", 1));
    content = written(document);
    Interface_Static::SetIVal("write.stepcaf.subshapes.name", 0);
    XCAFApp_Application::GetApplication()->Close(document);
  }
  REQUIRE(content.find("MANIFOLD_SOLID_BREP('cube'") != std::string::npos);
  // By volume: the name shown, the colour, the face and edge counts.
  using Seen = std::tuple<std::string, Json, int, int, bool>;
  const std::map<long, Seen> expected{{1000, {"cube", Json::array({1.0, 0.0, 0.0}), 6, 12, true}},
                                      {std::lround(pi * 40), {"pin", Json::array({0.0, 1.0, 0.0}), 3, 3, true}},
                                      {6, {"triple body 3", Json::array({0.0, 0.0, 1.0}), 6, 12, true}}};
  const auto seenIn = [](Session& session, std::uint32_t doc) {
    std::map<long, Seen> found;
    const Json state = call(session, "doc.state", {{"doc", doc}});
    for (const Json& body : state["bodies"]) {
      const Json& attributes = body["attributes"];
      found[std::lround(body["stats"]["volume"].get<double>())] = {attributes.value("name", ""), attributes.value("color", Json()),
                                                                    body["stats"]["faces"].get<int>(), body["stats"]["edges"].get<int>(),
                                                                    body["stats"]["valid"].get<bool>()};
    }
    return found;
  };
  std::string saved;
  {
    Session session("test");
    const Json imported = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", content}});
    REQUIRE(errorOf(imported).empty());
    CHECK(imported["assembly"] == true);
    const Json state = call(session, "assembly.state", {{"doc", imported["doc"]}});
    const auto triple = docNamed(state, "triple");
    const Json part = call(session, "doc.state", {{"doc", triple}});
    REQUIRE(part["bodies"].size() == 3);
    CHECK(part["bodies"][0]["name"] == "1");
    REQUIRE(part["features"].size() == 3);
    CHECK(part["features"][0]["name"] == "cube");
    CHECK(part["features"][1]["name"] == "pin");
    CHECK(part["features"][2].value("name", "").empty());
    CHECK(seenIn(session, triple) == expected);
    // The looks of a component part carry the names its navigator lists.
    std::set<std::string> looked;
    const Json looks = call(session, "doc.looks", {{"doc", triple}});
    for (const Json& look : looks["bodies"]) {
      looked.insert(look["attributes"].value("name", ""));
    }
    CHECK(looked == std::set<std::string>{"cube", "pin", "triple body 3"});
    saved =call(session, "doc.save", {{"doc", imported["doc"]}})["content"].get<std::string>();
  }
  // Names and colours are attributes of the part file: they come back with it.
  Session session("test");
  const Json opened = call(session, "doc.load", {{"content", saved}});
  REQUIRE(errorOf(opened).empty());
  CHECK(seenIn(session, docNamed(call(session, "assembly.state", {{"doc", opened["doc"]}}), "triple")) == expected);
}

TEST_CASE("Parts of several named solids keep each name when placed in a subassembly placed twice and at the top", "[import][assembly]") {
  // The reader walks from each part into every assembly that places it: each part must get its own solids only.
  BRep_Builder builder;
  const auto compound = [&](std::initializer_list<TopoDS_Shape> solids) {
    TopoDS_Compound together;
    builder.MakeCompound(together);
    for (const TopoDS_Shape& solid : solids) {
      builder.Add(together, solid);
    }
    return together;
  };
  const TopoDS_Shape cube = BRepPrimAPI_MakeBox(10, 10, 10).Shape();
  const TopoDS_Shape pin = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(20, 0, 0), gp_Dir(0, 0, 1)), 2, 10).Shape();
  const TopoDS_Shape front = BRepPrimAPI_MakeBox(4, 5, 6).Shape();
  const TopoDS_Shape back = BRepPrimAPI_MakeBox(gp_Pnt(0, 10, 0), 1, 2, 3).Shape();
  std::string content;
  {
    Handle(TDocStd_Document) document = newDocument();
    const Handle(XCAFDoc_ShapeTool) shapes = XCAFDoc_DocumentTool::ShapeTool(document->Main());
    const auto part = [&](const char* name, const TopoDS_Shape& first, const char* firstName, const TopoDS_Shape& second, const char* secondName) {
      const TDF_Label label = shapes->AddShape(compound({first, second}), Standard_False);
      TDataStd_Name::Set(label, name);
      TDataStd_Name::Set(shapes->AddSubShape(label, first), firstName);
      TDataStd_Name::Set(shapes->AddSubShape(label, second), secondName);
      return label;
    };
    const TDF_Label pair = part("pair", cube, "cube", pin, "pin");
    const TDF_Label duo = part("duo", front, "front", back, "back");
    const TDF_Label block = shapes->AddShape(BRepPrimAPI_MakeBox(1, 1, 1).Shape(), Standard_False);
    TDataStd_Name::Set(block, "block");
    const TDF_Label sub = shapes->NewShape();
    TDataStd_Name::Set(sub, "sub");
    shapes->AddComponent(sub, pair, placed(0, 0, 0));
    shapes->AddComponent(sub, duo, placed(40, 0, 0));
    const TDF_Label top = shapes->NewShape();
    TDataStd_Name::Set(top, "top");
    shapes->AddComponent(top, sub, placed(0, 0, 0));
    shapes->AddComponent(top, sub, placed(0, 100, 0, pi / 2));
    shapes->AddComponent(top, pair, placed(200, 0, 0));
    shapes->AddComponent(top, block, placed(-50, 0, 0));
    shapes->UpdateAssemblies();
    const STEPCAFControl_Writer registers;
    REQUIRE(Interface_Static::SetIVal("write.stepcaf.subshapes.name", 1));
    content = written(document);
    Interface_Static::SetIVal("write.stepcaf.subshapes.name", 0);
    XCAFApp_Application::GetApplication()->Close(document);
  }
  REQUIRE(content.find("MANIFOLD_SOLID_BREP('front'") != std::string::npos);
  Session session("test");
  const Json imported = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", content}});
  REQUIRE(errorOf(imported).empty());
  const Json state = call(session, "assembly.state", {{"doc", imported["doc"]}});
  CHECK(state["counts"]["occurrences"] == 8);
  std::map<std::string, int> occurrences;
  for (const Json& part : state["parts"]) {
    occurrences[part["name"].get<std::string>()] = part["occurrences"].get<int>();
  }
  CHECK(occurrences["pair"] == 3);
  CHECK(occurrences["duo"] == 2);
  CHECK(occurrences["block"] == 1);
  // By part: the feature names in order, and the volumes of the bodies.
  const std::map<std::string, std::pair<std::vector<std::string>, std::multiset<long>>> expected{
      {"pair", {{"cube", "pin"}, {1000, std::lround(pi * 40)}}}, {"duo", {{"front", "back"}, {120, 6}}}, {"block", {{""}, {1}}}};
  for (const auto& [name, seen] : expected) {
    const Json part = call(session, "doc.state", {{"doc", docNamed(state, name)}});
    std::vector<std::string> features;
    for (const Json& feature : part["features"]) {
      features.push_back(seen.first.size() > 1 ? feature.value("name", "") : "");
    }
    std::multiset<long> volumes;
    for (const Json& body : part["bodies"]) {
      volumes.insert(std::lround(body["stats"]["volume"].get<double>()));
      CHECK(body["stats"]["valid"] == true);
    }
    CHECK(features == seen.first);
    CHECK(volumes == seen.second);
  }
}

namespace {

// What an imported assembly shows: each part's bodies with their attributes, measures and face looks, by
// part name, and each occurrence with its name and colour. Not the ids of the bodies and faces: a part
// written before is one feature of all its solids, one written now a feature for each.
Json shownOf(Session& session, const Json& opened) {
  Json shown = Json::object();
  const Json assembly = call(session, "assembly.state", {{"doc", opened["doc"]}});
  for (const Json& part : assembly["parts"]) {
    Json bodies = Json::array();
    const Json state = call(session, "doc.state", {{"doc", part["doc"]}});
    for (const Json& body : state["bodies"]) {
      Json attributes = body["attributes"];
      if (attributes.contains("faceVisualMaterials")) {
        std::multiset<std::string> materials;
        for (const Json& material : attributes["faceVisualMaterials"]) {
          materials.insert(material.get<std::string>());
        }
        attributes["faceVisualMaterials"] = materials;
      }
      bodies.push_back({{"attributes", attributes}, {"stats", body["stats"]}, {"visual", body.value("visual", Json())}});
    }
    shown["parts"][part["name"].get<std::string>()] = std::move(bodies);
  }
  for (const Json& occurrence : assembly["occurrences"]) {
    shown["occurrences"].push_back({{"name", occurrence.value("name", Json())}, {"color", occurrence.value("color", Json())}});
  }
  return shown;
}

}  // namespace

TEST_CASE("The parts of an imported assembly keep the stored form of their pieces as content, and show what their STEP texts showed",
          "[import][assembly][colour]") {
  // Two solids named and coloured in one product, and a block with a face of its own colour placed twice, once coloured.
  const TopoDS_Shape cube = BRepPrimAPI_MakeBox(10, 10, 10).Shape();
  const TopoDS_Shape pin = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(20, 0, 0), gp_Dir(0, 0, 1)), 2, 10).Shape();
  BRep_Builder builder;
  TopoDS_Compound pair;
  builder.MakeCompound(pair);
  builder.Add(pair, cube);
  builder.Add(pair, pin);
  const TopoDS_Shape block = BRepPrimAPI_MakeBox(4, 5, 6).Shape();
  std::string content;
  {
    Handle(TDocStd_Document) document = newDocument();
    const Handle(XCAFDoc_ShapeTool) shapes = XCAFDoc_DocumentTool::ShapeTool(document->Main());
    const Handle(XCAFDoc_ColorTool) colours = XCAFDoc_DocumentTool::ColorTool(document->Main());
    const TDF_Label pairLabel = shapes->AddShape(pair, Standard_False);
    TDataStd_Name::Set(pairLabel, "pair");
    const TDF_Label cubeLabel = shapes->AddSubShape(pairLabel, cube);
    TDataStd_Name::Set(cubeLabel, "cube");
    colours->SetColor(cubeLabel, Quantity_Color(1, 0, 0, Quantity_TOC_RGB), XCAFDoc_ColorSurf);
    colours->SetColor(shapes->AddSubShape(pairLabel, pin), Quantity_Color(0, 1, 0, Quantity_TOC_RGB), XCAFDoc_ColorSurf);
    const TDF_Label blockLabel = shapes->AddShape(block, Standard_False);
    TDataStd_Name::Set(blockLabel, "block");
    colours->SetColor(blockLabel, Quantity_Color(0, 0, 1, Quantity_TOC_RGB), XCAFDoc_ColorSurf);
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(block, TopAbs_FACE, faces);
    colours->SetColor(shapes->AddSubShape(blockLabel, faces(2)), Quantity_Color(1, 1, 0, Quantity_TOC_RGB), XCAFDoc_ColorSurf);
    const TDF_Label top = shapes->NewShape();
    TDataStd_Name::Set(top, "top");
    shapes->AddComponent(top, pairLabel, placed(0, 0, 0));
    shapes->AddComponent(top, blockLabel, placed(50, 0, 0));
    const TDF_Label second = shapes->AddComponent(top, blockLabel, placed(70, 0, 0));
    colours->SetColor(second, Quantity_Color(1, 0, 1, Quantity_TOC_RGB), XCAFDoc_ColorSurf);
    shapes->UpdateAssemblies();
    const STEPCAFControl_Writer registers;
    REQUIRE(Interface_Static::SetIVal("write.stepcaf.subshapes.name", 1));
    content = written(document);
    Interface_Static::SetIVal("write.stepcaf.subshapes.name", 0);
    XCAFApp_Application::GetApplication()->Close(document);
  }
  for (const std::string& text : {content, storedAssembly(1)}) {
    Json before;
    {
      const StepTextParts asBefore;
      Session session("test");
      const Json imported = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", text}});
      REQUIRE(errorOf(imported).empty());
      before = shownOf(session, imported);
    }
    REQUIRE(before["parts"].size() >= 2);
    Timed timed;
    std::string saved;
    {
      Session session("test");
      const Json imported = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", text}});
      REQUIRE(errorOf(imported).empty());
      CHECK(imported["problems"].empty());
      CHECK_FALSE(timed.ran("step.rewrite"));
      CHECK(shownOf(session, imported) == before);
      saved = call(session, "doc.save", {{"doc", imported["doc"]}})["content"].get<std::string>();
    }
    // Each solid's feature names one text, its stored form, and none beside it.
    const Json file = Json::parse(saved);
    std::size_t solids = 0;
    for (const Json& bodies : before["parts"]) {
      solids += bodies.size();
    }
    std::size_t parts = 0;
    for (const Json& part : file["parts"]) {
      for (const Json& feature : part["content"]["features"]) {
        CHECK(feature["params"]["format"] == "shapes");
        CHECK_FALSE(feature.contains("pooledShapes"));
        const auto& stored = file["contents"][feature["pooledContent"].get<std::string>()].get_ref<const std::string&>();
        CHECK(stored.starts_with("monge3d-shapes "));
        CHECK(kernel::isStoredShapes(stored));
        ++parts;
      }
    }
    CHECK(parts == solids);
    timed.mark();
    Session session("test");
    const Json opened = call(session, "doc.load", {{"content", saved}});
    REQUIRE(errorOf(opened).empty());
    CHECK(opened["problems"].empty());
    CHECK(shownOf(session, opened) == before);
    CHECK(timed.ran("shapes.readOwn"));
    CHECK_FALSE(timed.ran("stepPart.read"));
  }
  // A stored form altered after it was written is refused, never read as other geometry.
  CHECK_THROWS_WITH(kernel::importStep("monge3d-shapes BinTools 4, shapes 2\nown\n1 0\n6\n0000000000000000\nAAAA", "p"),
                    Catch::Matchers::ContainsSubstring("cannot be read"));
}

namespace {

// The document and state of the part named `name` in the assembly `opened`.
std::pair<Json, Json> partState(Session& session, const Json& opened, const std::string& name) {
  const Json assembly = call(session, "assembly.state", {{"doc", opened["doc"]}});
  for (const Json& part : assembly["parts"]) {
    if (part["part"] == name) {
      return {part["doc"], call(session, "doc.state", {{"doc", part["doc"]}})};
    }
  }
  return {};
}

}  // namespace

TEST_CASE("An imported assembly gives exact measures of its spline bodies", "[import][assembly][measures]") {
  synth::Spec spec;
  spec.parts = 2;
  spec.occurrences = 1;
  spec.subassemblies = 0;
  spec.copies = 1;
  spec.detail = 3;
  Session session("test");
  const Json made = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", synth::assembly(spec).text}});
  REQUIRE(errorOf(made).empty());
  int measured = 0;
  const Json assembly = call(session, "assembly.state", {{"doc", made["doc"]}});
  for (const Json& part : assembly["parts"]) {
    const Json state = call(session, "doc.state", {{"doc", part["doc"]}});
    if (!state.contains("stats")) {
      continue;
    }
    const Json body = call(session, "measure.body", {{"doc", part["doc"]}});
    CHECK_FALSE(state["stats"].contains("approximate"));
    CHECK_THAT(state["stats"]["volume"].get<double>(), WithinRel(body["volume"].get<double>(), 1e-9));
    CHECK_THAT(state["stats"]["area"].get<double>(), WithinRel(body["area"].get<double>(), 1e-9));
    ++measured;
  }
  CHECK(measured == 2);
}

TEST_CASE("The volume and area of an imported solid with spline boundaries are exact", "[import][measures]") {
  const kernel::StepImport read = kernel::importStep(kernel::detail::stepText(synth::partShape(1, 3)), "p");
  REQUIRE(read.solids.size() == 1);
  const kernel::Solid& solid = read.solids.front();
  const std::vector<const kernel::Solid*> solids{&solid};
  kernel::measureAll(solids, 1);
  const kernel::ShapeStats stats = solid.stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinRel(solid.volume(), 1e-9));
  const kernel::StepImport again = kernel::importStep(kernel::detail::stepText(synth::partShape(1, 3)) + " ", "p");
  const kernel::ShapeStats fresh = again.solids.front().stats();
  CHECK_THAT(fresh.volume, WithinRel(stats.volume, 1e-9));
  CHECK_THAT(fresh.area, WithinRel(stats.area, 1e-9));
  CHECK(fresh.faces == stats.faces);
  CHECK(fresh.edges == stats.edges);
}

TEST_CASE("Measures saved flagged approximate are measured again on opening", "[import][assembly][measures]") {
  synth::Spec spec;
  spec.parts = 2;
  spec.occurrences = 1;
  spec.subassemblies = 0;
  spec.copies = 1;
  spec.detail = 3;
  std::map<std::string, Json> exact;
  std::string saved;
  {
    Session session("test");
    const Json made = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", synth::assembly(spec).text}});
    REQUIRE(errorOf(made).empty());
    const Json assembly = call(session, "assembly.state", {{"doc", made["doc"]}});
    for (const Json& part : assembly["parts"]) {
      const Json state = call(session, "doc.state", {{"doc", part["doc"]}});
      if (state.contains("stats")) {
        exact[part["part"].get<std::string>()] = state["stats"];
      }
    }
    saved = call(session, "doc.save", {{"doc", made["doc"]}})["content"].get<std::string>();
  }
  REQUIRE(exact.size() == 2);
  Json flagged = Json::parse(saved);
  int pieces = 0;
  for (Json& part : flagged["parts"]) {
    if (!part["content"].contains("measures")) {
      continue;
    }
    for (auto& measures : part["content"]["measures"].items()) {
      for (Json& piece : measures.value()["pieces"]) {
        piece["volume"] = piece["volume"].get<double>() * 1.01;
        piece["area"] = piece["area"].get<double>() * 1.01;
        piece["approximate"] = true;
        ++pieces;
      }
    }
  }
  REQUIRE(pieces > 0);
  Session session("test");
  const Json opened = call(session, "doc.load", {{"content", flagged.dump()}});
  REQUIRE(errorOf(opened).empty());
  for (const auto& [name, stats] : exact) {
    const Json state = partState(session, opened, name).second;
    CHECK_FALSE(state["stats"].contains("approximate"));
    CHECK_THAT(state["stats"]["volume"].get<double>(), WithinRel(stats["volume"].get<double>(), 1e-9));
    CHECK_THAT(state["stats"]["area"].get<double>(), WithinRel(stats["area"].get<double>(), 1e-9));
  }
}


TEST_CASE("A part whose shape representation only places a related one of several coloured solids gives a body for each", "[import][colour]") {
  // As some writers lay out a part: its own representation holds only a placement, and a relationship
  // links it to the representation of the solids, each with its colour, with no assembly in the file.
  const TopoDS_Shape big = BRepPrimAPI_MakeBox(10, 10, 10).Shape();
  const TopoDS_Shape small = BRepPrimAPI_MakeBox(gp_Pnt(20, 0, 0), 2, 2, 2).Shape();
  const TopoDS_Shape middle = BRepPrimAPI_MakeBox(gp_Pnt(30, 0, 0), 3, 3, 3).Shape();
  BRep_Builder builder;
  TopoDS_Compound together;
  builder.MakeCompound(together);
  for (const TopoDS_Shape& solid : {big, small, middle}) {
    builder.Add(together, solid);
  }
  std::string content;
  {
    Handle(TDocStd_Document) document = newDocument();
    const Handle(XCAFDoc_ShapeTool) shapes = XCAFDoc_DocumentTool::ShapeTool(document->Main());
    const Handle(XCAFDoc_ColorTool) colours = XCAFDoc_DocumentTool::ColorTool(document->Main());
    const TDF_Label part = shapes->AddShape(together, Standard_False);
    TDataStd_Name::Set(part, "objects");
    colours->SetColor(shapes->AddSubShape(part, big), Quantity_Color(1, 0, 0, Quantity_TOC_RGB), XCAFDoc_ColorSurf);
    colours->SetColor(shapes->AddSubShape(part, small), Quantity_Color(0, 1, 0, Quantity_TOC_RGB), XCAFDoc_ColorSurf);
    colours->SetColor(shapes->AddSubShape(part, middle), Quantity_Color(0, 0, 1, Quantity_TOC_RGB), XCAFDoc_ColorSurf);
    content = written(document);
    XCAFApp_Application::GetApplication()->Close(document);
  }
  const std::size_t at = content.find("SHAPE_DEFINITION_REPRESENTATION(");
  REQUIRE(at != std::string::npos);
  const std::size_t comma = content.find(',', at);
  const std::size_t close = content.find(')', comma);
  const std::string solids = content.substr(comma + 1, close - comma - 1);
  // The context of the solids' representation is its last reference.
  const std::size_t own = content.find("\n" + solids + " =");
  REQUIRE(own != std::string::npos);
  const std::size_t hash = content.rfind('#', content.find(';', own));
  const std::string context = content.substr(hash, content.find(')', hash) - hash);
  content.replace(comma + 1, close - comma - 1, "#900001");
  const std::string added = "#900001 = SHAPE_REPRESENTATION('objects',(#900002)," + context + ");\n"
                            "#900002 = AXIS2_PLACEMENT_3D('',#900003,#900004,#900005);\n"
                            "#900003 = CARTESIAN_POINT('',(0.,0.,0.));\n"
                            "#900004 = DIRECTION('',(0.,0.,1.));\n"
                            "#900005 = DIRECTION('',(1.,0.,0.));\n"
                            "#900006 = SHAPE_REPRESENTATION_RELATIONSHIP('None','relationship',#900001," + solids + ");\n";
  content.insert(content.rfind("ENDSEC;"), added);
  REQUIRE(content.find("NEXT_ASSEMBLY_USAGE_OCCURRENCE") == std::string::npos);

  Session session("test");
  const auto doc = newPart(session, "model1");
  const Json imported = call(session, "doc.importStep", {{"doc", doc}, {"content", content}});
  REQUIRE(errorOf(imported).empty());
  CHECK(imported["assembly"] == false);
  const Json state = call(session, "doc.state", {{"doc", doc}});
  // A feature for each solid, each the one body it is named after, in the order of the file.
  REQUIRE(state["features"].size() == 3);
  CHECK(imported["features"] == Json::array({1, 2, 3}));
  std::map<long, Json> seen;
  std::size_t k = 0;
  for (const Json& feature : state["features"]) {
    CHECK(feature["type"] == "importedBody");
    CHECK(feature["params"]["format"] == "shapes");
    CHECK(feature["info"]["bodies"] == Json::array({std::to_string(feature["id"].get<int>())}));
    const Json& body = state["bodies"][k++];
    CHECK(body["name"] == std::to_string(feature["id"].get<int>()));
    CHECK(body["stats"]["valid"] == true);
    CHECK(body["stats"]["faces"] == 6);
    CHECK(body["stats"]["edges"] == 12);
    seen[std::lround(body["stats"]["volume"].get<double>())] = body["attributes"].value("color", Json());
  }
  CHECK(seen == std::map<long, Json>{{1000, Json::array({1.0, 0.0, 0.0})}, {8, Json::array({0.0, 1.0, 0.0})}, {27, Json::array({0.0, 0.0, 1.0})}});
  // One step of undo takes the three away.
  call(session, "doc.undo", {{"doc", doc}});
  CHECK(call(session, "doc.state", {{"doc", doc}})["features"].empty());
}

TEST_CASE("A part saved with one import of several solids opens with a feature for each, and a face of the second named before is still found",
          "[import][load]") {
  BRep_Builder builder;
  TopoDS_Compound together;
  builder.MakeCompound(together);
  for (const TopoDS_Shape& solid : {BRepPrimAPI_MakeBox(10, 10, 10).Shape(), BRepPrimAPI_MakeBox(gp_Pnt(20, 0, 0), 2, 2, 2).Shape(),
                                    BRepPrimAPI_MakeBox(gp_Pnt(30, 0, 0), 3, 3, 3).Shape()}) {
    builder.Add(together, solid);
  }
  // As saved before: one feature of the three solids, named `1:<n>`, the faces ranked over all of them,
  // the second solid's colour, and a later feature on a face of the second solid.
  const Json old = {{"format", "monge3d-part"},
                    {"version", 2},
                    {"id", "old-split"},
                    {"name", "old"},
                    {"nextFeature", 3},
                    {"features", Json::array({{{"id", 1}, {"type", "importedBody"}, {"params", {{"format", "step"}, {"content", kernel::detail::stepText(together)}}}, {"suppressed", false}, {"layer", 1}},
                                              {{"id", 2}, {"type", "offsetFace"}, {"params", {{"faces", {"imported:1#8"}}, {"distance", 1.0}}}, {"suppressed", false}, {"layer", 1}}})},
                    {"bodyAttributes", {{"1:2", {{"color", {0.0, 1.0, 0.0}}, {"name", "small"}}}}}};
  const auto check = [](const Json& state) {
    REQUIRE(state["features"].size() == 4);
    std::vector<std::string> types;
    for (const Json& feature : state["features"]) {
      types.push_back(feature["type"].get<std::string>());
      CHECK(feature.value("error", "").empty());
    }
    CHECK(types == std::vector<std::string>{"importedBody", "importedBody", "importedBody", "offsetFace"});
    CHECK(state["features"][0]["id"] == 1);
    CHECK(state["features"][1]["name"] == "small");
    CHECK(state["features"][1]["params"]["format"] == "shapes");
    std::map<std::string, std::pair<long, Json>> seen;
    for (const Json& body : state["bodies"]) {
      CHECK(body["stats"]["valid"] == true);
      CHECK(body["stats"]["faces"] == 6);
      CHECK(body["stats"]["edges"] == 12);
      seen[body["name"].get<std::string>()] = {std::lround(body["stats"]["volume"].get<double>()), body["attributes"].value("color", Json())};
    }
    // The offset face moved a face of the 2 mm cube out by 1 mm: 2 x 2 x 3.
    CHECK(seen == std::map<std::string, std::pair<long, Json>>{{"1:1", {1000, Json()}}, {"1:2", {12, Json::array({0.0, 1.0, 0.0})}}, {"1:3", {27, Json()}}});
  };
  std::string saved;
  {
    Session session("test");
    const Json opened = call(session, "doc.load", {{"content", old.dump()}});
    REQUIRE(errorOf(opened).empty());
    check(call(session, "doc.state", {{"doc", opened["doc"]}}));
    saved = call(session, "doc.save", {{"doc", opened["doc"]}})["content"].get<std::string>();
  }
  CHECK(saved.find("ISO-10303-21") == std::string::npos);
  Session session("test");
  const Json opened = call(session, "doc.load", {{"content", saved}});
  REQUIRE(errorOf(opened).empty());
  check(call(session, "doc.state", {{"doc", opened["doc"]}}));
}

namespace {

// As a part was saved when an import of several solids was one feature: boxes of 10, 2 and 3 mm as `1:1`
// to `1:3`, faces ranked over all of them, on layer 7, in a group with a later offset of a face of the
// second box, the bodies coloured and named.
Json oldSplitPart(bool suppressed) {
  BRep_Builder builder;
  TopoDS_Compound together;
  builder.MakeCompound(together);
  for (const TopoDS_Shape& solid : {BRepPrimAPI_MakeBox(10, 10, 10).Shape(), BRepPrimAPI_MakeBox(gp_Pnt(20, 0, 0), 2, 2, 2).Shape(),
                                    BRepPrimAPI_MakeBox(gp_Pnt(30, 0, 0), 3, 3, 3).Shape()}) {
    builder.Add(together, solid);
  }
  return {{"format", "monge3d-part"},
          {"version", 2},
          {"id", "old-links"},
          {"name", "old"},
          {"nextFeature", 3},
          {"features", Json::array({{{"id", 1}, {"type", "importedBody"}, {"params", {{"format", "step"}, {"content", kernel::detail::stepText(together)}}}, {"suppressed", suppressed}, {"layer", 7}},
                                    {{"id", 2}, {"type", "offsetFace"}, {"params", {{"faces", {"imported:1#8"}}, {"distance", 1.0}}}, {"suppressed", suppressed}, {"layer", 1}}})},
          {"groups", Json::array({{{"id", 1}, {"name", "kept"}, {"features", {1, 2}}}})},
          {"nextGroup", 2},
          {"bodyAttributes", {{"1:2", {{"color", {0.0, 1.0, 0.0}}, {"name", "small"}}}, {"1:3", {{"color", {0.0, 0.0, 1.0}}}}}}};
}

}  // namespace

TEST_CASE("A part split on opening keeps its groups, layers, parents, colours and undo, and is not modified by it", "[import][load]") {
  Session session("test");
  const Json opened = call(session, "doc.load", {{"content", oldSplitPart(false).dump()}, {"file", true}});
  REQUIRE(errorOf(opened).empty());
  const Json& doc = opened["doc"];
  const Json state = call(session, "doc.state", {{"doc", doc}});
  CHECK(state["saved"] == true);
  CHECK(call(session, "doc.steps", {{"doc", doc}})["steps"] == 0);
  REQUIRE(state["features"].size() == 4);
  std::vector<int> ids;
  for (const Json& feature : state["features"]) {
    ids.push_back(feature["id"].get<int>());
    CHECK(feature.value("error", "").empty());
  }
  CHECK(ids == std::vector<int>{1, 3, 4, 2});
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK(state["features"][k]["layer"] == 7);
  }
  CHECK(state["features"][1]["params"]["names"] == Json({{"body", "1:2"}, {"faces", "imported:1"}, {"from", 6}}));
  CHECK(state["features"][2]["params"]["names"] == Json({{"body", "1:3"}, {"faces", "imported:1"}, {"from", 12}}));
  CHECK(state["groups"][0]["features"] == Json::array({1, 3, 4, 2}));
  // The offset names a face of the second box: its parent is the feature that now makes that box.
  CHECK(state["features"][3]["dependsOn"] == Json::array({3}));
  CHECK(call(session, "feature.dependents", {{"doc", doc}, {"id", 3}})["dependents"] == Json::array({2}));
  CHECK(call(session, "feature.dependents", {{"doc", doc}, {"id", 1}})["dependents"].empty());
  CHECK_FALSE(errorOf(call(session, "feature.reorder", {{"doc", doc}, {"id", 2}, {"before", 3}})).empty());
  std::map<std::string, std::tuple<long, long, std::size_t, Json>> seen;
  for (const Json& body : state["bodies"]) {
    CHECK(body["stats"]["valid"] == true);
    CHECK(body["stats"]["edges"] == 12);
    seen[body["name"].get<std::string>()] = {std::lround(body["stats"]["volume"].get<double>()), std::lround(body["stats"]["area"].get<double>()),
                                             body["stats"]["faces"].get<std::size_t>(), body["attributes"].value("color", Json())};
  }
  // 2 x 2 x 3 after the offset: area 2 (4 + 6 + 6) = 32.
  CHECK(seen == std::map<std::string, std::tuple<long, long, std::size_t, Json>>{{"1:1", {1000, 600, 6, Json()}},
                                                                                {"1:2", {12, 32, 6, Json::array({0.0, 1.0, 0.0})}},
                                                                                {"1:3", {27, 54, 6, Json::array({0.0, 0.0, 1.0})}}});
  // A change and its undo come back to the split part, not to the file as read.
  REQUIRE(errorOf(call(session, "feature.rename", {{"doc", doc}, {"id", 4}, {"name", "third"}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["saved"] == false);
  call(session, "doc.undo", {{"doc", doc}});
  const Json undone = call(session, "doc.state", {{"doc", doc}});
  REQUIRE(undone["features"].size() == 4);
  CHECK(undone["features"][2]["id"] == 4);
  CHECK(undone["features"][2].value("name", "").empty());
  CHECK(Json::parse(call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>()).value("importsSplit", false) == true);
}

TEST_CASE("An old import of several solids that is not built when the part opens is split at a later opening", "[import][load]") {
  std::string saved;
  {
    Session session("test");
    const Json opened = call(session, "doc.load", {{"content", oldSplitPart(true).dump()}});
    REQUIRE(errorOf(opened).empty());
    CHECK(call(session, "doc.state", {{"doc", opened["doc"]}})["features"].size() == 2);
    REQUIRE(errorOf(call(session, "feature.suppress", {{"doc", opened["doc"]}, {"id", 1}, {"suppressed", false}})).empty());
    REQUIRE(errorOf(call(session, "feature.suppress", {{"doc", opened["doc"]}, {"id", 2}, {"suppressed", false}})).empty());
    saved = call(session, "doc.save", {{"doc", opened["doc"]}})["content"].get<std::string>();
  }
  CHECK_FALSE(Json::parse(saved).contains("importsSplit"));
  Session session("test");
  const Json opened = call(session, "doc.load", {{"content", saved}});
  REQUIRE(errorOf(opened).empty());
  const Json state = call(session, "doc.state", {{"doc", opened["doc"]}});
  REQUIRE(state["features"].size() == 4);
  CHECK(state["features"][3]["dependsOn"] == Json::array({3}));
  CHECK(state["bodies"].size() == 3);
}

TEST_CASE("Imported bodies added at once are one step and one rebuild, all refused with one", "[import]") {
  BRep_Builder builder;
  TopoDS_Compound together;
  builder.MakeCompound(together);
  builder.Add(together, BRepPrimAPI_MakeBox(10, 10, 10).Shape());
  builder.Add(together, BRepPrimAPI_MakeBox(gp_Pnt(20, 0, 0), 2, 2, 2).Shape());
  const kernel::SplitImport split = kernel::splitImport(kernel::detail::stepText(together));
  REQUIRE(split.contents.size() == 2);
  Session session("test");
  const Json doc = newPart(session, "model1");
  const Json added = call(session, "feature.add", {{"doc", doc}, {"type", "importedBody"}, {"params", {{"format", "shapes"}, {"content", split.contents[0]}}},
                                                   {"more", Json::array({{{"format", "shapes"}, {"content", split.contents[1]}}})}, {"names", {"", "small"}}});
  REQUIRE(errorOf(added).empty());
  CHECK(added["ids"] == Json::array({1, 2}));
  CHECK(call(session, "doc.steps", {{"doc", doc}})["steps"] == 1);
  const Json state = call(session, "doc.state", {{"doc", doc}});
  REQUIRE(state["bodies"].size() == 2);
  CHECK(std::lround(state["bodies"][1]["stats"]["volume"].get<double>()) == 8);
  CHECK(state["features"][1]["name"] == "small");
  const Json refused = call(session, "feature.add", {{"doc", doc}, {"type", "importedBody"}, {"params", {{"format", "shapes"}, {"content", split.contents[0]}}},
                                                     {"more", Json::array({{{"format", "step"}, {"content", "not a file"}}})}});
  CHECK_FALSE(errorOf(refused).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["features"].size() == 2);
  CHECK(call(session, "doc.steps", {{"doc", doc}})["steps"] == 1);
}

TEST_CASE("Placeholders added at once come suppressed and named, in one step", "[import]") {
  Session session("test");
  const Json doc = newPart(session, "model1");
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 10.0}, {"dy", 20.0}, {"dz", 30.0}}}})).empty());
  const auto checkBlock = [&](const Json& state) {
    REQUIRE(state["bodies"].size() == 1);
    const Json& stats = state["bodies"][0]["stats"];
    CHECK_THAT(stats["volume"].get<double>(), Catch::Matchers::WithinRel(6000.0, 1e-9));
    CHECK_THAT(stats["area"].get<double>(), Catch::Matchers::WithinRel(2200.0, 1e-9));
    CHECK(stats["faces"] == 6);
    CHECK(stats["edges"] == 12);
    CHECK(stats["valid"] == true);
  };
  const Json added = call(session, "feature.add", {{"doc", doc}, {"type", "placeholder"}, {"params", {{"source", "first"}}},
                                                   {"more", Json::array({{{"source", "second"}}, {{"source", "third"}}})},
                                                   {"names", {"first", "second", "third"}}, {"suppressed", true}});
  REQUIRE(errorOf(added).empty());
  CHECK(added["ids"].size() == 3);
  CHECK(call(session, "doc.steps", {{"doc", doc}})["steps"] == 2);
  const Json state = call(session, "doc.state", {{"doc", doc}});
  checkBlock(state);
  REQUIRE(state["features"].size() == 4);
  const std::vector<std::string> names{"first", "second", "third"};
  for (std::size_t k = 0; k < names.size(); ++k) {
    const Json& held = state["features"][k + 1];
    CHECK(held["type"] == "placeholder");
    CHECK(held["name"] == names[k]);
    CHECK(held["suppressed"] == true);
  }
  CHECK_FALSE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 1.0}, {"dy", 1.0}, {"dz", 1.0}}}, {"suppressed", true}})).empty());
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", doc}})).empty());
  const Json undone = call(session, "doc.state", {{"doc", doc}});
  CHECK(undone["features"].size() == 1);
  checkBlock(undone);
}

TEST_CASE("Load options decide the states of the parts on open, whatever states the assembly was saved in", "[import][assembly][facets][load]") {
  std::string first;
  {
    Session session("test");
    const Json made = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", facetedAssembly()}});
    REQUIRE(errorOf(made).empty());
    first = call(session, "doc.save", {{"doc", made["doc"]}})["content"].get<std::string>();
  }
  // Saved with one part exact and the others lightweight.
  std::string mixed;
  {
    Session session("test");
    const Json opened = call(session, "doc.load", {{"content", first}, {"load", "lightweight"}});
    REQUIRE(errorOf(opened).empty());
    REQUIRE(opened["lightweight"].size() == 3);
    const Json state = call(session, "assembly.state", {{"doc", opened["doc"]}});
    std::vector<std::uint32_t> one;
    for (const Json& part : state["parts"]) {
      if (part["loadState"] == "lightweight" && one.empty()) {
        one.push_back(part["doc"].get<std::uint32_t>());
      }
    }
    REQUIRE(one.size() == 1);
    REQUIRE(errorOf(call(session, "doc.loadState", {{"docs", one}, {"state", "exact"}})).empty());
    mixed = call(session, "doc.save", {{"doc", opened["doc"]}})["content"].get<std::string>();
  }
  for (const char* load : {"lightweight", "exact"}) {
    Session session("test");
    const Json opened = call(session, "doc.load", {{"content", mixed}, {"load", load}});
    REQUIRE(errorOf(opened).empty());
    INFO(load);
    CHECK(opened["lightweight"].size() == (std::string(load) == "lightweight" ? 3U : 0U));
  }
}

TEST_CASE("An invalid solid of a STEP file is repaired and kept, each of its placements alike", "[import]") {
  const TopoDS_Shape box = BRepPrimAPI_MakeBox(10.0, 20.0, 30.0).Solid();
  // The same faces, the first turned the wrong way: the checker refuses the solid.
  BRep_Builder builder;
  TopoDS_Shell shell;
  builder.MakeShell(shell);
  bool first = true;
  for (TopExp_Explorer face(box, TopAbs_FACE); face.More(); face.Next()) {
    builder.Add(shell, first ? face.Current().Reversed() : face.Current());
    first = false;
  }
  shell.Closed(Standard_True);
  TopoDS_Solid broken;
  builder.MakeSolid(broken);
  builder.Add(broken, shell);
  REQUIRE_FALSE(BRepCheck_Analyzer(broken).IsValid());
  gp_Trsf shift;
  shift.SetTranslation(gp_Vec(100.0, 0.0, 0.0));
  TopoDS_Compound both;
  builder.MakeCompound(both);
  builder.Add(both, broken);
  builder.Add(both, broken.Moved(TopLoc_Location(shift)));
  const kernel::detail::HeldImport read = kernel::detail::holdImport(both, "repaired solids of a test");
  REQUIRE(read.pieces.size() == 2);
  CHECK(read.healed == 1);
  for (const TopoDS_Shape& piece : read.pieces) {
    CHECK(BRepCheck_Analyzer(piece).IsValid());
    GProp_GProps props;
    BRepGProp::VolumeProperties(piece, props);
    CHECK_THAT(props.Mass(), WithinRel(10.0 * 20.0 * 30.0, 1e-9));
    BRepGProp::SurfaceProperties(piece, props);
    CHECK_THAT(props.Mass(), WithinRel(2.0 * (10.0 * 20.0 + 20.0 * 30.0 + 10.0 * 30.0), 1e-9));
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(piece, TopAbs_FACE, faces);
    CHECK(faces.Extent() == 6);
    TopTools_IndexedMapOfShape edges;
    TopExp::MapShapes(piece, TopAbs_EDGE, edges);
    CHECK(edges.Extent() == 12);
  }
  GProp_GProps second;
  BRepGProp::VolumeProperties(read.pieces[1], second);
  CHECK_THAT(second.CentreOfMass().X(), WithinRel(105.0, 1e-9));
}

namespace {

std::string stepOf(Session& session, std::uint32_t doc, std::uint32_t schema) {
  protocol::Writer body;
  body.u32(doc);
  body.u32(schema);
  std::uint16_t status = 0;
  const auto response = exchange(session, std::move(body), protocol::Opcode::ExportStep, status);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  if (status != 0) {
    FAIL("the export was refused: " << reader.string());
  }
  const auto text = reader.array<char>();
  return {text.begin(), text.end()};
}

std::size_t countOf(std::string_view text, std::string_view word) {
  std::size_t count = 0;
  for (std::size_t at = text.find(word); at != std::string_view::npos; at = text.find(word, at + word.size())) {
    ++count;
  }
  return count;
}

// The entities of a STEP text, without its header, which dates the file.
std::string entitiesOf(const std::string& text) { return text.substr(text.find("DATA;")); }

}  // namespace

TEST_CASE("An assembly is written to STEP with its products, names and placements, and reads back as the same assembly", "[import][assembly][export]") {
  Session session("test");
  const auto plate = blockPart(session, "plate", 40, 20, 5);
  const auto pin = cylinderPart(session, "pin", 4, 10);
  const std::string plateBody = call(session, "doc.state", {{"doc", plate}})["bodies"][0]["name"].get<std::string>();
  REQUIRE(errorOf(call(session, "body.setAttributes", {{"doc", plate}, {"body", plateBody}, {"attributes", {{"color", {1.0, 0.0, 0.0}}}}})).empty());
  const auto rig = newPart(session, "rig");
  addComponent(session, rig, plate);
  addComponent(session, rig, pin, at(5, 5, 5));
  addComponent(session, rig, pin, {{"origin", {30, 10, 5}}, {"x", {0, 1, 0}}, {"y", {-1, 0, 0}}});
  const Json before = stateOf(session, rig);
  REQUIRE(before["components"].size() == 3);

  for (const std::uint32_t schema : {0U, 1U}) {
    INFO("schema " << schema);
    const std::string text = stepOf(session, rig, schema);
    CHECK(countOf(text, "NEXT_ASSEMBLY_USAGE_OCCURRENCE(") == 3);
    CHECK(countOf(text, "PRODUCT('rig','rig'") == 1);
    CHECK(countOf(text, "PRODUCT('plate','plate'") == 1);
    CHECK(countOf(text, "PRODUCT('pin','pin'") == 1);
    CHECK(text.find("Open CASCADE STEP translator") == std::string::npos);

    Session again("test");
    const Json imported = call(again, "doc.importStep", {{"doc", newPart(again, "into")}, {"content", text}, {"name", "rig.step"}});
    REQUIRE(errorOf(imported).empty());
    REQUIRE(imported["assembly"] == true);
    CHECK(imported["counts"] == Json{{"parts", 2}, {"assemblies", 1}, {"empty", 0}});
    const auto root = imported["doc"].get<std::uint32_t>();
    CHECK(call(again, "doc.state", {{"doc", root}})["part"]["name"] == "rig");
    const Json after = stateOf(again, root);
    REQUIRE(after["components"].size() == 3);
    for (std::size_t k = 0; k < 3; ++k) {
      const Json& was = before["components"][k];
      const Json& is = after["components"][k];
      CHECK(is["name"] == was["name"]);
      CHECK(is["partName"] == was["partName"]);
      for (std::size_t n = 0; n < 16; ++n) {
        CHECK_THAT(is["matrix"][n].get<double>(), WithinAbs(was["matrix"][n].get<double>(), 1e-9));
      }
    }
    CHECK_THAT(after["components"][2]["matrix"][1].get<double>(), WithinAbs(1.0, 1e-9));
    const Json plateState = call(again, "doc.state", {{"doc", docNamed(after, "plate")}});
    REQUIRE(plateState["bodies"].size() == 1);
    CHECK(plateState["bodies"][0]["stats"]["faces"] == 6);
    CHECK(plateState["bodies"][0]["stats"]["edges"] == 12);
    CHECK(plateState["bodies"][0]["stats"]["valid"] == true);
    CHECK(plateState["bodies"][0]["attributes"]["color"] == Json::array({1.0, 0.0, 0.0}));
    CHECK_THAT(volumeOf(again, docNamed(after, "plate")), WithinAbs(4000.0, 1e-6));
    const Json pinState = call(again, "doc.state", {{"doc", docNamed(after, "pin")}});
    REQUIRE(pinState["bodies"].size() == 1);
    CHECK(pinState["bodies"][0]["stats"]["faces"] == 3);
    CHECK(pinState["bodies"][0]["stats"]["valid"] == true);
    CHECK_THAT(volumeOf(again, docNamed(after, "pin")), WithinAbs(pi * 4 * 10, 1e-6));
    const Json all = call(again, "measure.body", {{"doc", root}, {"assembly", true}});
    CHECK_THAT(all["volume"].get<double>(), WithinAbs(4000.0 + 2 * pi * 40, 1e-5));
    CHECK_THAT(all["area"].get<double>(), WithinAbs(2 * (800.0 + 200.0 + 100.0) + 2 * (pi * 4 * 10 + 2 * pi * 4), 1e-5));
  }
}

// The milliseconds of `stage` in the timing lines of the file, summed over its requests; -1 when it never ran.
double stageMs(const std::filesystem::path& file, const std::string& stage) {
  std::ifstream in(file);
  double total = -1.0;
  for (std::string line; std::getline(in, line);) {
    const std::size_t bar = line.find(" | ");
    if (const std::size_t at = bar == std::string::npos ? bar : line.find(" " + stage + " ", bar); at != std::string::npos) {
      total = std::max(total, 0.0) + std::stod(line.substr(at + stage.size() + 2));
    }
  }
  return total;
}

TEST_CASE("Reading the occurrences of a STEP assembly grows with their number, not its square", "[import][assembly][scale]") {
  // A lookup per occurrence that visits every user of its part makes the walk quadratic: decision 471.
  const auto walked = [](int count) {
    Session session("test");
    const auto plate = blockPart(session, "plate", 10, 10, 2);
    const auto top = newPart(session, "top");
    Json components = Json::array();
    for (int k = 0; k < count; ++k) {
      const int row = k / 50;
      components.push_back({{"part", plate}, {"transform", {{"origin", {12.0 * (k % 50), 12.0 * row, 0.0}}}}});
    }
    REQUIRE(call(session, "component.addMany", {{"doc", top}, {"components", components}})["components"].size() == static_cast<std::size_t>(count));
    const std::string text = stepOf(session, top, 0);
    CHECK(countOf(text, "NEXT_ASSEMBLY_USAGE_OCCURRENCE(") == static_cast<std::size_t>(count));
    Session reader("test");
    const auto doc = newPart(reader, "model1");
    const auto log = std::filesystem::temp_directory_path() / ("monge3d-walk-" + std::to_string(::getpid()) + ".log");
    std::filesystem::remove(log);
    const Json imported = [&] {
      struct Target {
        explicit Target(const std::string& file) { timing::setTarget(file); }
        Target(const Target&) = delete;
        Target& operator=(const Target&) = delete;
        ~Target() { timing::setTarget(""); }
      } target(log.string());
      return call(reader, "doc.importStep", {{"doc", doc}, {"content", text}, {"name", "top.step"}});
    }();
    const double ms = stageMs(log, "step.walk");
    std::filesystem::remove(log);
    REQUIRE(errorOf(imported).empty());
    REQUIRE(imported["doc"].is_number());
    const Json state = call(reader, "assembly.state", {{"doc", imported["doc"]}});
    CHECK(state["components"].size() == static_cast<std::size_t>(count));
    REQUIRE(ms >= 0.0);
    return ms;
  };
  const double small = walked(500);
  const double large = walked(2000);
  INFO("step.walk " << small << " ms for 500 occurrences, " << large << " ms for 2000");
  // Four times the occurrences: about four times the walk when linear, sixteen when quadratic.
  CHECK(large < 8.0 * small + 50.0);
}

TEST_CASE("An assembly whose components are all suppressed has no solid to export", "[assembly][export]") {
  Session session("test");
  const auto pin = cylinderPart(session, "pin", 4, 10);
  const auto rig = newPart(session, "rig");
  const auto only = addComponent(session, rig, pin);
  REQUIRE(errorOf(call(session, "component.update", {{"doc", rig}, {"component", only}, {"suppressed", true}})).empty());
  protocol::Writer body;
  body.u32(rig);
  std::uint16_t status = 0;
  const auto response = exchange(session, std::move(body), protocol::Opcode::ExportStep, status);
  REQUIRE(status != 0);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  CHECK(reader.string() == "there is no solid to export");
}

TEST_CASE("A part is written to STEP as a product of its name, the same text at each export", "[export]") {
  Session session("test");
  const auto bracket = blockPart(session, "bracket", 10, 20, 30);
  for (const std::uint32_t schema : {0U, 1U}) {
    INFO("schema " << schema);
    const std::string first = stepOf(session, bracket, schema);
    const std::string second = stepOf(session, bracket, schema);
    CHECK(countOf(first, "PRODUCT('bracket','bracket'") == 1);
    CHECK(first.find("Open CASCADE STEP translator") == std::string::npos);
    CHECK(entitiesOf(first) == entitiesOf(second));
  }
  // Through the writer of colours as well.
  const std::string body = call(session, "doc.state", {{"doc", bracket}})["bodies"][0]["name"].get<std::string>();
  REQUIRE(errorOf(call(session, "body.setAttributes", {{"doc", bracket}, {"body", body}, {"attributes", {{"color", {0.0, 0.0, 1.0}}}}})).empty());
  const std::string coloured = stepOf(session, bracket, 0);
  CHECK(countOf(coloured, "PRODUCT('bracket','bracket'") == 1);
  CHECK(entitiesOf(coloured) == entitiesOf(stepOf(session, bracket, 0)));
}

namespace {

// A part of two bodies: a plate 40 x 20 x 5 at the origin and a cube of 10 beside it, named plate and cube.
std::uint32_t twoBodyPart(Session& session, const std::string& name, bool coloured) {
  const auto part = blockPart(session, name, 40, 20, 5);
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "block"}, {"params", {{"origin", {60.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}}}})).empty());
  const Json bodies = call(session, "doc.state", {{"doc", part}})["bodies"];
  REQUIRE(bodies.size() == 2);
  Json plate = {{"name", "plate"}};
  Json cube = {{"name", "cube"}};
  if (coloured) {
    plate["color"] = {1.0, 0.0, 0.0};
    cube["color"] = {0.0, 0.0, 1.0};
  }
  REQUIRE(errorOf(call(session, "body.setAttributes", {{"doc", part}, {"body", bodies[0]["name"]}, {"attributes", plate}})).empty());
  REQUIRE(errorOf(call(session, "body.setAttributes", {{"doc", part}, {"body", bodies[1]["name"]}, {"attributes", cube}})).empty());
  return part;
}

void checkTwoBodies(const Json& bodies, bool coloured) {
  REQUIRE(bodies.size() == 2);
  CHECK(bodies[0]["attributes"]["name"] == "plate");
  CHECK(bodies[1]["attributes"]["name"] == "cube");
  CHECK_THAT(bodies[0]["stats"]["volume"].get<double>(), WithinRel(4000.0, 1e-9));
  CHECK_THAT(bodies[1]["stats"]["volume"].get<double>(), WithinRel(1000.0, 1e-9));
  for (const Json& body : bodies) {
    CHECK(body["stats"]["faces"] == 6);
    CHECK(body["stats"]["edges"] == 12);
    CHECK(body["stats"]["valid"] == true);
  }
  if (coloured) {
    CHECK(bodies[0]["attributes"]["color"] == Json::array({1.0, 0.0, 0.0}));
    CHECK(bodies[1]["attributes"]["color"] == Json::array({0.0, 0.0, 1.0}));
  } else {
    CHECK_FALSE(bodies[0]["attributes"].contains("color"));
    CHECK_FALSE(bodies[1]["attributes"].contains("color"));
  }
}

}  // namespace

TEST_CASE("A part of two bodies is written as one product of two solids and reads back as one part of the same bodies", "[import][export]") {
  for (const bool coloured : {false, true}) {
    for (const std::uint32_t schema : {0U, 1U}) {
      INFO("coloured " << coloured << ", schema " << schema);
      Session session("test");
      const auto part = twoBodyPart(session, "bracket", coloured);
      const std::string text = stepOf(session, part, schema);
      CHECK(countOf(text, "NEXT_ASSEMBLY_USAGE_OCCURRENCE(") == 0);
      CHECK(countOf(text, "PRODUCT('") == 1);
      CHECK(countOf(text, "PRODUCT('bracket','bracket'") == 1);
      CHECK(countOf(text, "MANIFOLD_SOLID_BREP('plate'") == 1);
      CHECK(countOf(text, "MANIFOLD_SOLID_BREP('cube'") == 1);
      CHECK(countOf(text, "ADVANCED_BREP_SHAPE_REPRESENTATION(") == 1);

      Session again("test");
      const auto into = newPart(again, "model1");
      const Json imported = call(again, "doc.importStep", {{"doc", into}, {"content", text}, {"name", "bracket.step"}});
      REQUIRE(errorOf(imported).empty());
      CHECK(imported["assembly"] == false);
      checkTwoBodies(call(again, "doc.state", {{"doc", into}})["bodies"], coloured);
    }
  }
}

TEST_CASE("An assembly holding a part of two bodies stays an assembly through STEP, the part keeping both bodies", "[import][assembly][export]") {
  Session session("test");
  const auto bracket = twoBodyPart(session, "bracket", true);
  const auto pin = cylinderPart(session, "pin", 4, 10);
  const auto rig = newPart(session, "rig");
  addComponent(session, rig, bracket);
  addComponent(session, rig, pin, at(5, 5, 5));
  const std::string text = stepOf(session, rig, 0);
  CHECK(countOf(text, "NEXT_ASSEMBLY_USAGE_OCCURRENCE(") == 2);
  CHECK(countOf(text, "PRODUCT('") == 3);

  Session again("test");
  const Json imported = call(again, "doc.importStep", {{"doc", newPart(again, "into")}, {"content", text}, {"name", "rig.step"}});
  REQUIRE(errorOf(imported).empty());
  REQUIRE(imported["assembly"] == true);
  CHECK(imported["counts"] == Json{{"parts", 2}, {"assemblies", 1}, {"empty", 0}});
  const Json after = stateOf(again, imported["doc"].get<std::uint32_t>());
  REQUIRE(after["components"].size() == 2);
  const Json bodies = call(again, "doc.state", {{"doc", docNamed(after, "bracket")}})["bodies"];
  REQUIRE(bodies.size() == 2);
  CHECK_THAT(bodies[0]["stats"]["volume"].get<double>(), WithinRel(4000.0, 1e-9));
  CHECK_THAT(bodies[1]["stats"]["volume"].get<double>(), WithinRel(1000.0, 1e-9));
  CHECK(bodies[0]["attributes"]["color"] == Json::array({1.0, 0.0, 0.0}));
  CHECK(bodies[1]["attributes"]["color"] == Json::array({0.0, 0.0, 1.0}));
}
