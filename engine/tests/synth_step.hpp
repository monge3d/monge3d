// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// A synthetic STEP assembly of a chosen size, written with the Open CASCADE STEP writer so that it
// reads as an exporter's file does: distinct parts with curved faces, subassemblies placed several
// times, occurrences carrying their own placements. For measuring big imports without a private
// file: generated when needed (`synth-step`), never stored.

#include <algorithm>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <numbers>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

#include <unistd.h>

#include <BRepAlgoAPI_Cut.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRep_Builder.hxx>
#include <STEPCAFControl_Writer.hxx>
#include <TDF_Label.hxx>
#include <TDataStd_Name.hxx>
#include <TDocStd_Document.hxx>
#include <TopLoc_Location.hxx>
#include <TopoDS_Compound.hxx>
#include <TopoDS_Iterator.hxx>
#include <XCAFApp_Application.hxx>
#include <Quantity_Color.hxx>
#include <XCAFDoc_ColorTool.hxx>
#include <XCAFDoc_DocumentTool.hxx>
#include <XCAFDoc_ShapeTool.hxx>
#include <gp_Trsf.hxx>

namespace synth {

struct Spec {
  int parts = 24;         // distinct parts
  int occurrences = 3;    // times a subassembly places each of its parts
  int subassemblies = 4;  // distinct subassemblies, the parts dealt out among them; 0 places the parts in the top
  int copies = 2;         // times the top places each subassembly
  int detail = 4;         // holes per part: raises the faces to mesh
  int bodies = 1;         // solids per part, as exporters write a part of several bodies
};

struct Made {
  std::string text;
  int parts = 0;
  int assemblies = 0;       // products that are assemblies, the top included
  int leafOccurrences = 0;  // placed parts, at every depth
  int occurrences = 0;      // placed parts and placed subassemblies
};

inline TopLoc_Location placed(double x, double y, double z) {
  gp_Trsf translation;
  translation.SetTranslation(gp_Vec(x, y, z));
  return {translation};
}

// Three kinds by `k`: a drilled plate, a shaft with cross holes, a flange with a bolt circle. Sizes
// depend on `k`, so that parts of one kind are still different shapes.
inline TopoDS_Shape partShape(int k, int detail) {
  const double size = 40.0 + 3.0 * (k % 17);
  TopoDS_Shape body;
  TopoDS_Compound tools;
  BRep_Builder builder;
  builder.MakeCompound(tools);
  const int holes = std::max(detail, 1);
  switch (k % 3) {
    case 0:
      body = BRepPrimAPI_MakeBox(size * 1.5, size, 10.0).Shape();
      for (int h = 0; h < holes; ++h) {
        const double x = size * 1.5 * (h + 1.0) / (holes + 1.0);
        builder.Add(tools, BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(x, size / 2, -1), gp_Dir(0, 0, 1)), 2.0 + (h % 3), 12.0).Shape());
      }
      break;
    case 1:
      body = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(0, 0, 0), gp_Dir(1, 0, 0)), 8.0 + (k % 5), size * 2).Shape();
      for (int h = 0; h < holes; ++h) {
        const double x = size * 2 * (h + 1.0) / (holes + 1.0);
        builder.Add(tools, BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(x, 0, -20), gp_Dir(0, 0, 1)), 2.0, 40.0).Shape());
      }
      break;
    default: {
      const double radius = size * 0.8;
      body = BRepPrimAPI_MakeCylinder(radius, 12.0).Shape();
      for (int h = 0; h < holes; ++h) {
        const double angle = 2 * std::numbers::pi * h / holes;
        builder.Add(tools, BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(radius * 0.7 * std::cos(angle), radius * 0.7 * std::sin(angle), -1), gp_Dir(0, 0, 1)), 3.0, 14.0).Shape());
      }
      break;
    }
  }
  return BRepAlgoAPI_Cut(body, tools).Shape();
}

// The drilled body first, then pins of different sizes beside it: their order in the file matters.
inline TopoDS_Shape partBodies(int k, int detail, int bodies) {
  const TopoDS_Shape drilled = partShape(k, detail);
  if (bodies <= 1) {
    return drilled;
  }
  TopoDS_Compound all;
  BRep_Builder builder;
  builder.MakeCompound(all);
  builder.Add(all, drilled);
  for (int b = 1; b < bodies; ++b) {
    builder.Add(all, BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(-20.0 * b, -30.0, 0), gp_Dir(0, 0, 1)), 2.0 + 0.5 * b, 10.0 + b).Shape());
  }
  return all;
}

