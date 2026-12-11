// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>
#include <catch2/matchers/catch_matchers_string.hpp>

#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <numbers>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include <BRepAlgoAPI_Common.hxx>
#include <BRepAlgoAPI_Cut.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepPrimAPI_MakePrism.hxx>
#include <Geom_BSplineSurface.hxx>
#include <TColStd_Array1OfInteger.hxx>
#include <TColStd_Array1OfReal.hxx>
#include <TColgp_Array2OfPnt.hxx>
#include <BRepBuilderAPI_MakePolygon.hxx>
#include <BRepGProp.hxx>
#include <BRepOffsetAPI_ThruSections.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <GProp_GProps.hxx>
#include <TopExp_Explorer.hxx>
#include <TopoDS.hxx>
#include <algorithm>

#include "kernel/solid.hpp"
#include "kernel_internal.hpp"
#include "step_parts.hpp"

using Catch::Matchers::WithinAbs;
using Catch::Matchers::WithinRel;
using std::numbers::pi;

namespace {

const stepparts::Recipe& recipe(const std::string& name) {
  static const std::vector<stepparts::Recipe> all = stepparts::recipes();
  for (const stepparts::Recipe& candidate : all) {
    if (candidate.name == name) {
      return candidate;
    }
  }
  throw std::invalid_argument("no test part " + name);
}

struct RoundTrip {
  stepparts::Measures made;
  stepparts::Measures read;
};

RoundTrip roundTrip(const std::string& name) {
  const std::vector<kernel::Solid> bodies = recipe(name).build();
  std::vector<const kernel::Solid*> all;
  all.reserve(bodies.size());
  for (const kernel::Solid& body : bodies) {
    all.push_back(&body);
  }
  const kernel::StepImport imported = kernel::importStep(kernel::exportStep(all), "read");
  return {stepparts::measuresOf(bodies), stepparts::measuresOf(imported.solids)};
}

// A cube `size` wide open at its top, its cavity from `low` to `high` cut by hand, and the faces kept of the
// cube, each with the wall asked of it: `wall`, or `right` for the face at x = size.
struct HandShell {
  TopoDS_Shape cube;
  TopoDS_Shape result;
  std::vector<std::pair<TopoDS_Shape, double>> kept;
};

HandShell handShell(double size, const gp_Pnt& low, const gp_Pnt& high, double wall, double right) {
  HandShell made;
  made.cube = BRepPrimAPI_MakeBox(gp_Pnt(0, 0, 0), size, size, size).Shape();
  made.result = BRepAlgoAPI_Cut(made.cube, BRepPrimAPI_MakeBox(low, high).Shape()).Shape();
  for (TopExp_Explorer face(made.cube, TopAbs_FACE); face.More(); face.Next()) {
    GProp_GProps props;
    BRepGProp::SurfaceProperties(face.Current(), props);
    const gp_Pnt centre = props.CentreOfMass();
    if (std::abs(centre.Z() - size) > 1e-9) {
      made.kept.emplace_back(face.Current(), std::abs(centre.X() - size) < 1e-9 ? right : wall);
    }
  }
  return made;
}

double volumeOf(const TopoDS_Shape& shape) {
  GProp_GProps props;
  BRepGProp::VolumeProperties(shape, props);
  return props.Mass();
}

// Ways below `first` left out of `shelled` while it lives.
struct FromWay {
  explicit FromWay(int first) { kernel::detail::firstShellWay = first; }
  ~FromWay() { kernel::detail::firstShellWay = 0; }
  FromWay(const FromWay&) = delete;
  FromWay& operator=(const FromWay&) = delete;
};

// The faces and edges a box-like body shelled open at one face keeps: five outside, five inside, the rim, in
// `rims` pieces when the face was.
void checkBoxShell(const kernel::Solid& shell, double volume, std::size_t rims = 1) {
  std::vector<kernel::Solid> made;
  made.push_back(shell.copy());
  const stepparts::Measures measured = stepparts::measuresOf(made);
  CHECK(measured.valid);
  CHECK(measured.bodies == 1);
  CHECK_THAT(measured.volume, WithinRel(volume, 1e-6));
  CHECK(measured.faces == 10 + rims);
  CHECK(measured.edges >= 24 + 3 * (rims - 1));
}

}  // namespace

