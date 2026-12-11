// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <map>
#include <string>
#include <unistd.h>
#include <vector>

#include <STEPCAFControl_Reader.hxx>
#include <TCollection_HAsciiString.hxx>
#include <TDF_LabelSequence.hxx>
#include <TDocStd_Document.hxx>
#include <XCAFApp_Application.hxx>
#include <XCAFDimTolObjects_DatumObject.hxx>
#include <XCAFDimTolObjects_DimensionObject.hxx>
#include <XCAFDimTolObjects_GeomToleranceObject.hxx>
#include <XCAFDoc_Datum.hxx>
#include <XCAFDoc_DimTolTool.hxx>
#include <XCAFDoc_Dimension.hxx>
#include <XCAFDoc_DocumentTool.hxx>
#include <XCAFDoc_GeomTolerance.hxx>

#include "assembly_support.hpp"

using namespace assembled;

namespace {

// A PMI laid out by the engine and kept in the part, as the PMI dialogs keep one.
void keep(Session& session, std::uint32_t doc, Json request, const std::string& name) {
  const Json laid = call(session, "pmi.lay", {{"doc", doc}, {"pmi", request}});
  REQUIRE(errorOf(laid).empty());
  Json kept = laid;
  for (const char* key : {"laid", "planes", "alternate", "value"}) {
    kept.erase(key);
  }
  kept["plane"].erase("yAxis");
  kept["name"] = name;
  kept["views"] = Json::array({"Trimetric"});
  const Json saved = call(session, "pmi.save", {{"doc", doc}, {"pmi", kept}});
  INFO(saved.dump());
  REQUIRE(errorOf(saved).empty());
}

// A block of 40 x 25 x 20 and, apart from it, a cylinder of diameter 8 standing on (0, 0, 30), with a
// dimension of each kind, a datum feature symbol, two feature control frames and a note.
std::uint32_t annotatedPart(Session& session) {
  const auto doc = blockPart(session, "plate", 40.0, 25.0, 20.0);
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "cylinder"}, {"params", {{"diameter", 8.0}, {"height", 5.0}, {"point", {0.0, 0.0, 30.0}}}}})).empty());
  keep(session, doc,
       {{"type", "linear"}, {"method", "inferred"}, {"refs", Json::array({face("box:1:zmin"), face("box:1:zmax")})}, {"tolerance", {{"type", "bilateral"}, {"upper", 0.2}, {"lower", -0.1}}},
        {"precision", 2}},
       "Linear (1)");
  keep(session, doc, {{"type", "radial"}, {"method", "diameter"}, {"refs", Json::array({face("cylinder:2:wall")})}, {"tolerance", {{"type", "equalBilateral"}, {"upper", 0.05}}}}, "Radial (1)");
  keep(session, doc, {{"type", "datumFeature"}, {"letter", "A"}, {"refs", Json::array({face("box:1:zmin")})}}, "Datum Feature Symbol (1)");
  keep(session, doc, {{"type", "featureControlFrame"}, {"characteristic", "parallelism"}, {"tolerance", "0.05"}, {"datums", Json::array({{{"letter", "A"}}})}, {"refs", Json::array({face("box:1:zmax")})}},
       "Feature Control Frame (1)");
  keep(session, doc,
       {{"type", "featureControlFrame"}, {"characteristic", "position"}, {"zone", "diameter"}, {"tolerance", "0.1"}, {"material", "M"}, {"datums", Json::array({{{"letter", "A"}}})},
        {"refs", Json::array({face("cylinder:2:wall")})}},
       "Feature Control Frame (2)");
  keep(session, doc, {{"type", "note"}, {"text", "BREAK EDGES"}, {"refs", Json::array()}}, "Note (1)");
  return doc;
}

std::string exported(Session& session, std::uint32_t doc, std::optional<std::uint32_t> schema) {
  protocol::Writer body;
  body.u32(doc);
  if (schema) {
    body.u32(*schema);
  }
  std::uint16_t status = 0;
  const auto response = exchange(session, std::move(body), protocol::Opcode::ExportStep, status);
  REQUIRE(status == 0);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  const auto text = reader.array<char>();
  return {text.begin(), text.end()};
}

std::string nameOf(const Handle(TCollection_HAsciiString) & name) { return name.IsNull() ? std::string() : std::string(name->ToCString()); }

// What Open CASCADE's own reader finds in a STEP text: the XCAF document, closed when this goes.
struct Read {
  Handle(TDocStd_Document) document;
  Handle(XCAFDoc_DimTolTool) dimtol;