inline Made assembly(const Spec& spec) {
  Handle(TDocStd_Document) document;
  XCAFApp_Application::GetApplication()->NewDocument("BinXCAF", document);
  const Handle(XCAFDoc_ShapeTool) shapes = XCAFDoc_DocumentTool::ShapeTool(document->Main());
  Made made;
  const auto name = [](const char* kind, int number) {
    std::ostringstream text;
    text << kind << '-' << std::setw(4) << std::setfill('0') << number;
    return text.str();
  };
  std::vector<TDF_Label> parts;
  for (int k = 0; k < spec.parts; ++k) {
    const TDF_Label part = shapes->AddShape(partBodies(k, spec.detail, spec.bodies), Standard_False);
    TDataStd_Name::Set(part, name("part", k + 1).c_str());
    parts.push_back(part);
  }
  made.parts = spec.parts;
  const double pitch = 250.0;
  const auto grid = [&](int index, int columns) { return placed(pitch * (index % columns), pitch * std::floor(static_cast<double>(index) / columns), 0); };
  const TDF_Label top = shapes->NewShape();
  TDataStd_Name::Set(top, "synthetic");
  made.assemblies = 1;
  if (spec.subassemblies <= 0) {
    int at = 0;
    for (const TDF_Label& part : parts) {
      for (int n = 0; n < spec.occurrences; ++n) {
        shapes->AddComponent(top, part, grid(at++, 20));
        ++made.leafOccurrences;
      }
    }
    made.occurrences = made.leafOccurrences;
  } else {
    std::vector<TDF_Label> subs;
    std::vector<int> inside(spec.subassemblies, 0);
    for (int s = 0; s < spec.subassemblies; ++s) {
      const TDF_Label sub = shapes->NewShape();
      TDataStd_Name::Set(sub, name("sub", s + 1).c_str());
      int at = 0;
      for (int k = s; k < spec.parts; k += spec.subassemblies) {
        for (int n = 0; n < spec.occurrences; ++n) {
          shapes->AddComponent(sub, parts[k], grid(at++, 10));
          ++inside[s];
        }
      }
      subs.push_back(sub);
      ++made.assemblies;
    }
    int placedSubs = 0;
    for (int c = 0; c < spec.copies; ++c) {
      for (int s = 0; s < spec.subassemblies; ++s) {
        shapes->AddComponent(top, subs[s], grid(placedSubs++, 4));
        made.leafOccurrences += inside[s];
      }
    }
    made.occurrences = made.leafOccurrences + placedSubs;
  }
  shapes->UpdateAssemblies();
  const auto file = std::filesystem::temp_directory_path() / ("synth-step-" + std::to_string(::getpid()) + ".step");
  STEPCAFControl_Writer writer;
  if (!writer.Transfer(document, STEPControl_AsIs) || writer.Write(file.string().c_str()) != IFSelect_RetDone) {
    throw std::runtime_error("the synthetic assembly could not be written");
  }
  std::ostringstream text;
  text << std::ifstream(file, std::ios::binary).rdbuf();
  std::filesystem::remove(file);
  XCAFApp_Application::GetApplication()->Close(document);
  made.text = text.str();
  return made;
}

// One part of `solids` drilled solids side by side, each coloured, as an exporter writes a part of several
// bodies; the last `shared` place again the shapes of the first ones, moved.
inline std::string colouredPart(int solids, int detail, int shared) {
  Handle(TDocStd_Document) document;
  XCAFApp_Application::GetApplication()->NewDocument("BinXCAF", document);
  const Handle(XCAFDoc_ShapeTool) shapes = XCAFDoc_DocumentTool::ShapeTool(document->Main());
  const Handle(XCAFDoc_ColorTool) colours = XCAFDoc_DocumentTool::ColorTool(document->Main());
  std::vector<TopoDS_Shape> made;
  TopoDS_Compound all;
  BRep_Builder builder;
  builder.MakeCompound(all);
  const int own = std::max(solids - shared, 1);
  for (int k = 0; k < solids; ++k) {
    const TopoDS_Shape base = k < own ? partShape(k, detail) : made[static_cast<std::size_t>((k - own) % own)];
    if (k < own) {
      made.push_back(base);
    }
    builder.Add(all, base.Moved(placed(0, 150.0 * k, 0)));
  }
  const TDF_Label part = shapes->AddShape(all, Standard_False);
  TDataStd_Name::Set(part, "coloured");
  int k = 0;
  for (TopoDS_Iterator solid(all); solid.More(); solid.Next(), ++k) {
    const TDF_Label sub = shapes->AddSubShape(part, solid.Value());
    colours->SetColor(sub, Quantity_Color(0.1 + 0.07 * k, 0.5, 0.9 - 0.07 * k, Quantity_TOC_RGB), XCAFDoc_ColorSurf);
  }
  const auto file = std::filesystem::temp_directory_path() / ("synth-part-" + std::to_string(::getpid()) + ".step");
  STEPCAFControl_Writer writer;
  writer.SetColorMode(Standard_True);
  if (!writer.Transfer(document, STEPControl_AsIs) || writer.Write(file.string().c_str()) != IFSelect_RetDone) {
    throw std::runtime_error("the synthetic part could not be written");
  }
  std::ostringstream text;
  text << std::ifstream(file, std::ios::binary).rdbuf();
  std::filesystem::remove(file);
  XCAFApp_Application::GetApplication()->Close(document);
  return text.str();
}

}  // namespace synth