TEST_CASE("The test parts have unique names and cover every family from easy to hard", "[step-parts]") {
  const std::vector<stepparts::Recipe> all = stepparts::recipes();
  CHECK(all.size() >= 25);
  std::set<std::string> names;
  std::set<std::string> families;
  std::set<std::pair<std::string, int>> levels;
  for (const stepparts::Recipe& part : all) {
    CHECK(names.insert(part.name).second);
    families.insert(part.family);
    levels.insert({part.family, part.level});
  }
  CHECK(families == std::set<std::string>{"prismatic", "blend", "thin", "revolved", "freeform", "multibody", "scale"});
  for (const std::string& family : {"prismatic", "blend", "thin", "revolved", "freeform", "multibody"}) {
    CHECK(levels.contains({family, 1}));
    CHECK(levels.contains({family, 3}));
  }
}

TEST_CASE("Representative test parts are read back from their STEP with their volume and bodies", "[step-parts][import]") {
  struct Case {
    std::string name;
    int bodies;
    double volume;
  };
  // Volumes worked out from the sizes the generator gives; zero where only the engine measures it.
  const std::vector<Case> cases{
      {"prism-plate-holes-10", 1, 200.0 * 100.0 * 5.0 - 10.0 * pi * 4.0 * 4.0 * 5.0},
      {"thin-shell-3", 1, 100.0 * 80.0 * 50.0 - 94.0 * 74.0 * 47.0},
      {"turn-flange-8", 1, pi * (80.0 * 80.0 - 15.0 * 15.0) * 15.0 + pi * (30.0 * 30.0 - 15.0 * 15.0) * 40.0 - 8.0 * pi * 36.0 * 15.0},
      {"multi-stack-glued", 3, 3.0 * 50.0 * 50.0 * 20.0},
      {"multi-staggered-12", 12, 12.0 * 40.0 * 30.0 * 15.0},
      {"multi-pins-in-holes", 3, 80.0 * 40.0 * 10.0 - 2.0 * pi * 25.0 * 10.0 + pi * 25.0 * 25.0 + pi * 4.95 * 4.95 * 25.0},
      {"free-loft", 1, 0.0},
      {"scale-1mm", 1, 0.0},
      {"scale-slender-beam", 1, (2.0 * 10.0 * 2.0 + 16.0 * 1.5) * 4000.0},
  };
  for (const Case& wanted : cases) {
    INFO(wanted.name);
    const RoundTrip trip = roundTrip(wanted.name);
    CHECK(trip.made.valid);
    CHECK(trip.made.bodies == wanted.bodies);
    if (wanted.volume > 0.0) {
      CHECK_THAT(trip.made.volume, WithinRel(wanted.volume, 1e-6));
    }
    CHECK(trip.read.valid);
    CHECK(trip.read.bodies == trip.made.bodies);
    CHECK_THAT(trip.read.volume, WithinRel(trip.made.volume, 1e-6));
    CHECK_THAT(trip.read.area, WithinRel(trip.made.area, 1e-6));
    CHECK(trip.read.faces == trip.made.faces);
  }
}