  explicit Read(const std::string& text) {
    const auto file = std::filesystem::temp_directory_path() / ("step-pmi-" + std::to_string(::getpid()) + ".step");
    std::ofstream(file, std::ios::binary) << text;
    XCAFApp_Application::GetApplication()->NewDocument("BinXCAF", document);
    STEPCAFControl_Reader reader;
    reader.SetGDTMode(Standard_True);
    const bool read = reader.ReadFile(file.string().c_str()) == IFSelect_RetDone && reader.Transfer(document);
    std::filesystem::remove(file);
    REQUIRE(read);
    dimtol = XCAFDoc_DocumentTool::DimTolTool(document->Main());
  }
  ~Read() {
    document->Main().Root().ForgetAllAttributes(Standard_True);
    XCAFApp_Application::GetApplication()->Close(document);
  }
  Read(const Read&) = delete;
  Read& operator=(const Read&) = delete;

  int shapes(const TDF_Label& label, bool second = false) const {
    TDF_LabelSequence a;
    TDF_LabelSequence b;
    dimtol->GetRefShapeLabel(label, a, b);
    return second ? b.Length() : a.Length();
  }
};

}  // namespace

TEST_CASE("the PMI of a part is written to STEP AP242 with its meaning, which Open CASCADE's reader reads back") {
  Session session{"test"};
  const auto doc = annotatedPart(session);
  CHECK(exported(session, doc, std::nullopt).find("DIMENSIONAL_") == std::string::npos);
  CHECK(exported(session, doc, 1).find("DIMENSIONAL_") == std::string::npos);
  const std::string text = exported(session, doc, 3);
  CHECK(text.find("AP242_MANAGED_MODEL_BASED_3D_ENGINEERING") != std::string::npos);
  // The decimals are written as the format of the value; Open CASCADE 7.6 does not read them back.
  CHECK(text.find("'NR2 2.2'") != std::string::npos);
  const Read read(text);

  TDF_LabelSequence labels;
  read.dimtol->GetDimensionLabels(labels);
  std::map<XCAFDimTolObjects_DimensionType, TDF_Label> dimensions;
  for (Standard_Integer k = 1; k <= labels.Length(); ++k) {
    Handle(XCAFDoc_Dimension) attribute;
    REQUIRE(labels.Value(k).FindAttribute(XCAFDoc_Dimension::GetID(), attribute));
    dimensions[attribute->GetObject()->GetType()] = labels.Value(k);
  }
  REQUIRE(dimensions.size() == 2);
  REQUIRE(dimensions.contains(XCAFDimTolObjects_DimensionType_Location_LinearDistance));
  REQUIRE(dimensions.contains(XCAFDimTolObjects_DimensionType_Size_Diameter));
  Handle(XCAFDoc_Dimension) linear;
  dimensions[XCAFDimTolObjects_DimensionType_Location_LinearDistance].FindAttribute(XCAFDoc_Dimension::GetID(), linear);
  const Handle(XCAFDimTolObjects_DimensionObject) distance = linear->GetObject();
  CHECK_THAT(distance->GetValue(), WithinAbs(20.0, 1e-9));
  REQUIRE(distance->IsDimWithPlusMinusTolerance());
  CHECK_THAT(distance->GetUpperTolValue(), WithinAbs(0.2, 1e-12));
  CHECK_THAT(distance->GetLowerTolValue(), WithinAbs(0.1, 1e-12));
  CHECK(distance->HasPlane());
  CHECK(read.shapes(dimensions[XCAFDimTolObjects_DimensionType_Location_LinearDistance]) == 1);
  CHECK(read.shapes(dimensions[XCAFDimTolObjects_DimensionType_Location_LinearDistance], true) == 1);
  Handle(XCAFDoc_Dimension) radial;
  dimensions[XCAFDimTolObjects_DimensionType_Size_Diameter].FindAttribute(XCAFDoc_Dimension::GetID(), radial);
  CHECK_THAT(radial->GetObject()->GetValue(), WithinAbs(8.0, 1e-9));
  CHECK_THAT(radial->GetObject()->GetUpperTolValue(), WithinAbs(0.05, 1e-12));
  CHECK_THAT(radial->GetObject()->GetLowerTolValue(), WithinAbs(0.05, 1e-12));
  CHECK(read.shapes(dimensions[XCAFDimTolObjects_DimensionType_Size_Diameter]) == 1);
  CHECK(read.shapes(dimensions[XCAFDimTolObjects_DimensionType_Size_Diameter], true) == 0);

  labels.Clear();
  read.dimtol->GetGeomToleranceLabels(labels);
  std::map<XCAFDimTolObjects_GeomToleranceType, TDF_Label> tolerances;
  for (Standard_Integer k = 1; k <= labels.Length(); ++k) {
    Handle(XCAFDoc_GeomTolerance) attribute;
    REQUIRE(labels.Value(k).FindAttribute(XCAFDoc_GeomTolerance::GetID(), attribute));
    tolerances[attribute->GetObject()->GetType()] = labels.Value(k);
  }
  REQUIRE(tolerances.size() == 2);
  REQUIRE(tolerances.contains(XCAFDimTolObjects_GeomToleranceType_Parallelism));
  REQUIRE(tolerances.contains(XCAFDimTolObjects_GeomToleranceType_Position));
  for (const auto& [type, label] : tolerances) {
    Handle(XCAFDoc_GeomTolerance) attribute;
    label.FindAttribute(XCAFDoc_GeomTolerance::GetID(), attribute);
    const Handle(XCAFDimTolObjects_GeomToleranceObject) tolerance = attribute->GetObject();
    const bool position = type == XCAFDimTolObjects_GeomToleranceType_Position;
    CHECK_THAT(tolerance->GetValue(), WithinAbs(position ? 0.1 : 0.05, 1e-12));
    CHECK(tolerance->GetTypeOfValue() == (position ? XCAFDimTolObjects_GeomToleranceTypeValue_Diameter : XCAFDimTolObjects_GeomToleranceTypeValue_None));
    CHECK(tolerance->GetMaterialRequirementModifier() == (position ? XCAFDimTolObjects_GeomToleranceMatReqModif_M : XCAFDimTolObjects_GeomToleranceMatReqModif_None));
    CHECK(read.shapes(label) == 1);
    TDF_LabelSequence datums;
    read.dimtol->GetDatumWithObjectOfTolerLabels(label, datums);
    REQUIRE(datums.Length() == 1);
    Handle(XCAFDoc_Datum) datum;
    REQUIRE(datums.Value(1).FindAttribute(XCAFDoc_Datum::GetID(), datum));
    CHECK(nameOf(datum->GetObject()->GetName()) == "A");
    CHECK(datum->GetObject()->GetPosition() == 1);
  }

  labels.Clear();
  read.dimtol->GetDatumLabels(labels);
  int onFaces = 0;
  for (Standard_Integer k = 1; k <= labels.Length(); ++k) {
    Handle(XCAFDoc_Datum) datum;
    REQUIRE(labels.Value(k).FindAttribute(XCAFDoc_Datum::GetID(), datum));
    CHECK(nameOf(datum->GetObject()->GetName()) == "A");
    if (read.shapes(labels.Value(k)) > 0) {
      CHECK(read.shapes(labels.Value(k)) == 1);
      ++onFaces;
    }
  }
  CHECK(onFaces >= 1);
}

