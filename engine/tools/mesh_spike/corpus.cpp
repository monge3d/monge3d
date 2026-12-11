// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Parts built with Open CASCADE for the meshing spike, one STEP file each. The repository holds a
// single STEP fixture, so the corpus is made here: every family a mechanical part offers a mesher
// (fillets, holes, thin walls, slender and swept shapes, tangent blends) appears at least once.
#include <BRep_Tool.hxx>
#include <BRepAlgoAPI_Cut.hxx>
#include <BRepAlgoAPI_Fuse.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_MakePolygon.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <BRepFilletAPI_MakeChamfer.hxx>
#include <BRepFilletAPI_MakeFillet.hxx>
#include <BRepGProp.hxx>
#include <BRepOffsetAPI_MakePipe.hxx>
#include <BRepOffsetAPI_MakeThickSolid.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepPrimAPI_MakeCone.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRepPrimAPI_MakePrism.hxx>
#include <BRepPrimAPI_MakeRevol.hxx>
#include <BRepPrimAPI_MakeSphere.hxx>
#include <BRepPrimAPI_MakeTorus.hxx>
#include <GC_MakeArcOfCircle.hxx>
#include <GProp_GProps.hxx>
#include <Geom_TrimmedCurve.hxx>
#include <STEPControl_Writer.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopTools_ListOfShape.hxx>
#include <TopoDS.hxx>
#include <gp_Ax2.hxx>
#include <gp_Circ.hxx>

#include <cmath>
#include <filesystem>
#include <functional>
#include <numbers>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace {

using std::numbers::pi;

TopoDS_Shape cylinder(double x, double y, double z, gp_Dir axis, double r, double h) {
  return BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(x, y, z), axis), r, h).Shape();
}

TopoDS_Shape cut(const TopoDS_Shape& a, const TopoDS_Shape& b) {
  BRepAlgoAPI_Cut op(a, b);
  if (!op.IsDone()) throw std::runtime_error("cut failed");
  return op.Shape();
}

TopoDS_Shape fuse(const TopoDS_Shape& a, const TopoDS_Shape& b) {
  BRepAlgoAPI_Fuse op(a, b);
  if (!op.IsDone()) throw std::runtime_error("fuse failed");
  return op.Shape();
}

TopoDS_Shape filletAll(const TopoDS_Shape& s, double r) {
  BRepFilletAPI_MakeFillet op(s);
  TopTools_IndexedMapOfShape edges;
  TopExp::MapShapes(s, TopAbs_EDGE, edges);
  for (int k = 1; k <= edges.Extent(); ++k) op.Add(r, TopoDS::Edge(edges(k)));
  op.Build();
  if (!op.IsDone()) throw std::runtime_error("fillet failed");
  return op.Shape();
}

// The face whose centre of mass is highest along z: the one a shell is opened through.
TopoDS_Face topFace(const TopoDS_Shape& s) {
  TopoDS_Face best;
  double bestZ = -1e300;
  for (TopExp_Explorer ex(s, TopAbs_FACE); ex.More(); ex.Next()) {
    GProp_GProps props;
    BRepGProp::SurfaceProperties(ex.Current(), props);
    if (props.CentreOfMass().Z() > bestZ) {
      bestZ = props.CentreOfMass().Z();
      best = TopoDS::Face(ex.Current());
    }
  }
  return best;
}

TopoDS_Shape shellOpenTop(const TopoDS_Shape& s, double wall) {
  TopTools_ListOfShape removed;
  removed.Append(topFace(s));
  BRepOffsetAPI_MakeThickSolid op;
  op.MakeThickSolidByJoin(s, removed, -wall, 1e-3);
  op.Build();
  if (!op.IsDone()) throw std::runtime_error("shell failed");
  return op.Shape();
}

TopoDS_Shape prismOf(const std::vector<gp_Pnt>& points, double height) {
  BRepBuilderAPI_MakePolygon poly;
  for (const auto& p : points) poly.Add(p);
  poly.Close();
  return BRepPrimAPI_MakePrism(BRepBuilderAPI_MakeFace(poly.Wire()).Face(), gp_Vec(0, 0, height)).Shape();
}

// Profile in the XZ plane as (radius, z) pairs, turned a full revolution about z.
TopoDS_Shape revolved(const std::vector<std::pair<double, double>>& profile) {
  BRepBuilderAPI_MakePolygon poly;
  for (const auto& [r, z] : profile) poly.Add(gp_Pnt(r, 0, z));
  poly.Close();
  return BRepPrimAPI_MakeRevol(BRepBuilderAPI_MakeFace(poly.Wire()).Face(), gp_Ax1(gp_Pnt(0, 0, 0), gp_Dir(0, 0, 1)), 2 * pi)
      .Shape();
}

TopoDS_Shape platePrismatic() { return BRepPrimAPI_MakeBox(120, 80, 10).Shape(); }

TopoDS_Shape plateWithHoles() {
  TopoDS_Shape s = BRepPrimAPI_MakeBox(120, 80, 10).Shape();
  for (const double x : {15.0, 105.0})
    for (const double y : {15.0, 65.0}) s = cut(s, cylinder(x, y, -1, gp_Dir(0, 0, 1), 4.5, 12));
  return s;
}