TEST_CASE("A box blended on every edge is shelled open at its top down to half a millimetre", "[step-parts][shell]") {
  // 100 x 80 x 50, every edge blended 8: the wall is about its area, the top face left out, times its thickness.
  const double a = 100.0;
  const double b = 80.0;
  const double c = 50.0;
  const double r = 8.0;
  const double flats = 2.0 * ((a - 2 * r) * (b - 2 * r) + (b - 2 * r) * (c - 2 * r) + (a - 2 * r) * (c - 2 * r));
  const double area = flats + 2.0 * pi * r * ((a - 2 * r) + (b - 2 * r) + (c - 2 * r)) + 4.0 * pi * r * r;
  const double open = area - (a - 2 * r) * (b - 2 * r);
  for (const auto& [name, wall] : {std::pair{"thin-shell-blended-1", 1.0}, std::pair{"thin-shell-blended-0.5", 0.5}}) {
    INFO(name);
    const stepparts::Measures made = stepparts::measuresOf(recipe(name).build());
    CHECK(made.valid);
    CHECK(made.bodies == 1);
    CHECK_THAT(made.volume, WithinRel(open * wall, 0.05));
    // The outside, its offset inside, and the rim where the top was.
    CHECK(made.faces >= 2 * 25);
    CHECK(made.edges > made.faces);
  }
  // The same box shelled here, its walls measured; the shell is made by the simple offset, the other
  // ways failing on it.
  kernel::Solid box = kernel::Solid::box({0.0, 0.0, 0.0}, a, b, c, "box");
  std::vector<std::uint32_t> edges;
  for (std::uint32_t id = 1; id <= box.edgeCount(); ++id) {
    if (box.neighbours(kernel::EntityKind::Edge, id, kernel::EntityKind::Face).size() == 2) {
      edges.push_back(id);
    }
  }
  box = box.filletEdges(edges, r);
  const std::array<std::uint32_t, 1> top{box.nearestFace({a / 2, b / 2, c}).face};
  for (const double wall : {1.0, 0.5}) {
    INFO("wall " << wall);
    const kernel::Solid shell = box.shelled(top, wall, false, "shell");
    CHECK(kernel::detail::lastShellWay == 4);
    CHECK_THAT(shell.nearestFace({a / 2, b / 2, c / 2}).point[2], WithinAbs(wall, 1e-6));
    CHECK_THAT(shell.nearestFace({wall + 5.0, b / 2, c / 2}).point[0], WithinAbs(wall, 1e-6));
    CHECK_THAT(shell.nearestFace({a / 2, b - wall - 5.0, c / 2}).point[1], WithinAbs(b - wall, 1e-6));
  }
  // As thick as the blends or more, the inner blends would have no radius left.
  for (const double wall : {r, 10.0}) {
    INFO("wall " << wall);
    CHECK_THROWS_WITH(box.shelled(top, wall, false, "shell"), Catch::Matchers::ContainsSubstring("could not be shelled"));
  }
}

TEST_CASE("An I-beam opened through the side of its web is hollowed by its skin taken out", "[step-parts][shell]") {
  // Flanges 10 x 2, web 1.5 x 16, 4000 long. Inward by 0.5 the skin is an I of flanges 9 x 1 and web 0.5 x 17,
  // 3999 long; the opening through the web side takes 0.5 x 17 over that length.
  const kernel::Solid beam = std::move(recipe("scale-slender-beam").build().front());
  const double length = 4000.0;
  const double wall = 0.5;
  // Drawn on the plane YZ and extruded along X.
  const auto side = beam.nearestFace({2000.0, 0.75, 10.0});
  REQUIRE_THAT(side.point[1], WithinAbs(0.75, 1e-9));
  const std::array<std::uint32_t, 1> web{side.face};
  std::vector<kernel::Solid> shell;
  shell.push_back(beam.shelled(web, wall, false, "shell"));
  CHECK(kernel::detail::lastShellWay == 7);
  const stepparts::Measures made = stepparts::measuresOf(shell);
  CHECK(made.valid);
  CHECK(made.bodies == 1);
  CHECK_THAT(made.volume, WithinRel(64.0 * length - (26.5 + 8.5) * (length - 2 * wall), 1e-6));
  // 13 faces outside, 2 strips left of the web side at the ends and 2 of the flanges in its plane, 11 inside
  // along the beam and 2 at its ends.
  CHECK(made.faces == 30);
  CHECK(made.edges > made.faces);
}

