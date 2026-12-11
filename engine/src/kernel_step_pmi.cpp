// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"

#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepExtrema_DistShapeShape.hxx>
#include <NCollection_DataMap.hxx>
#include <Precision.hxx>
#include <TColStd_HArray1OfReal.hxx>
#include <TCollection_HAsciiString.hxx>
#include <TDF_LabelSequence.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopTools_ShapeMapHasher.hxx>
#include <TopoDS_Compound.hxx>
#include <XCAFApp_Application.hxx>
#include <XCAFDimTolObjects_DatumModifiersSequence.hxx>
#include <XCAFDimTolObjects_DatumObject.hxx>
#include <XCAFDimTolObjects_DimensionObject.hxx>
#include <XCAFDimTolObjects_GeomToleranceModifiersSequence.hxx>
#include <XCAFDimTolObjects_GeomToleranceObject.hxx>
#include <XCAFDoc_Datum.hxx>
#include <XCAFDoc_DimTolTool.hxx>
#include <XCAFDoc_Dimension.hxx>
#include <XCAFDoc_DocumentTool.hxx>
#include <XCAFDoc_GeomTolerance.hxx>
#include <XCAFDoc_ShapeTool.hxx>
#include <gp_Ax2.hxx>

#include <numbers>

namespace kernel::detail {

namespace {

constexpr std::array<std::pair<const char*, XCAFDimTolObjects_GeomToleranceType>, 14> characteristics{{
    {"straightness", XCAFDimTolObjects_GeomToleranceType_Straightness},
    {"flatness", XCAFDimTolObjects_GeomToleranceType_Flatness},
    {"circularity", XCAFDimTolObjects_GeomToleranceType_CircularityOrRoundness},
    {"cylindricity", XCAFDimTolObjects_GeomToleranceType_Cylindricity},
    {"lineProfile", XCAFDimTolObjects_GeomToleranceType_ProfileOfLine},
    {"surfaceProfile", XCAFDimTolObjects_GeomToleranceType_ProfileOfSurface},
    {"parallelism", XCAFDimTolObjects_GeomToleranceType_Parallelism},
    {"perpendicularity", XCAFDimTolObjects_GeomToleranceType_Perpendicularity},
    {"angularity", XCAFDimTolObjects_GeomToleranceType_Angularity},
    {"position", XCAFDimTolObjects_GeomToleranceType_Position},
    {"concentricity", XCAFDimTolObjects_GeomToleranceType_Concentricity},
    {"symmetry", XCAFDimTolObjects_GeomToleranceType_Symmetry},
    {"circularRunout", XCAFDimTolObjects_GeomToleranceType_CircularRunout},
    {"totalRunout", XCAFDimTolObjects_GeomToleranceType_TotalRunout},
}};

Handle(TCollection_HAsciiString) text(const std::string& value) { return new TCollection_HAsciiString(value.c_str()); }

gp_Pnt pointOf(const std::array<double, 3>& p) { return {p[0], p[1], p[2]}; }
std::array<double, 3> arrayOf(const gp_XYZ& p) { return {p.X(), p.Y(), p.Z()}; }

// The edges written of an edge of the solid given: those lying on it from end to end, which the healing for
// the writer may have cut, or none.
std::vector<TopoDS_Shape> edgeImages(const StepWrittenSolid& solid, std::uint32_t id) {
  TopTools_IndexedMapOfShape given;
  TopExp::MapShapes(solid.given, TopAbs_EDGE, given);
  if (id < 1 || id > static_cast<std::uint32_t>(given.Extent())) {
    return {};
  }
  const TopoDS_Edge edge = TopoDS::Edge(given(static_cast<int>(id)));
  if (solid.written.IsSame(solid.given)) {
    return {edge};
  }
  const double tolerance = 1e-6 + BRep_Tool::Tolerance(edge);
  const auto onEdge = [&](const gp_Pnt& p) {
    BRepExtrema_DistShapeShape distance(BRepBuilderAPI_MakeVertex(p).Vertex(), edge);
    return distance.IsDone() && distance.Value() <= tolerance;
  };
  TopTools_IndexedMapOfShape written;
  TopExp::MapShapes(solid.written, TopAbs_EDGE, written);
  std::vector<TopoDS_Shape> found;
  for (int k = 1; k <= written.Extent(); ++k) {
    const TopoDS_Edge& candidate = TopoDS::Edge(written(k));
    if (BRep_Tool::Degenerated(candidate)) {
      continue;
    }
    const BRepAdaptor_Curve curve(candidate);
    const double first = curve.FirstParameter();
    const double last = curve.LastParameter();
    if (onEdge(curve.Value(first)) && onEdge(curve.Value(0.5 * (first + last))) && onEdge(curve.Value(last))) {
      found.push_back(candidate);
    }
  }
  return found;
}

// The labels of the faces and edges written of `targets`; nothing when one of them is not found.
std::optional<TDF_LabelSequence> labelsOf(const Handle(XCAFDoc_ShapeTool) & tool, const std::vector<StepWrittenSolid>& solids, const std::vector<StepPmiTarget>& targets) {
  TDF_LabelSequence labels;
  for (const StepPmiTarget& target : targets) {
    if (target.solid >= solids.size()) {
      return std::nullopt;
    }
    const StepWrittenSolid& solid = solids[target.solid];
    std::vector<TopoDS_Shape> images;
    if (target.edge) {
      images = edgeImages(solid, target.id);
    } else if (target.id >= 1 && target.id <= solid.faces.size()) {
      images = solid.faces[target.id - 1];
    }
    if (images.empty()) {
      return std::nullopt;
    }
    for (const TopoDS_Shape& image : images) {
      const TDF_Label label = tool->AddSubShape(solid.label, image);
      if (label.IsNull()) {
        return std::nullopt;
      }
      labels.Append(label);
    }
  }
  return labels;
}

// What a PMI is drawn with, as the presentation of the file takes it: its polylines as straight edges.
TopoDS_Shape presentationOf(const StepPmi& pmi) {
  TopoDS_Compound all;
  BRep_Builder builder;
  builder.MakeCompound(all);
  bool any = false;
  for (const auto& line : pmi.lines) {
    for (std::size_t k = 1; k < line.size(); ++k) {
      const gp_Pnt a = pointOf(line[k - 1]);
      const gp_Pnt b = pointOf(line[k]);
      if (a.Distance(b) > Precision::Confusion()) {
        builder.Add(all, BRepBuilderAPI_MakeEdge(a, b).Edge());
        any = true;
      }
    }
  }
  return any ? TopoDS_Shape(all) : TopoDS_Shape();
}

// The plane, text point and presentation of a PMI, on any of the three kinds of object.
template <typename Object>
void present(const Handle(Object) & object, const StepPmi& pmi, const char* name) {
  if (pmi.plane) {
    const Frame& plane = *pmi.plane;
    object->SetPlane(gp_Ax2(pointOf(plane.origin), gp_Dir(plane.normal[0], plane.normal[1], plane.normal[2]), gp_Dir(plane.x[0], plane.x[1], plane.x[2])));
  }
  if (pmi.text) {
    object->SetPointTextAttach(pointOf(*pmi.text));
  }
  if (const TopoDS_Shape lines = presentationOf(pmi); !lines.IsNull()) {
    object->SetPresentation(lines, text(name));
  }
}

std::optional<XCAFDimTolObjects_DimensionType> dimensionType(const std::string& dimension) {
  if (dimension == "distance") {
    return XCAFDimTolObjects_DimensionType_Location_LinearDistance;
  }
  if (dimension == "length") {
    return XCAFDimTolObjects_DimensionType_Size_CurveLength;
  }
  if (dimension == "diameter") {
    return XCAFDimTolObjects_DimensionType_Size_Diameter;
  }
  if (dimension == "radius") {
    return XCAFDimTolObjects_DimensionType_Size_Radius;
  }
  if (dimension == "angle") {
    return XCAFDimTolObjects_DimensionType_Location_Angular;
  }
  return std::nullopt;
}

int integerDigits(double value) {
  const double whole = std::floor(std::abs(value));
  return whole < 1.0 ? 1 : static_cast<int>(std::floor(std::log10(whole))) + 1;
}

constexpr std::array<std::pair<const char*, XCAFDimTolObjects_GeomToleranceModif>, 4> toleranceModifiers{{
    {"commonZone", XCAFDimTolObjects_GeomToleranceModif_Common_Zone},
    {"freeState", XCAFDimTolObjects_GeomToleranceModif_Free_State},
    {"allAround", XCAFDimTolObjects_GeomToleranceModif_All_Around},
    {"allOver", XCAFDimTolObjects_GeomToleranceModif_All_Over},
}};

std::optional<XCAFDimTolObjects_GeomToleranceModif> toleranceModifier(const std::string& name) {
  for (const auto& [known, value] : toleranceModifiers) {
    if (name == known) {
      return value;
    }
  }
  return std::nullopt;
}

Handle(XCAFDimTolObjects_DatumObject) datumObject(const std::string& letter, int position, const std::string& material) {
  Handle(XCAFDimTolObjects_DatumObject) object = new XCAFDimTolObjects_DatumObject();
  object->SetName(text(letter));
  if (position > 0) {
    object->SetPosition(position);
  }
  if (material == "M") {
    object->AddModifier(XCAFDimTolObjects_DatumSingleModif_MaximumMaterialRequirement);
  } else if (material == "L") {
    object->AddModifier(XCAFDimTolObjects_DatumSingleModif_LeastMaterialRequirement);
  }
  return object;
}

}  // namespace

void addStepPmi(const Handle(TDocStd_Document) & document, const std::vector<StepWrittenSolid>& solids, std::span<const StepPmi> pmi) {
  if (solids.empty()) {
    return;
  }
  const Handle(XCAFDoc_ShapeTool) tool = XCAFDoc_DocumentTool::ShapeTool(document->Main());
  const Handle(XCAFDoc_DimTolTool) dimtol = XCAFDoc_DocumentTool::DimTolTool(document->Main());
  const double factor = solids.front().values;
  // The writer keeps the first datum of a letter it meets and finds the datums of a tolerance by their letter:
  // the datum features go first, so that a letter is written on its faces.
  for (const StepPmi& one : pmi) {
    if (one.kind != StepPmi::Kind::Datum) {
      continue;
    }
    const auto labels = labelsOf(tool, solids, one.first);
    if (!labels || labels->IsEmpty()) {
      continue;
    }
    Handle(XCAFDimTolObjects_DatumObject) object = datumObject(one.letter, 0, "");
    present(object, one, "datum");
    const TDF_Label label = dimtol->AddDatum();
    XCAFDoc_Datum::Set(label)->SetObject(object);
    dimtol->SetDatum(*labels, label);
  }
  bool dimensioned = false;
  for (const StepPmi& one : pmi) {
    const auto type = dimensionType(one.dimension);
    if (one.kind != StepPmi::Kind::Dimension || !type) {
      continue;
    }
    const auto first = labelsOf(tool, solids, one.first);
    const auto second = labelsOf(tool, solids, one.second);
    const bool angle = *type == XCAFDimTolObjects_DimensionType_Location_Angular;
    if (!first || !second || first->IsEmpty() || ((*type == XCAFDimTolObjects_DimensionType_Location_LinearDistance || angle) && second->IsEmpty())) {
      continue;
    }
    Handle(XCAFDimTolObjects_DimensionObject) object = new XCAFDimTolObjects_DimensionObject();
    object->SetType(*type);
    // The writer labels the numbers of a dimension with the plane angle unit of the file, the radian, and
    // the reader turns them back into degrees; lengths take the unit of the file.
    const double unitFactor = angle ? std::numbers::pi / 180.0 : factor;
    const double value = one.value * unitFactor;
    if (!one.deviations) {
      object->SetValue(value);
    } else if (one.limits) {
      Handle(TColStd_HArray1OfReal) limits = new TColStd_HArray1OfReal(1, 2);
      limits->SetValue(1, value + (*one.deviations)[0] * unitFactor);
      limits->SetValue(2, value + (*one.deviations)[1] * unitFactor);
      object->SetValues(limits);
    } else {
      // The object keeps the lower deviation as how far below the value it goes, which the writer writes negated.
      Handle(TColStd_HArray1OfReal) values = new TColStd_HArray1OfReal(1, 3);
      values->SetValue(1, value);
      values->SetValue(2, -(*one.deviations)[0] * unitFactor);
      values->SetValue(3, (*one.deviations)[1] * unitFactor);
      object->SetValues(values);
    }
    if (one.decimals) {
      object->SetNbOfDecimalPlaces(integerDigits(value), *one.decimals);
    }
    const char* name = one.dimension == "diameter" ? "diameter dimension" : one.dimension == "radius" ? "radial dimension" : angle ? "angular dimension" : "linear dimension";
    present(object, one, name);
    const TDF_Label label = dimtol->AddDimension();
    XCAFDoc_Dimension::Set(label)->SetObject(object);
    dimtol->SetDimension(*first, *second, label);
    dimensioned = true;
  }
  bool toleranced = false;
  std::optional<TDF_Label> firstTolerated;
  for (const StepPmi& one : pmi) {
    if (one.kind != StepPmi::Kind::Tolerance) {
      continue;
    }
    const auto found = std::find_if(characteristics.begin(), characteristics.end(), [&](const auto& pair) { return one.characteristic == pair.first; });
    const auto labels = labelsOf(tool, solids, one.first);
    if (found == characteristics.end() || !labels || labels->IsEmpty() || one.datums.size() > 3) {
      continue;
    }
    Handle(XCAFDimTolObjects_GeomToleranceObject) object = new XCAFDimTolObjects_GeomToleranceObject();
    object->SetType(found->second);
    object->SetTypeOfValue(one.zone == "diameter"            ? XCAFDimTolObjects_GeomToleranceTypeValue_Diameter
                           : one.zone == "sphericalDiameter" ? XCAFDimTolObjects_GeomToleranceTypeValue_SphericalDiameter
                                                             : XCAFDimTolObjects_GeomToleranceTypeValue_None);
    object->SetValue(one.tolerance * factor);
    object->SetMaterialRequirementModifier(one.material == "M"   ? XCAFDimTolObjects_GeomToleranceMatReqModif_M
                                           : one.material == "L" ? XCAFDimTolObjects_GeomToleranceMatReqModif_L
                                                                 : XCAFDimTolObjects_GeomToleranceMatReqModif_None);
    for (const std::string& modifier : one.modifiers) {
      if (const auto known = toleranceModifier(modifier)) {
        object->AddModifier(*known);
      }
    }
    present(object, one, "geometric tolerance");
    const TDF_Label label = dimtol->AddGeomTolerance();
    XCAFDoc_GeomTolerance::Set(label)->SetObject(object);
    dimtol->SetGeomTolerance(*labels, label);
    for (std::size_t k = 0; k < one.datums.size(); ++k) {
      const TDF_Label datum = dimtol->AddDatum();
      XCAFDoc_Datum::Set(datum)->SetObject(datumObject(one.datums[k].first, static_cast<int>(k) + 1, one.datums[k].second));
      dimtol->SetDatumToGeomTol(datum, label);
    }
    toleranced = true;
    if (!firstTolerated) {
      firstTolerated = labels->First();
    }
  }
  // OCCT 7.6 takes the representation context, and with it the length unit of a tolerance's value, from the
  // dimensions it wrote: without one the value is written with no unit and read back as none. A dimension
  // that only presents, with no presentation, writes the shape aspect of a face of a tolerance and nothing else.
  if (toleranced && !dimensioned && firstTolerated) {
    Handle(XCAFDimTolObjects_DimensionObject) object = new XCAFDimTolObjects_DimensionObject();
    object->SetType(XCAFDimTolObjects_DimensionType_DimensionPresentation);
    const TDF_Label label = dimtol->AddDimension();
    XCAFDoc_Dimension::Set(label)->SetObject(object);
    dimtol->SetDimension(*firstTolerated, label);
  }
}

namespace {

// Where each face and edge of the pieces of an import is.
class Owners {
 public:
  explicit Owners(const std::vector<TopoDS_Shape>& pieces) {
    for (std::size_t k = 0; k < pieces.size(); ++k) {
      for (const auto [kind, edge] : {std::pair{TopAbs_FACE, false}, std::pair{TopAbs_EDGE, true}}) {
        TopTools_IndexedMapOfShape shapes;
        TopExp::MapShapes(pieces[k], kind, shapes);
        for (int rank = 1; rank <= shapes.Extent(); ++rank) {
          map_.Bind(shapes(rank), StepPmiTarget{k, edge, static_cast<std::uint32_t>(rank)});
        }
      }
    }
  }