TopoDS_Shape blockAllFilleted() { return filletAll(BRepPrimAPI_MakeBox(60, 40, 30).Shape(), 4); }

TopoDS_Shape bracketL() {
  const TopoDS_Shape s = prismOf({gp_Pnt(0, 0, 0), gp_Pnt(80, 0, 0), gp_Pnt(80, 8, 0), gp_Pnt(8, 8, 0), gp_Pnt(8, 60, 0), gp_Pnt(0, 60, 0)}, 40);
  // The inner corner is the one edge parallel to z through (8, 8).
  BRepFilletAPI_MakeFillet op(s);
  TopTools_IndexedMapOfShape edges;
  TopExp::MapShapes(s, TopAbs_EDGE, edges);
  for (int k = 1; k <= edges.Extent(); ++k) {
    const TopoDS_Edge& e = TopoDS::Edge(edges(k));
    const gp_Pnt a = BRep_Tool::Pnt(TopExp::FirstVertex(e));
    const gp_Pnt b = BRep_Tool::Pnt(TopExp::LastVertex(e));
    if (std::abs(a.X() - 8) < 1e-6 && std::abs(a.Y() - 8) < 1e-6 && std::abs(b.X() - 8) < 1e-6 && std::abs(b.Y() - 8) < 1e-6)
      op.Add(6, e);
  }
  op.Build();
  if (!op.IsDone()) throw std::runtime_error("bracket fillet failed");
  TopoDS_Shape out = op.Shape();
  out = cut(out, cylinder(50, -1, 20, gp_Dir(0, 1, 0), 5, 10));
  return cut(out, cylinder(-1, 35, 20, gp_Dir(1, 0, 0), 5, 10));
}

TopoDS_Shape shaftChamfered() {
  const TopoDS_Shape s = BRepPrimAPI_MakeCylinder(15, 120).Shape();
  BRepFilletAPI_MakeChamfer op(s);
  TopTools_IndexedMapOfShape edges;
  TopExp::MapShapes(s, TopAbs_EDGE, edges);
  for (int k = 1; k <= edges.Extent(); ++k) {
    const TopoDS_Edge& e = TopoDS::Edge(edges(k));
    if (!BRep_Tool::Degenerated(e) && TopExp::FirstVertex(e).IsSame(TopExp::LastVertex(e))) op.Add(1.5, e);
  }
  op.Build();
  if (!op.IsDone()) throw std::runtime_error("chamfer failed");
  return op.Shape();
}

TopoDS_Shape steppedShaftGrooved() {
  return revolved({{0, 0}, {20, 0}, {20, 40}, {17, 40}, {17, 44}, {20, 44}, {20, 60}, {12, 60}, {12, 140}, {8, 140}, {8, 170}, {0, 170}});
}

TopoDS_Shape flange() {
  TopoDS_Shape s = fuse(BRepPrimAPI_MakeCylinder(60, 12).Shape(), BRepPrimAPI_MakeCylinder(28, 45).Shape());
  s = cut(s, cylinder(0, 0, -1, gp_Dir(0, 0, 1), 15, 50));
  for (int k = 0; k < 6; ++k) {
    const double a = 2 * pi * k / 6;
    s = cut(s, cylinder(45 * std::cos(a), 45 * std::sin(a), -1, gp_Dir(0, 0, 1), 5.5, 15));
  }
  return s;
}

TopoDS_Shape thinWalledBox() { return shellOpenTop(BRepPrimAPI_MakeBox(100, 70, 50).Shape(), 1.0); }

TopoDS_Shape thinWalledTube() {
  return cut(BRepPrimAPI_MakeCylinder(25, 200).Shape(), cylinder(0, 0, -1, gp_Dir(0, 0, 1), 24.5, 202));
}

TopoDS_Shape filletedHousing() { return shellOpenTop(filletAll(BRepPrimAPI_MakeBox(80, 60, 40).Shape(), 6), 2.0); }

TopoDS_Shape sphere() { return BRepPrimAPI_MakeSphere(40).Shape(); }

TopoDS_Shape torus() { return BRepPrimAPI_MakeTorus(50, 8).Shape(); }

TopoDS_Shape coneFrustum() { return BRepPrimAPI_MakeCone(30, 10, 60).Shape(); }

TopoDS_Shape counterboredBlock() {
  TopoDS_Shape s = BRepPrimAPI_MakeBox(50, 50, 30).Shape();
  s = cut(s, cylinder(25, 25, -1, gp_Dir(0, 0, 1), 5.5, 32));
  return cut(s, cylinder(25, 25, 22, gp_Dir(0, 0, 1), 9.5, 9));
}

TopoDS_Shape gear() {
  std::vector<gp_Pnt> points;
  const int teeth = 24;
  for (int k = 0; k < 4 * teeth; ++k) {
    const double a = 2 * pi * k / (4 * teeth);
    const double r = (k % 4 == 0 || k % 4 == 1) ? 52.0 : 46.0;
    points.emplace_back(r * std::cos(a), r * std::sin(a), 0);
  }
  return cut(prismOf(points, 15), cylinder(0, 0, -1, gp_Dir(0, 0, 1), 10, 17));
}