TEST_CASE("A machined block whose sharp walls the library cannot join is shelled with rounded inner corners", "[step-parts][shell]") {
  // 120 x 80 x 40, its pockets, slots and counterbores on top, ten holes of radius 4 through: opened at the bottom.
  std::vector<kernel::Solid> built = recipe("prism-machined-block").build();
  const kernel::Solid& block = built.front();
  const stepparts::Measures before = stepparts::measuresOf(built);
  const std::array<std::uint32_t, 1> bottom{block.nearestFace({60.0, 40.0, 0.0}).face};
  const double open = before.area - (120.0 * 80.0 - 10.0 * pi * 16.0);
  const double wall = 0.5;
  std::vector<kernel::Solid> shell;
  shell.push_back(block.shelled(bottom, wall, false, "shell"));
  CHECK(kernel::detail::lastShellWay == 8);
  const stepparts::Measures made = stepparts::measuresOf(shell);
  CHECK(made.valid);
  CHECK(made.bodies == 1);
  CHECK_THAT(made.volume, WithinRel(open * wall, 0.06));
  CHECK(made.faces > 2 * before.faces - 1);
  CHECK(made.edges > made.faces);
  // At 1 the arcs gave a valid body short of a third of its wall: a fallback must come near the wall's volume.
  CHECK_THROWS_WITH(block.shelled(bottom, 1.0, false, "shell"), Catch::Matchers::ContainsSubstring("could not be shelled"));
  // A face of its own thickness: the wall of the arcs measured behind it at that thickness.
  const std::array<std::pair<std::uint32_t, double>, 1> thicker{std::pair{block.nearestFace({5.0, 5.0, 40.0}).face, 0.8}};
  std::vector<kernel::Solid> own;
  own.push_back(block.shelled(bottom, wall, false, "shell", thicker));
  CHECK(kernel::detail::lastShellWay == 8);
  CHECK_THAT(own.front().nearestFace({5.0, 5.0, 39.1}).point[2], WithinAbs(40.0 - 0.8, 1e-6));
  CHECK(stepparts::measuresOf(own).valid);
  CHECK(stepparts::measuresOf(own).bodies == 1);
}

TEST_CASE("The wall of a shell is measured behind each face kept, not by its volume", "[step-parts][shell]") {
  // A cube of 2 shelled by 0.5: 6.5 of wall against 10 for its area times the thickness, a ratio of 0.65
  // that a volume band refuses; its wall is right everywhere.
  const HandShell thin = handShell(2.0, gp_Pnt(0.5, 0.5, 0.5), gp_Pnt(1.5, 1.5, 2.0), 0.5, 0.5);
  CHECK_THAT(volumeOf(thin.result), WithinRel(6.5, 1e-9));
  CHECK(kernel::detail::wallAsAsked(thin.cube, thin.kept, thin.result));
  // A cube of 10 shelled by 0.5 with its cavity moved by 0.25: the volume of the right wall, the left one 0.25
  // and the right one 0.75.
  const HandShell even = handShell(10.0, gp_Pnt(0.5, 0.5, 0.5), gp_Pnt(9.5, 9.5, 10.0), 0.5, 0.5);
  const HandShell skewed = handShell(10.0, gp_Pnt(0.25, 0.5, 0.5), gp_Pnt(9.25, 9.5, 10.0), 0.5, 0.5);
  CHECK_THAT(volumeOf(skewed.result), WithinRel(volumeOf(even.result), 1e-9));
  CHECK(kernel::detail::wallAsAsked(even.cube, even.kept, even.result));
  CHECK_FALSE(kernel::detail::wallAsAsked(skewed.cube, skewed.kept, skewed.result));
  // A face of its own thickness: right at 0.75 when asked 0.75, wrong when asked the 0.5 of the others.
  const HandShell own = handShell(10.0, gp_Pnt(0.5, 0.5, 0.5), gp_Pnt(9.25, 9.5, 10.0), 0.5, 0.75);
  CHECK(kernel::detail::wallAsAsked(own.cube, own.kept, own.result));
  const HandShell asked = handShell(10.0, gp_Pnt(0.5, 0.5, 0.5), gp_Pnt(9.25, 9.5, 10.0), 0.5, 0.5);
  CHECK_FALSE(kernel::detail::wallAsAsked(asked.cube, asked.kept, asked.result));
  // A wall gone: the cavity reaching the face at x = 10.
  const HandShell open = handShell(10.0, gp_Pnt(0.5, 0.5, 0.5), gp_Pnt(10.0, 9.5, 10.0), 0.5, 0.5);
  CHECK_FALSE(kernel::detail::wallAsAsked(open.cube, open.kept, open.result));
}