  // The targets of shape labels, faces or edges of the pieces; nothing when one is not.
  std::optional<std::vector<StepPmiTarget>> targets(const TDF_LabelSequence& labels, bool facesOnly) const {
    std::vector<StepPmiTarget> found;
    for (Standard_Integer k = 1; k <= labels.Length(); ++k) {
      const StepPmiTarget* target = map_.Seek(XCAFDoc_ShapeTool::GetShape(labels.Value(k)));
      if (target == nullptr || (facesOnly && target->edge)) {
        return std::nullopt;
      }
      found.push_back(*target);
    }
    return found;
  }

 private:
  NCollection_DataMap<TopoDS_Shape, StepPmiTarget, TopTools_ShapeMapHasher> map_;
};

template <typename Object>
void placed(const Handle(Object) & object, bool hasText, StepPmi& pmi) {
  if (!object->HasPlane()) {
    return;
  }
  const gp_Ax2& plane = object->GetPlane();
  pmi.plane = Frame{arrayOf(plane.Location().XYZ()), arrayOf(plane.XDirection().XYZ()), arrayOf(plane.YDirection().XYZ()), arrayOf(plane.Direction().XYZ())};
  if (hasText) {
    pmi.text = arrayOf(object->GetPointTextAttach().XYZ());
  }
}

std::string letterOf(const Handle(XCAFDimTolObjects_DatumObject) & object) {
  const Handle(TCollection_HAsciiString) name = object->GetName();
  return name.IsNull() ? std::string() : std::string(name->ToCString());
}

// The material condition of a datum of a tolerance; nothing when it has another modifier.
std::optional<std::string> datumMaterial(const Handle(XCAFDimTolObjects_DatumObject) & object) {
  XCAFDimTolObjects_DatumModifWithValue withValue = XCAFDimTolObjects_DatumModifWithValue_None;
  double value = 0.0;
  object->GetModifierWithValue(withValue, value);
  if (withValue != XCAFDimTolObjects_DatumModifWithValue_None) {
    return std::nullopt;
  }
  std::string material;
  const XCAFDimTolObjects_DatumModifiersSequence modifiers = object->GetModifiers();
  for (Standard_Integer k = 1; k <= modifiers.Length(); ++k) {
    const XCAFDimTolObjects_DatumSingleModif modifier = modifiers.Value(k);
    if (modifier == XCAFDimTolObjects_DatumSingleModif_MaximumMaterialRequirement && material.empty()) {
      material = "M";
    } else if (modifier == XCAFDimTolObjects_DatumSingleModif_LeastMaterialRequirement && material.empty()) {
      material = "L";
    } else {
      return std::nullopt;
    }
  }
  return material;
}

std::optional<StepPmi> dimensionOf(const Handle(XCAFDoc_DimTolTool) & dimtol, const TDF_Label& label, const Owners& owners) {
  Handle(XCAFDoc_Dimension) attribute;
  if (!label.FindAttribute(XCAFDoc_Dimension::GetID(), attribute)) {
    return std::nullopt;
  }
  const Handle(XCAFDimTolObjects_DimensionObject) object = attribute->GetObject();
  if (object.IsNull() || object->HasQualifier() || object->GetModifiers().Length() > 0 || object->IsDimWithClassOfTolerance()) {
    return std::nullopt;
  }
  StepPmi pmi;
  switch (object->GetType()) {
    case XCAFDimTolObjects_DimensionType_Location_LinearDistance:
    case XCAFDimTolObjects_DimensionType_Location_LinearDistance_FromCenterToOuter:
    case XCAFDimTolObjects_DimensionType_Location_LinearDistance_FromCenterToInner:
    case XCAFDimTolObjects_DimensionType_Location_LinearDistance_FromOuterToCenter:
    case XCAFDimTolObjects_DimensionType_Location_LinearDistance_FromOuterToOuter:
    case XCAFDimTolObjects_DimensionType_Location_LinearDistance_FromOuterToInner:
    case XCAFDimTolObjects_DimensionType_Location_LinearDistance_FromInnerToCenter:
    case XCAFDimTolObjects_DimensionType_Location_LinearDistance_FromInnerToOuter:
    case XCAFDimTolObjects_DimensionType_Location_LinearDistance_FromInnerToInner:
      pmi.dimension = "distance";
      break;
    case XCAFDimTolObjects_DimensionType_Size_CurveLength:
      pmi.dimension = "length";
      break;
    case XCAFDimTolObjects_DimensionType_Size_Diameter:
      pmi.dimension = "diameter";
      break;
    case XCAFDimTolObjects_DimensionType_Size_Radius:
      pmi.dimension = "radius";
      break;
    case XCAFDimTolObjects_DimensionType_Location_Angular:
      pmi.dimension = "angle";
      break;
    default:
      return std::nullopt;
  }
  TDF_LabelSequence first;
  TDF_LabelSequence second;
  dimtol->GetRefShapeLabel(label, first, second);
  const auto a = owners.targets(first, false);
  const auto b = owners.targets(second, false);
  const bool distance = pmi.dimension == "distance" || pmi.dimension == "angle";
  if (!a || !b || a->size() != 1 || b->size() != (distance ? 1U : 0U) || (pmi.dimension == "length" && !a->front().edge)) {
    return std::nullopt;
  }
  pmi.first = *a;
  pmi.second = *b;
  if (object->IsDimWithRange()) {
    const double lower = object->GetLowerBound();
    const double upper = object->GetUpperBound();
    pmi.value = 0.5 * (lower + upper);
    pmi.deviations = std::array<double, 2>{lower - pmi.value, upper - pmi.value};
    pmi.limits = true;
  } else {
    pmi.value = object->GetValue();
    if (object->IsDimWithPlusMinusTolerance()) {
      pmi.deviations = std::array<double, 2>{-object->GetLowerTolValue(), object->GetUpperTolValue()};
    }
  }
  Standard_Integer whole = 0;
  Standard_Integer decimals = 0;
  object->GetNbOfDecimalPlaces(whole, decimals);
  if (whole > 0 || decimals > 0) {
    pmi.decimals = decimals;
  }
  placed(object, true, pmi);
  return pmi;
}

std::optional<StepPmi> toleranceOf(const Handle(XCAFDoc_DimTolTool) & dimtol, const TDF_Label& label, const Owners& owners) {
  Handle(XCAFDoc_GeomTolerance) attribute;
  if (!label.FindAttribute(XCAFDoc_GeomTolerance::GetID(), attribute)) {
    return std::nullopt;
  }
  const Handle(XCAFDimTolObjects_GeomToleranceObject) object = attribute->GetObject();
  if (object.IsNull() || object->GetZoneModifier() != XCAFDimTolObjects_GeomToleranceZoneModif_None || object->HasAffectedPlane() || object->GetMaxValueModifier() != 0.0) {
    return std::nullopt;
  }
  std::vector<std::string> modifiers;
  const XCAFDimTolObjects_GeomToleranceModifiersSequence& given = object->GetModifiers();
  for (Standard_Integer k = 1; k <= given.Length(); ++k) {
    const auto found = std::find_if(toleranceModifiers.begin(), toleranceModifiers.end(), [&](const auto& pair) { return pair.second == given.Value(k); });
    if (found == toleranceModifiers.end()) {
      return std::nullopt;
    }
    if (std::find(modifiers.begin(), modifiers.end(), found->first) == modifiers.end()) {
      modifiers.emplace_back(found->first);
    }
  }
  const auto found = std::find_if(characteristics.begin(), characteristics.end(), [&](const auto& pair) { return pair.second == object->GetType(); });
  StepPmi pmi;
  pmi.kind = StepPmi::Kind::Tolerance;
  pmi.modifiers = std::move(modifiers);
  if (object->GetType() == XCAFDimTolObjects_GeomToleranceType_Coaxiality) {
    // ISO 1101 gives coaxiality and concentricity one symbol, which a frame names concentricity.
    pmi.characteristic = "concentricity";
  } else if (found != characteristics.end()) {
    pmi.characteristic = found->first;
  } else {
    return std::nullopt;
  }
  const XCAFDimTolObjects_GeomToleranceTypeValue zone = object->GetTypeOfValue();
  pmi.zone = zone == XCAFDimTolObjects_GeomToleranceTypeValue_Diameter            ? "diameter"
             : zone == XCAFDimTolObjects_GeomToleranceTypeValue_SphericalDiameter ? "sphericalDiameter"
                                                                                  : "";
  pmi.tolerance = object->GetValue();
  const XCAFDimTolObjects_GeomToleranceMatReqModif material = object->GetMaterialRequirementModifier();
  pmi.material = material == XCAFDimTolObjects_GeomToleranceMatReqModif_M ? "M" : material == XCAFDimTolObjects_GeomToleranceMatReqModif_L ? "L" : "";
  TDF_LabelSequence faces;
  TDF_LabelSequence none;
  dimtol->GetRefShapeLabel(label, faces, none);
  const auto targets = owners.targets(faces, true);
  if (!targets || targets->empty()) {
    return std::nullopt;
  }
  pmi.first = *targets;
  TDF_LabelSequence datums;
  dimtol->GetDatumWithObjectOfTolerLabels(label, datums);
  std::map<int, std::pair<std::string, std::string>> byPosition;
  for (Standard_Integer k = 1; k <= datums.Length(); ++k) {
    Handle(XCAFDoc_Datum) datum;
    if (!datums.Value(k).FindAttribute(XCAFDoc_Datum::GetID(), datum) || datum->GetObject().IsNull()) {
      return std::nullopt;
    }
    const Handle(XCAFDimTolObjects_DatumObject) reference = datum->GetObject();
    const auto condition = datumMaterial(reference);
    const std::string letter = letterOf(reference);
    // A common datum (A-B) puts two datums in one compartment, which a frame of a part does not hold.
    if (!condition || letter.empty() || reference->IsDatumTarget() || !byPosition.emplace(reference->GetPosition(), std::pair{letter, *condition}).second) {
      return std::nullopt;
    }
  }
  if (byPosition.size() > 3) {
    return std::nullopt;
  }
  for (auto& [position, datum] : byPosition) {
    pmi.datums.push_back(std::move(datum));
  }
  placed(object, object->HasPointText(), pmi);
  return pmi;
}

}  // namespace

std::vector<StepPmi> readStepPmi(const Handle(TDocStd_Document) & document, const std::vector<TopoDS_Shape>& pieces, std::size_t& skipped) {
  std::vector<StepPmi> read;
  if (!XCAFDoc_DocumentTool::IsXCAFDocument(document)) {
    return read;
  }
  const Handle(XCAFDoc_DimTolTool) dimtol = XCAFDoc_DocumentTool::DimTolTool(document->Main());
  const Owners owners(pieces);
  // A letter is one datum feature: the reader makes a datum for each tolerance that refers to it, on the same faces.
  TDF_LabelSequence labels;
  dimtol->GetDatumLabels(labels);
  std::set<std::string> letters;
  for (Standard_Integer k = 1; k <= labels.Length(); ++k) {
    Handle(XCAFDoc_Datum) attribute;
    if (!labels.Value(k).FindAttribute(XCAFDoc_Datum::GetID(), attribute) || attribute->GetObject().IsNull()) {
      continue;
    }
    const Handle(XCAFDimTolObjects_DatumObject) object = attribute->GetObject();
    const std::string letter = letterOf(object);
    TDF_LabelSequence faces;
    TDF_LabelSequence none;
    dimtol->GetRefShapeLabel(labels.Value(k), faces, none);
    // A datum only named by tolerances has no faces: it is not a datum feature of this part.
    if (faces.IsEmpty() || !letters.insert(letter).second) {
      continue;
    }
    const auto targets = owners.targets(faces, true);
    if (letter.empty() || object->IsDatumTarget() || !targets) {
      ++skipped;
      continue;
    }
    StepPmi pmi;
    pmi.kind = StepPmi::Kind::Datum;
    pmi.letter = letter;
    pmi.first = *targets;
    placed(object, object->HasPointText(), pmi);
    read.push_back(std::move(pmi));
  }
  labels.Clear();
  dimtol->GetDimensionLabels(labels);
  for (Standard_Integer k = 1; k <= labels.Length(); ++k) {
    Handle(XCAFDoc_Dimension) attribute;
    // What only presents a dimension, with no meaning, is not one.
    if (labels.Value(k).FindAttribute(XCAFDoc_Dimension::GetID(), attribute) && !attribute->GetObject().IsNull() &&
        (attribute->GetObject()->GetType() == XCAFDimTolObjects_DimensionType_DimensionPresentation || attribute->GetObject()->GetType() == XCAFDimTolObjects_DimensionType_CommonLabel)) {
      continue;
    }
    if (auto pmi = dimensionOf(dimtol, labels.Value(k), owners)) {
      read.push_back(std::move(*pmi));
    } else {
      ++skipped;
    }
  }
  labels.Clear();
  dimtol->GetGeomToleranceLabels(labels);
  for (Standard_Integer k = 1; k <= labels.Length(); ++k) {
    if (auto pmi = toleranceOf(dimtol, labels.Value(k), owners)) {
      read.push_back(std::move(*pmi));
    } else {
      ++skipped;
    }
  }
  return read;
}

void closeXcaf(const Handle(TDocStd_Document) & document) {
  if (document.IsNull() || !document->IsOpened()) {
    return;
  }
  document->Main().Root().ForgetAllAttributes(Standard_True);
  XCAFApp_Application::GetApplication()->Close(document);
}

std::size_t countStepPmi(const Handle(TDocStd_Document) & document) {
  if (!XCAFDoc_DocumentTool::IsXCAFDocument(document)) {
    return 0;
  }
  const Handle(XCAFDoc_DimTolTool) dimtol = XCAFDoc_DocumentTool::DimTolTool(document->Main());
  TDF_LabelSequence labels;
  dimtol->GetGeomToleranceLabels(labels);
  auto count = static_cast<std::size_t>(labels.Length());
  labels.Clear();
  dimtol->GetDimensionLabels(labels);
  for (Standard_Integer k = 1; k <= labels.Length(); ++k) {
    Handle(XCAFDoc_Dimension) attribute;
    if (labels.Value(k).FindAttribute(XCAFDoc_Dimension::GetID(), attribute) && !attribute->GetObject().IsNull() &&
        attribute->GetObject()->GetType() != XCAFDimTolObjects_DimensionType_DimensionPresentation && attribute->GetObject()->GetType() != XCAFDimTolObjects_DimensionType_CommonLabel) {
      ++count;
    }
  }
  labels.Clear();
  dimtol->GetDatumLabels(labels);
  std::set<std::string> letters;
  for (Standard_Integer k = 1; k <= labels.Length(); ++k) {
    Handle(XCAFDoc_Datum) attribute;
    TDF_LabelSequence faces;
    TDF_LabelSequence none;
    if (labels.Value(k).FindAttribute(XCAFDoc_Datum::GetID(), attribute) && !attribute->GetObject().IsNull() && dimtol->GetRefShapeLabel(labels.Value(k), faces, none) &&
        !faces.IsEmpty() && letters.insert(letterOf(attribute->GetObject())).second) {
      ++count;
    }
  }
  return count;
}

}  // namespace kernel::detail