TEST_CASE("a PMI on a specified annotation plane goes to STEP AP242 on that plane and comes back on it") {
  Session session{"test"};
  const auto doc = blockPart(session, "plate", 40.0, 25.0, 20.0);
  const Json laid = call(session, "pmi.lay", {{"doc", doc}, {"pmi", {{"type", "linear"}, {"method", "inferred"}, {"refs", Json::array({face("box:1:zmin"), face("box:1:zmax")})}, {"planeOn", face("box:1:ymin")}}}});
  REQUIRE(errorOf(laid).empty());
  CHECK_THAT(std::abs(laid["plane"]["normal"][1].get<double>()), WithinAbs(1.0, 1e-12));
  keep(session, doc, {{"type", "linear"}, {"method", "inferred"}, {"refs", Json::array({face("box:1:zmin"), face("box:1:zmax")})}, {"planeOn", face("box:1:ymin")}}, "Linear (1)");
  const std::string text = exported(session, doc, 3);
  const auto into = newPart(session, "copy");
  REQUIRE(errorOf(call(session, "doc.importStep", {{"doc", into}, {"content", text}})).empty());
  const Json listed = call(session, "pmi.list", {{"doc", into}})["pmi"];
  REQUIRE(listed.size() == 1);
  INFO(listed[0].dump());
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK_THAT(std::abs(listed[0]["plane"]["normal"][k].get<double>()), WithinAbs(std::abs(laid["plane"]["normal"][k].get<double>()), 1e-9));
  }
  CHECK_THAT(listed[0]["plane"]["origin"][1].get<double>(), WithinAbs(laid["plane"]["origin"][1].get<double>(), 1e-6));
  CHECK_THAT(listed[0]["value"].get<double>(), WithinAbs(20.0, 1e-9));
}