TEST_CASE("An opening is cut straight only where its neighbours meet it square all along its edges", "[step-parts][shell]") {
  // A square of 20 at z = 0 ruled to the same square turned by 10 degrees at z = 10: each twisted side meets
  // the top square at the middle of its edge only.
  BRepOffsetAPI_ThruSections loft(true, true);
  for (const auto& [turn, z] : {std::pair{0.0, 0.0}, std::pair{10.0, 10.0}}) {
    BRepBuilderAPI_MakePolygon square;
    for (int corner = 0; corner < 4; ++corner) {
      const double angle = (45.0 + 90.0 * corner + turn) * pi / 180.0;
      square.Add(gp_Pnt(10.0 * std::numbers::sqrt2 * std::cos(angle), 10.0 * std::numbers::sqrt2 * std::sin(angle), z));
    }
    square.Close();
    loft.AddWire(square.Wire());
  }
  loft.Build();
  REQUIRE(loft.IsDone());
  const TopoDS_Shape twisted = loft.Shape();
  const TopoDS_Shape box = BRepPrimAPI_MakeBox(gp_Pnt(-10, -10, 0), 20, 20, 10).Shape();
  const auto top = [](const TopoDS_Shape& body) {
    for (TopExp_Explorer face(body, TopAbs_FACE); face.More(); face.Next()) {
      GProp_GProps props;
      BRepGProp::SurfaceProperties(face.Current(), props);
      if (std::abs(props.CentreOfMass().Z() - 10.0) < 1e-9) {
        return std::vector<TopoDS_Shape>{face.Current()};
      }
    }
    return std::vector<TopoDS_Shape>{};
  };
  REQUIRE(top(twisted).size() == 1);
  CHECK_FALSE(kernel::detail::squareOpening(twisted, top(twisted)));
  CHECK(kernel::detail::squareOpening(box, top(box)));
}

TEST_CASE("The faces of a shell by its skin keep their names when its thickness is edited", "[step-parts][shell]") {
  const kernel::Solid beam = std::move(recipe("scale-slender-beam").build().front());
  const std::array<std::uint32_t, 1> web{beam.nearestFace({2000.0, 0.75, 10.0}).face};
  std::vector<std::vector<std::string>> names;
  for (const double wall : {0.5, 0.6}) {
    INFO("wall " << wall);
    const kernel::Solid shell = beam.shelled(web, wall, false, "shell");
    CHECK(kernel::detail::lastShellWay == 7);
    names.push_back(shell.faceNames());
    std::sort(names.back().begin(), names.back().end());
    CHECK(std::none_of(names.back().begin(), names.back().end(), [](const std::string& name) { return name.find(":band:") != std::string::npos; }));
    CHECK(std::adjacent_find(names.back().begin(), names.back().end()) == names.back().end());
    // The inner side of the web, across the opening from its side removed, found again by name.
    const auto inner = shell.nearestFace({2000.0, 0.0, 10.0});
    CHECK_THAT(inner.point[1], WithinAbs(-0.75 + wall, 1e-6));
    CHECK(shell.faceNames()[inner.face - 1].starts_with("shell:offset:"));
  }
  CHECK(names[0] == names[1]);
}

TEST_CASE("A shell opened through a face its walls do not meet square is made by its skin reaching the face", "[step-parts][shell]") {
  // A block 40 x 30 whose top rises from 20 at y = 0 at 20 degrees: inward by 1, the cavity runs from 1 to 39,
  // 1 to 29 and from 1 up to the top itself.
  const double slope = std::tan(20.0 * pi / 180.0);
  const double s = std::sin(20.0 * pi / 180.0);
  const double c = std::cos(20.0 * pi / 180.0);
  const kernel::Frame plane{{0.0, 0.0, 20.0}, {1.0, 0.0, 0.0}, {0.0, c, s}, {0.0, -s, c}};
  const kernel::Solid block = kernel::Solid::box({0.0, 0.0, 0.0}, 40.0, 30.0, 40.0, "block").trimmed(plane, "top");
  const std::array<std::uint32_t, 1> top{block.nearestFace({20.0, 15.0, 20.0 + 15.0 * slope}).face};
  const double wall = 1.0;
  const double volume = 40.0 * 30.0 * (20.0 + 15.0 * slope) - 38.0 * 28.0 * (20.0 + 15.0 * slope - wall);
  {
    const FromWay skin(11);
    const kernel::Solid shell = block.shelled(top, wall, false, "shell");
    CHECK(kernel::detail::lastShellWay == 11);
    checkBoxShell(shell, volume);
    CHECK_THAT(shell.nearestFace({20.0, 15.0, 10.0}).point[2], WithinAbs(wall, 1e-6));
    CHECK_THAT(shell.nearestFace({20.0, 5.0, 10.0}).point[1], WithinAbs(wall, 1e-6));
    CHECK_THAT(shell.nearestFace({20.0, 25.0, 12.0}).point[1], WithinAbs(30.0 - wall, 1e-6));
    CHECK_THAT(shell.nearestFace({35.0, 15.0, 12.0}).point[0], WithinAbs(40.0 - wall, 1e-6));
  }
  // The first way that succeeds gives the same body.
  checkBoxShell(block.shelled(top, wall, false, "shell"), volume);
}