TopoDS_Shape ribbedPlate() {
  TopoDS_Shape s = BRepPrimAPI_MakeBox(200, 100, 5).Shape();
  for (int k = 0; k < 8; ++k) s = fuse(s, BRepPrimAPI_MakeBox(gp_Pnt(10 + 24.0 * k, 0, 5), 2, 100, 20).Shape());
  return s;
}

TopoDS_Shape bentPipe() {
  const TopoDS_Edge first = BRepBuilderAPI_MakeEdge(gp_Pnt(0, 0, 0), gp_Pnt(0, 0, 80));
  const Handle(Geom_TrimmedCurve) arc = GC_MakeArcOfCircle(gp_Pnt(0, 0, 80), gp_Vec(0, 0, 1), gp_Pnt(40, 0, 120)).Value();
  const TopoDS_Edge bend = BRepBuilderAPI_MakeEdge(arc);
  const TopoDS_Edge last = BRepBuilderAPI_MakeEdge(gp_Pnt(40, 0, 120), gp_Pnt(140, 0, 120));
  const TopoDS_Wire path = BRepBuilderAPI_MakeWire(first, bend, last).Wire();
  const TopoDS_Wire outer = BRepBuilderAPI_MakeWire(BRepBuilderAPI_MakeEdge(gp_Circ(gp_Ax2(gp_Pnt(0, 0, 0), gp_Dir(0, 0, 1)), 12))).Wire();
  const TopoDS_Wire inner = BRepBuilderAPI_MakeWire(BRepBuilderAPI_MakeEdge(gp_Circ(gp_Ax2(gp_Pnt(0, 0, 0), gp_Dir(0, 0, -1)), 9))).Wire();
  BRepBuilderAPI_MakeFace profile(outer);
  profile.Add(inner);
  BRepOffsetAPI_MakePipe pipe(path, profile.Face());
  pipe.Build();
  if (!pipe.IsDone()) throw std::runtime_error("pipe failed");
  return pipe.Shape();
}

TopoDS_Shape crossDrilledBlock() {
  TopoDS_Shape s = BRepPrimAPI_MakeBox(60, 60, 60).Shape();
  s = cut(s, cylinder(30, 30, -1, gp_Dir(0, 0, 1), 12, 62));
  s = cut(s, cylinder(30, -1, 30, gp_Dir(0, 1, 0), 12, 62));
  s = cut(s, cylinder(-1, 30, 30, gp_Dir(1, 0, 0), 8, 62));
  return cut(s, BRepPrimAPI_MakeSphere(gp_Pnt(60, 60, 60), 15).Shape());
}

TopoDS_Shape slenderPin() { return BRepPrimAPI_MakeCylinder(1, 200).Shape(); }

TopoDS_Shape boltHead() {
  std::vector<gp_Pnt> hex;
  hex.reserve(6);
  for (int k = 0; k < 6; ++k) hex.emplace_back(13 * std::cos(pi * k / 3), 13 * std::sin(pi * k / 3), 0);
  TopoDS_Shape s = fuse(prismOf(hex, 10), cylinder(0, 0, 9.5, gp_Dir(0, 0, 1), 8, 60));
  return cut(s, BRepPrimAPI_MakeTorus(gp_Ax2(gp_Pnt(0, 0, 40), gp_Dir(0, 0, 1)), 8.5, 1.2).Shape());
}

}  // namespace

std::vector<std::string> writeCorpus(const std::filesystem::path& dir) {
  const std::vector<std::pair<std::string, std::function<TopoDS_Shape()>>> parts = {
      {"plate-prismatic", platePrismatic},     {"plate-holes", plateWithHoles},
      {"block-filleted", blockAllFilleted},    {"bracket-l-fillet-holes", bracketL},
      {"shaft-chamfered", shaftChamfered},     {"shaft-stepped-groove", steppedShaftGrooved},
      {"flange-bolt-circle", flange},          {"box-thin-wall-1mm", thinWalledBox},
      {"tube-thin-wall-0.5mm", thinWalledTube}, {"housing-filleted-shell", filletedHousing},
      {"sphere", sphere},                      {"torus", torus},
      {"cone-frustum", coneFrustum},           {"block-counterbore", counterboredBlock},
      {"gear-24-teeth", gear},                 {"plate-ribbed", ribbedPlate},
      {"pipe-bent-swept", bentPipe},           {"block-cross-drilled", crossDrilledBlock},
      {"pin-slender-1-to-100", slenderPin},    {"bolt-hex-groove", boltHead},
  };
  std::filesystem::create_directories(dir);
  std::vector<std::string> written;
  for (const auto& [name, make] : parts) {
    const std::string path = (dir / (name + ".step")).string();
    STEPControl_Writer writer;
    if (writer.Transfer(make(), STEPControl_AsIs) != IFSelect_RetDone || writer.Write(path.c_str()) != IFSelect_RetDone)
      throw std::runtime_error("cannot write " + path);
    written.push_back(path);
  }
  return written;
}