TEST_CASE("the PMI of a STEP AP242 file come back as PMI of the part it is imported into") {
  Session session{"test"};
  const std::string text = exported(session, annotatedPart(session), 3);
  const auto into = newPart(session, "copy");
  const Json imported = call(session, "doc.importStep", {{"doc", into}, {"content", text}});
  INFO(imported.dump());
  REQUIRE(errorOf(imported).empty());
  CHECK(imported["pmi"] == Json({{"read", 5}, {"skipped", 0}}));
  CHECK(call(session, "doc.state", {{"doc", into}})["bodies"].size() == 2);
  const Json listed = call(session, "pmi.list", {{"doc", into}})["pmi"];
  REQUIRE(listed.size() == 5);
  std::map<std::string, Json> byType;
  int frames = 0;
  for (const Json& pmi : listed) {
    INFO(pmi.dump());
    CHECK_FALSE(pmi.contains("error"));
    CHECK_FALSE(pmi.contains("retained"));
    if (pmi["type"] == "featureControlFrame") {
      byType[pmi["characteristic"].get<std::string>()] = pmi;
      ++frames;
    } else {
      byType[pmi["type"].get<std::string>()] = pmi;
    }
  }
  CHECK(frames == 2);
  CHECK_THAT(byType["linear"]["value"].get<double>(), WithinAbs(20.0, 1e-9));
  CHECK(byType["linear"]["tolerance"]["type"] == "bilateral");
  CHECK_THAT(byType["linear"]["tolerance"]["upper"].get<double>(), WithinAbs(0.2, 1e-12));
  CHECK_THAT(byType["linear"]["tolerance"]["lower"].get<double>(), WithinAbs(-0.1, 1e-12));
  CHECK(byType["linear"]["refs"].size() == 2);
  CHECK(byType["radial"]["method"] == "diameter");
  CHECK_THAT(byType["radial"]["value"].get<double>(), WithinAbs(8.0, 1e-9));
  CHECK(byType["radial"]["tolerance"]["type"] == "equalBilateral");
  CHECK_THAT(byType["radial"]["tolerance"]["upper"].get<double>(), WithinAbs(0.05, 1e-12));
  CHECK(byType["datumFeature"]["letter"] == "A");
  CHECK(byType["datumFeature"]["refs"].size() == 1);
  CHECK(byType["parallelism"]["tolerance"] == "0.05");
  CHECK(byType["parallelism"]["datums"] == Json::array({{{"letter", "A"}}}));
  CHECK(byType["position"]["zone"] == "diameter");
  CHECK(byType["position"]["material"] == "M");
  CHECK(byType["position"]["tolerance"] == "0.1");
}