TEST_CASE("A shell opened through a cylindrical face is made by its skin reaching the face", "[step-parts][shell]") {
  // A block 30 wide and 20 high ended at x = 40 on its edges by an arc of radius 30 centred on y = 15, meeting the
  // sides at 60 degrees. Inward by 1 the cavity is the section inside the arc from x = 1 and y = 1 to 29, 18 high.
  const double radius = 30.0;
  const double centre = 40.0 - std::sqrt(radius * radius - 15.0 * 15.0);
  const kernel::Solid block = kernel::Solid::box({0.0, 0.0, 0.0}, 50.0, 30.0, 20.0, "block")
                                  .intersected(kernel::Solid::cylinder({centre, 15.0, -1.0}, {0.0, 0.0, 1.0}, radius, 22.0, "arc"));
  // The arc in one face, or two where the seam of its cylinder parts it.
  std::vector<std::uint32_t> end;
  for (std::uint32_t id = 1; id <= block.faceNames().size(); ++id) {
    const auto at = block.faceCentroid(id);
    if (std::abs(std::hypot(at[0] - centre, at[1] - 15.0) - radius) < 2.0) {
      end.push_back(id);
    }
  }
  REQUIRE((end.size() == 1 || end.size() == 2));
  const double wall = 1.0;
  const auto section = [&](double inset) {
    const double half = 15.0 - inset;
    return (30.0 - 2 * inset) * (centre - inset) + half * std::sqrt(radius * radius - half * half) + radius * radius * std::asin(half / radius);
  };
  const double volume = section(0.0) * 20.0 - section(wall) * (20.0 - 2 * wall);
  {
    const FromWay skin(11);
    const kernel::Solid shell = block.shelled(end, wall, false, "shell");
    CHECK(kernel::detail::lastShellWay == 11);
    checkBoxShell(shell, volume, end.size());
    CHECK_THAT(shell.nearestFace({20.0, 15.0, 5.0}).point[2], WithinAbs(wall, 1e-6));
    CHECK_THAT(shell.nearestFace({5.0, 15.0, 10.0}).point[0], WithinAbs(wall, 1e-6));
    CHECK_THAT(shell.nearestFace({20.0, 26.0, 10.0}).point[1], WithinAbs(30.0 - wall, 1e-6));
    CHECK(shell.faceNames()[shell.nearestFace({centre + radius, 15.0, 0.5}).face - 1].starts_with("shell:rim:"));
  }
  checkBoxShell(block.shelled(end, wall, false, "shell"), volume, end.size());
}