TEST_CASE("the modifiers and stacked rows of a frame go to STEP AP242 and come back; what the file cannot carry is left out") {
  Session session{"test"};
  const auto doc = blockPart(session, "plate", 40.0, 25.0, 20.0);
  keep(session, doc, {{"type", "datumFeature"}, {"letter", "A"}, {"refs", Json::array({face("box:1:zmin")})}}, "Datum Feature Symbol (1)");
  keep(session, doc,
       {{"type", "featureControlFrame"}, {"characteristic", "parallelism"}, {"tolerance", "0.1"}, {"freeState", true}, {"datums", Json::array({{{"letter", "A"}}})},
        {"segments", Json::array({{{"characteristic", "flatness"}, {"tolerance", "0.02"}, {"cz", true}}})}, {"refs", Json::array({face("box:1:zmax")})}},
       "Feature Control Frame (1)");
  // Not carried: a projected zone, all around, a composite frame, a datum target.
  keep(session, doc, {{"type", "featureControlFrame"}, {"characteristic", "surfaceProfile"}, {"tolerance", "0.3"}, {"around", "allAround"}, {"refs", Json::array({face("box:1:xmin")})}},
       "Feature Control Frame (4)");
  keep(session, doc, {{"type", "featureControlFrame"}, {"characteristic", "perpendicularity"}, {"tolerance", "0.05"}, {"projected", "10"}, {"datums", Json::array({{{"letter", "A"}}})},
                      {"refs", Json::array({face("box:1:xmax")})}},
       "Feature Control Frame (2)");
  keep(session, doc,
       {{"type", "featureControlFrame"}, {"characteristic", "position"}, {"tolerance", "0.2"}, {"datums", Json::array({{{"letter", "A"}}})}, {"composite", true},
        {"segments", Json::array({{{"tolerance", "0.1"}, {"datums", Json::array({{{"letter", "A"}}})}}})}, {"refs", Json::array({face("box:1:ymax")})}},
       "Feature Control Frame (3)");
  keep(session, doc, {{"type", "datumTarget"}, {"letter", "B"}, {"number", 1}, {"target", "point"}, {"refs", Json::array({face("box:1:ymin")})}}, "Datum Target (1)");

  const std::string text = exported(session, doc, 3);
  const auto into = newPart(session, "copy");
  const Json imported = call(session, "doc.importStep", {{"doc", into}, {"content", text}});
  INFO(imported.dump());
  REQUIRE(errorOf(imported).empty());
  CHECK(imported["pmi"]["read"] == 3);
  const Json listed = call(session, "pmi.list", {{"doc", into}})["pmi"];
  std::map<std::string, Json> frames;
  for (const Json& pmi : listed) {
    if (pmi["type"] == "featureControlFrame") {
      frames[pmi["characteristic"].get<std::string>()] = pmi;
    }
  }
  REQUIRE(frames.size() == 2);
  CHECK(frames["parallelism"]["freeState"] == true);
  CHECK_FALSE(frames["parallelism"].contains("cz"));
  CHECK(frames["flatness"]["cz"] == true);
  CHECK(frames["flatness"]["tolerance"] == "0.02");
  CHECK(frames["flatness"]["refs"] == frames["parallelism"]["refs"]);
}

TEST_CASE("angular, thickness and ordinate PMI dimensions go to STEP AP242") {
  Session session{"test"};
  const auto doc = blockPart(session, "plate", 40.0, 25.0, 20.0);
  keep(session, doc, {{"type", "angular"}, {"method", "angular"}, {"refs", Json::array({face("box:1:xmin"), face("box:1:zmax")})}, {"precision", 1}}, "Angular (1)");
  keep(session, doc, {{"type", "thickness"}, {"method", "thickness"}, {"refs", Json::array({face("box:1:zmin"), face("box:1:zmax")})}}, "Thickness (1)");
  keep(session, doc, {{"type", "ordinate"}, {"method", "horizontal"}, {"refs", Json::array({face("box:1:xmin"), face("box:1:xmax")})}}, "Ordinate (1)");

  const std::string text = exported(session, doc, 3);
  const Read read(text);
  TDF_LabelSequence labels;
  read.dimtol->GetDimensionLabels(labels);
  std::multimap<XCAFDimTolObjects_DimensionType, double> values;
  for (Standard_Integer k = 1; k <= labels.Length(); ++k) {
    Handle(XCAFDoc_Dimension) attribute;
    REQUIRE(labels.Value(k).FindAttribute(XCAFDoc_Dimension::GetID(), attribute));
    values.emplace(attribute->GetObject()->GetType(), attribute->GetObject()->GetValue());
    CHECK(read.shapes(labels.Value(k)) == 1);
    CHECK(read.shapes(labels.Value(k), true) == 1);
  }
  REQUIRE(values.size() == 3);
  REQUIRE(values.count(XCAFDimTolObjects_DimensionType_Location_Angular) == 1);
  CHECK_THAT(values.find(XCAFDimTolObjects_DimensionType_Location_Angular)->second, WithinAbs(90.0, 1e-9));
  REQUIRE(values.count(XCAFDimTolObjects_DimensionType_Location_LinearDistance) == 2);
  std::vector<double> distances;
  for (auto [it, end] = values.equal_range(XCAFDimTolObjects_DimensionType_Location_LinearDistance); it != end; ++it) {
    distances.push_back(it->second);
  }
  std::sort(distances.begin(), distances.end());
  CHECK_THAT(distances[0], WithinAbs(20.0, 1e-9));
  CHECK_THAT(distances[1], WithinAbs(40.0, 1e-9));

  // The two distances and the angle come back, the angle with both its faces.
  const auto into = newPart(session, "copy");
  const Json imported = call(session, "doc.importStep", {{"doc", into}, {"content", text}});
  INFO(imported.dump());
  REQUIRE(errorOf(imported).empty());
  CHECK(imported["pmi"] == Json({{"read", 3}, {"skipped", 0}}));
}