TEST_CASE("A shell opened through a B-spline face is made by its skin reaching the face", "[step-parts][shell]") {
  // A block 40 x 30 under z = 20 + 0.1 x + 0.005 (y - 15)^2, a B-spline of degrees 1 and 2, read from STEP. The
  // volume is 24000 + 2400 + 450; inward by 1, the cavity is that height less 1 over 1..39 by 1..29.
  TColgp_Array2OfPnt poles(1, 2, 1, 3);
  for (int i = 1; i <= 2; ++i) {
    const double x = i == 1 ? 0.0 : 40.0;
    for (int j = 1; j <= 3; ++j) {
      poles(i, j) = gp_Pnt(x, 15.0 * (j - 1), 20.0 + 0.1 * x + (j == 2 ? -1.125 : 1.125));
    }
  }
  TColStd_Array1OfReal knots(1, 2);
  knots(1) = 0.0;
  knots(2) = 1.0;
  TColStd_Array1OfInteger linear(1, 2);
  linear.Init(2);
  TColStd_Array1OfInteger quadratic(1, 2);
  quadratic.Init(3);
  const Handle(Geom_BSplineSurface) surface = new Geom_BSplineSurface(poles, knots, knots, linear, quadratic, 1, 2);
  const TopoDS_Shape prism = BRepPrimAPI_MakePrism(BRepBuilderAPI_MakeFace(surface, 1e-7).Face(), gp_Vec(0, 0, -60)).Shape();
  const TopoDS_Shape shape = BRepAlgoAPI_Common(prism, BRepPrimAPI_MakeBox(gp_Pnt(0, 0, 0), 40, 30, 50).Shape()).Shape();
  const kernel::StepImport read = kernel::importStep(kernel::detail::stepText(shape, "mm", "top"), "block");
  REQUIRE(read.solids.size() == 1);
  const kernel::Solid& block = read.solids.front();
  REQUIRE(block.faceNames().size() == 6);
  REQUIRE_THAT(stepparts::measuresOf(read.solids).volume, WithinRel(26850.0, 1e-6));
  const std::array<std::uint32_t, 1> top{block.nearestFace({20.0, 15.0, 22.0}).face};
  const double wall = 1.0;
  const double half = 15.0 - wall;
  const double cavity = 38.0 * 28.0 * (20.0 - wall) + 0.1 * 28.0 * 20.0 * 38.0 + 0.005 * 38.0 * 2.0 * half * half * half / 3.0;
  {
    const FromWay skin(11);
    const kernel::Solid shell = block.shelled(top, wall, false, "shell");
    CHECK(kernel::detail::lastShellWay == 11);
    checkBoxShell(shell, 26850.0 - cavity);
    CHECK_THAT(shell.nearestFace({20.0, 15.0, 8.0}).point[2], WithinAbs(wall, 1e-6));
    CHECK_THAT(shell.nearestFace({4.0, 15.0, 12.0}).point[0], WithinAbs(wall, 1e-6));
  }
  checkBoxShell(block.shelled(top, wall, false, "shell"), 26850.0 - cavity);
}

TEST_CASE("A shell whose thickness exceeds a convex radius is refused at once naming the face", "[step-parts][shell]") {
  kernel::Solid box = kernel::Solid::box({0.0, 0.0, 0.0}, 100.0, 80.0, 50.0, "box");
  std::vector<std::uint32_t> edges;
  for (std::uint32_t id = 1; id <= box.edgeCount(); ++id) {
    edges.push_back(id);
  }
  box = box.filletEdges(edges, 8.0);
  const std::array<std::uint32_t, 1> top{box.nearestFace({50.0, 40.0, 50.0}).face};
  for (const double wall : {8.0, 10.0}) {
    INFO("wall " << wall);
    const auto started = std::chrono::steady_clock::now();
    CHECK_THROWS_WITH(box.shelled(top, wall, false, "shell"),
                      Catch::Matchers::ContainsSubstring("could not be shelled with this thickness: the face ") &&
                          Catch::Matchers::ContainsSubstring("curves with a radius of 8, no more than the thickness of " + kernel::detail::lengthText(wall)));
    CHECK(std::chrono::steady_clock::now() - started < std::chrono::seconds(10));
  }
  // A hole is concave: inward, its wall grows away from its axis whatever its radius.
  const kernel::Solid drilled = kernel::Solid::box({0.0, 0.0, 0.0}, 40.0, 30.0, 20.0, "plate")
                                    .subtracted(kernel::Solid::cylinder({20.0, 15.0, -1.0}, {0.0, 0.0, 1.0}, 0.5, 22.0, "hole"));
  const std::array<std::uint32_t, 1> lid{drilled.nearestFace({5.0, 5.0, 20.0}).face};
  std::vector<kernel::Solid> shell;
  shell.push_back(drilled.shelled(lid, 2.0, false, "shell"));
  CHECK(stepparts::measuresOf(shell).valid);
  CHECK(stepparts::measuresOf(shell).bodies == 1);
}
