// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Steady conduction against answers known in closed form: a linear profile is exact on parabolic
// tetrahedra, a parabolic one exact but for the faceting of curved faces.
#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>
#include <catch2/matchers/catch_matchers_string.hpp>

#include <cmath>
#include <cstdlib>
#include <numbers>
#include <string>
#include <utility>

#include "assembly_support.hpp"
#include "model/materials.hpp"

using namespace assembled;
using Catch::Matchers::ContainsSubstring;
using Catch::Matchers::WithinAbs;
using Catch::Matchers::WithinRel;

namespace {

constexpr double conductivity = 50.0;  // W/(m K)
constexpr double hot = 373.15;
constexpr double cold = 293.15;

void giveMaterial(Session& session, std::uint32_t doc, bool conducting = true) {
  Json material = {{"name", "Bench steel"},       {"category", "Steel"},       {"density", 7850.0},       {"youngsModulus", 210e9},
                   {"poissonRatio", 0.3},         {"thermalExpansion", 12e-6}, {"color", {0.5, 0.5, 0.5}}};
  if (conducting) {
    material["thermalConductivity"] = conductivity;
  }
  REQUIRE(errorOf(call(session, "material.save", {{"doc", doc}, {"material", material}})).empty());
  const std::string body = call(session, "doc.state", {{"doc", doc}})["bodies"][0]["name"].get<std::string>();
  REQUIRE(errorOf(call(session, "material.assign", {{"doc", doc}, {"bodies", Json::array({body})}, {"material", "Bench steel"}})).empty());
}

Json temperatureOn(const std::string& name, const std::string& face, double kelvin) {
  return {{"name", name}, {"type", "temperature"}, {"faces", Json::array({face})}, {"temperature", kelvin}};
}

Json convectionOn(const std::string& name, const std::string& face, double coefficient, double ambient) {
  return {{"name", name}, {"type", "convection"}, {"faces", Json::array({face})}, {"coefficient", coefficient}, {"ambient", ambient}};
}

Json thermalStudy(const std::string& name, double size, Json constraints, Json loads = Json::array()) {
  return {{"name", name}, {"type", "thermal"}, {"mesh", {{"size", size}}}, {"constraints", std::move(constraints)}, {"loads", std::move(loads)}};
}

Json solved(Session& session, std::uint32_t doc, const std::string& study, std::size_t threads = 2) {
  Json result = call(session, "solve.run", {{"doc", doc}, {"study", study}, {"threads", threads}});
  INFO(result.dump().substr(0, 2000));
  REQUIRE(errorOf(result).empty());
  return result;
}

Json values(Session& session, std::uint32_t doc, const std::string& study, const std::string& name) {
  Json result = call(session, "results.field", {{"doc", doc}, {"study", study}, {"field", name}});
  REQUIRE(errorOf(result).empty());
  return result["values"];
}

double flowOf(const Json& summary, const std::string& name) {
  for (const Json& flow : summary["heatFlows"]) {
    if (flow["name"] == name) {
      return flow["heat"].get<double>();
    }
  }
  FAIL("no heat flow named " << name);
  return 0.0;
}

// The temperature at every surface vertex against `exact` of its position, in mm.
template <typename Exact>
double largestError(Session& session, std::uint32_t doc, const std::string& study, Exact exact) {
  const Json surface = call(session, "mesh.surface", {{"doc", doc}, {"study", study}});
  const Json t = values(session, doc, study, "temperature");
  REQUIRE(surface["positions"].size() == 3 * t.size());
  double worst = 0.0;
  for (std::size_t v = 0; v < t.size(); ++v) {
    const double x = surface["positions"][3 * v].get<double>();
    const double y = surface["positions"][3 * v + 1].get<double>();
    const double z = surface["positions"][3 * v + 2].get<double>();
    worst = std::max(worst, std::abs(t[v].get<double>() - exact(x, y, z)));
  }
  return worst;
}

}  // namespace

TEST_CASE("a thermal study is kept with its temperatures, convections, fluxes and generations, and refuses structural items") {
  Session session("test");
  const auto doc = blockPart(session, "Slab", 100.0, 20.0, 20.0);
  const Json study = thermalStudy("Heat", 5.0, {temperatureOn("Hot", "box:1:xmin", hot), convectionOn("Air", "box:1:xmax", 25.0, cold)},
                                  Json::array({Json{{"name", "Sun"}, {"type", "heatFlux"}, {"faces", Json::array({"box:1:ymax"})}, {"flux", 800.0}},
                                               Json{{"name", "Coil"}, {"type", "heatGeneration"}, {"bodies", Json::array()}, {"power", 1e5}}}));
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json kept = call(session, "doc.state", {{"doc", doc}})["studies"][0];
  CHECK(kept["type"] == "thermal");
  CHECK(kept["constraints"][1]["coefficient"] == 25.0);
  CHECK(kept["loads"][1]["power"] == 1e5);

  Json wrong = study;
  wrong["constraints"].push_back({{"name", "Root"}, {"type", "fixed"}, {"faces", Json::array({"box:1:zmin"})}});
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", wrong}})), ContainsSubstring("a temperature or a convection"));
  wrong = study;
  wrong["loads"].push_back({{"name", "Pull"}, {"type", "pressure"}, {"faces", Json::array({"box:1:zmin"})}, {"pressure", 1.0}});
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", wrong}})), ContainsSubstring("a heatFlux or a heatGeneration"));
  wrong = study;
  wrong["constraints"][0]["temperature"] = -10.0;
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", wrong}})), ContainsSubstring("kelvin"));
  wrong = study;
  wrong["constraints"][1]["coefficient"] = 0.0;
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", wrong}})), ContainsSubstring("above 0"));

  // A material without conductivity is a problem of the study, named.
  giveMaterial(session, doc, false);
  const Json problems = call(session, "study.check", {{"doc", doc}, {"study", "Heat"}})["problems"];
  REQUIRE(problems.size() == 1);
  CHECK_THAT(problems[0].get<std::string>(), ContainsSubstring("no thermal conductivity"));

  // The library knows the conductivity of its materials.
  const Json* steel = model::libraryMaterial("Steel S235JR");
  REQUIRE(steel != nullptr);
  CHECK((*steel)["thermalConductivity"] == 53.0);
  // The values of decision 264 checked against public datasheets.
  for (const auto& [name, k] : std::initializer_list<std::pair<const char*, double>>{
           {"Steel 11SMnPb30", 57.0}, {"Aluminium 2017A-T4", 150.0}, {"Brass CuZn39Pb3", 123.0}, {"Aluminium Bronze CW307G (CuAl10Ni5Fe4)", 50.0}, {"PE-HD", 0.45}, {"Copper Cu-ETP", 390.0}}) {
    const Json* record = model::libraryMaterial(name);
    REQUIRE(record != nullptr);
    CHECK((*record)["thermalConductivity"].get<double>() == k);
  }
  for (const Json& record : model::materialLibrary()) {
    CHECK(record["thermalConductivity"].get<double>() > 0);
  }
}

TEST_CASE("a slab between two temperatures: a linear profile, the exact flux, the heat in equal to the heat out") {
  Session session("test");
  const auto doc = blockPart(session, "Slab", 100.0, 20.0, 20.0);
  giveMaterial(session, doc);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", thermalStudy("Wall", 5.0, {temperatureOn("Hot", "box:1:xmin", hot), temperatureOn("Cold", "box:1:xmax", cold)})}}))
              .empty());
  const Json summary = solved(session, doc, "Wall", 1);
  CHECK(summary["type"] == "thermal");
  CHECK(summary["method"] == "cholmod");
  CHECK(summary["imbalance"].get<double>() < 1e-6);
  CHECK(largestError(session, doc, "Wall", [](double x, double, double) { return hot - (hot - cold) * x / 100.0; }) < 1e-7);
  // q = k dT / L along +X, through 20 x 20 mm.
  const double flux = conductivity * (hot - cold) / 0.1;
  CHECK_THAT(summary["fields"]["heatFlux"]["min"].get<double>(), WithinRel(flux, 1e-6));
  CHECK_THAT(summary["fields"]["heatFlux"]["max"].get<double>(), WithinRel(flux, 1e-6));
  CHECK_THAT(summary["fields"]["heatFluxX"]["max"].get<double>(), WithinRel(flux, 1e-6));
  CHECK_THAT(summary["fields"]["temperature"]["max"].get<double>(), WithinRel(hot, 1e-12));
  CHECK_THAT(flowOf(summary, "Hot"), WithinRel(flux * 4e-4, 1e-6));
  CHECK_THAT(flowOf(summary, "Cold"), WithinRel(-flux * 4e-4, 1e-6));
  const Json vectors = values(session, doc, "Wall", "heatFluxVector");
  REQUIRE(vectors.size() == 3 * values(session, doc, "Wall", "temperature").size());
  CHECK_THAT(vectors[0].get<double>(), WithinRel(flux, 1e-6));
  CHECK_THAT(vectors[1].get<double>(), WithinAbs(0.0, 1e-6 * flux));
  CHECK_THAT(errorOf(call(session, "results.field", {{"doc", doc}, {"study", "Wall"}, {"field", "vonMises"}})), ContainsSubstring("temperatures and heat fluxes only"));

  // The same on four threads, and through the iterative solver.
  const Json one = values(session, doc, "Wall", "temperature");
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", thermalStudy("Wall", 5.0, {temperatureOn("Hot", "box:1:xmin", hot), temperatureOn("Cold side", "box:1:xmax", cold)})}}))
              .empty());
  CHECK(call(session, "results.summary", {{"doc", doc}, {"study", "Wall"}})["current"] == false);
  solved(session, doc, "Wall", 4);
  const Json four = values(session, doc, "Wall", "temperature");
  for (std::size_t v = 0; v < one.size(); ++v) {
    CHECK(std::abs(one[v].get<double>() - four[v].get<double>()) <= 1e-9 * hot);
  }
  ::setenv("MONGE3D_DIRECT_LIMIT", "0", 1);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", thermalStudy("Wall", 5.0, {temperatureOn("Hot", "box:1:xmin", hot), temperatureOn("Cold", "box:1:xmax", cold)})}}))
              .empty());
  const Json iterative = solved(session, doc, "Wall");
  ::unsetenv("MONGE3D_DIRECT_LIMIT");
  CHECK(iterative["method"] == "amg-cg");
  CHECK(iterative["imbalance"].get<double>() < 1e-6);
  CHECK(largestError(session, doc, "Wall", [](double x, double, double) { return hot - (hot - cold) * x / 100.0; }) < 1e-5);
}

TEST_CASE("a slab cooled by convection on one side: the temperature drop shared by the Biot number") {
  Session session("test");
  const auto doc = blockPart(session, "Slab", 100.0, 20.0, 20.0);
  giveMaterial(session, doc);
  // Bi = h L / k = 1: the drop through the slab equals the drop into the air.
  const double h = 500.0;
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", thermalStudy("Fin", 5.0, {temperatureOn("Hot", "box:1:xmin", hot), convectionOn("Air", "box:1:xmax", h, cold)})}}))
              .empty());
  const Json summary = solved(session, doc, "Fin");
  const double flux = (hot - cold) / (0.1 / conductivity + 1 / h);
  const double face = cold + flux / h;
  CHECK(summary["imbalance"].get<double>() < 1e-6);
  CHECK_THAT(summary["fields"]["temperature"]["min"].get<double>(), WithinRel(face, 1e-9));
  CHECK_THAT(summary["fields"]["heatFluxX"]["min"].get<double>(), WithinRel(flux, 1e-6));
  CHECK_THAT(flowOf(summary, "Hot"), WithinRel(flux * 4e-4, 1e-6));
  CHECK_THAT(flowOf(summary, "Air"), WithinRel(-flux * 4e-4, 1e-6));
  CHECK(largestError(session, doc, "Fin", [&](double x, double, double) { return hot - (hot - face) * x / 100.0; }) < 1e-7);

  // A flux in, the convection out: the faces settle where the air takes it all.
  const double given = 2e4;
  REQUIRE(errorOf(call(session, "study.save",
                       {{"doc", doc},
                        {"study", thermalStudy("Heated", 5.0, {convectionOn("Air", "box:1:xmax", h, cold)},
                                               Json::array({Json{{"name", "Heater"}, {"type", "heatFlux"}, {"faces", Json::array({"box:1:xmin"})}, {"flux", given}}}))}}))
              .empty());
  const Json heated = solved(session, doc, "Heated");
  CHECK(heated["imbalance"].get<double>() < 1e-6);
  CHECK_THAT(heated["fields"]["temperature"]["min"].get<double>(), WithinRel(cold + given / h, 1e-9));
  CHECK_THAT(heated["fields"]["temperature"]["max"].get<double>(), WithinRel(cold + given / h + given * 0.1 / conductivity, 1e-9));
  CHECK_THAT(flowOf(heated, "Heater"), WithinRel(given * 4e-4, 1e-12));
  CHECK_THAT(flowOf(heated, "Air"), WithinRel(-given * 4e-4, 1e-6));
}

TEST_CASE("a cylinder generating heat inside its wall held at one temperature: the parabolic profile of the conduction equation") {
  Session session("test");
  const auto doc = cylinderPart(session, "Rod", 40.0, 20.0);
  giveMaterial(session, doc);
  const double q = 1e6;  // W/m3
  REQUIRE(errorOf(call(session, "study.save",
                       {{"doc", doc},
                        {"study", thermalStudy("Core", 3.0, {temperatureOn("Wall", "cylinder:1:wall", cold)},
                                               Json::array({Json{{"name", "Current"}, {"type", "heatGeneration"}, {"bodies", Json::array()}, {"power", q}}}))}}))
              .empty());
  const Json summary = solved(session, doc, "Core");
  // T = Tw + q (R^2 - r^2) / (4 k), the ends insulated; the flux q r / 2, largest on the wall.
  const double radius = 0.02;
  const double rise = q * radius * radius / (4 * conductivity);
  CHECK(summary["imbalance"].get<double>() < 1e-6);
  CHECK_THAT(summary["fields"]["temperature"]["max"].get<double>() - cold, WithinRel(rise, 0.02));
  CHECK(largestError(session, doc, "Core", [&](double x, double y, double) { return cold + q * (radius * radius - (x * x + y * y) * 1e-6) / (4 * conductivity); }) < 0.01 * rise);
  CHECK_THAT(summary["fields"]["heatFlux"]["max"].get<double>(), WithinRel(q * radius / 2, 0.03));
  const double generated = q * std::numbers::pi * radius * radius * 0.02;
  CHECK_THAT(flowOf(summary, "Current"), WithinRel(generated, 0.005));
  CHECK_THAT(flowOf(summary, "Wall"), WithinRel(-flowOf(summary, "Current"), 1e-6));
}

TEST_CASE("a thermal study is refused when nothing fixes the temperature; two equal temperatures share their edge's heat") {
  Session session("test");
  const auto doc = blockPart(session, "Slab", 40.0, 20.0, 20.0);
  giveMaterial(session, doc);
  REQUIRE(errorOf(call(session, "study.save",
                       {{"doc", doc},
                        {"study", thermalStudy("Float", 10.0, Json::array(), Json::array({Json{{"name", "Heater"}, {"type", "heatFlux"}, {"faces", Json::array({"box:1:xmin"})}, {"flux", 1e3}}}))}}))
              .empty());
  CHECK_THAT(call(session, "study.check", {{"doc", doc}, {"study", "Float"}})["problems"][0].get<std::string>(), ContainsSubstring("no constraint"));

  // At one temperature, the shared edge is held by both, and each takes a share of its heat.
  REQUIRE(errorOf(call(session, "study.save",
                       {{"doc", doc}, {"study", thermalStudy("Agree", 10.0, {temperatureOn("Hot", "box:1:xmin", hot), temperatureOn("Also hot", "box:1:ymin", hot), convectionOn("Air", "box:1:xmax", 100.0, cold)})}}))
              .empty());
  const Json agree = solved(session, doc, "Agree");
  CHECK(agree["imbalance"].get<double>() < 1e-6);
  CHECK_THAT(flowOf(agree, "Hot") + flowOf(agree, "Also hot"), WithinRel(-flowOf(agree, "Air"), 1e-6));
}

TEST_CASE("a body held by convection alone: a slab generating heat cooled on both ends, exact on parabolic tetrahedra") {
  Session session("test");
  const auto doc = blockPart(session, "Slab", 100.0, 20.0, 20.0);
  giveMaterial(session, doc);
  const double q = 1e5;  // W/m3
  const double h = 500.0;
  const double length = 0.1;
  REQUIRE(errorOf(call(session, "study.save",
                       {{"doc", doc},
                        {"study", thermalStudy("Cooled", 5.0, {convectionOn("Left", "box:1:xmin", h, cold), convectionOn("Right", "box:1:xmax", h, cold)},
                                               Json::array({Json{{"name", "Current"}, {"type", "heatGeneration"}, {"bodies", Json::array()}, {"power", q}}}))}}))
              .empty());
  CHECK(call(session, "study.check", {{"doc", doc}, {"study", "Cooled"}})["problems"].empty());
  const Json summary = solved(session, doc, "Cooled");
  // T = Ta + q L / (2 h) + q x (L - x) / (2 k), x in m: each end gives the air half of q V.
  const auto exact = [&](double x, double, double) { return cold + q * length / (2 * h) + q * (x * 1e-3) * (length - x * 1e-3) / (2 * conductivity); };
  CHECK(summary["imbalance"].get<double>() < 1e-6);
  CHECK_THAT(summary["fields"]["temperature"]["min"].get<double>(), WithinRel(cold + q * length / (2 * h), 1e-9));
  CHECK(largestError(session, doc, "Cooled", exact) < 1e-7);
  const double volume = length * 0.02 * 0.02;
  CHECK_THAT(flowOf(summary, "Current"), WithinRel(q * volume, 1e-12));
  CHECK_THAT(flowOf(summary, "Left"), WithinRel(-q * volume / 2, 1e-6));
  CHECK_THAT(flowOf(summary, "Right"), WithinRel(-q * volume / 2, 1e-6));
  // The flux q (x - L/2), largest at the ends.
  CHECK_THAT(summary["fields"]["heatFluxX"]["max"].get<double>(), WithinRel(q * length / 2, 1e-6));
  CHECK_THAT(summary["fields"]["heatFluxX"]["min"].get<double>(), WithinRel(-q * length / 2, 1e-6));
}

TEST_CASE("a heated rod cooled through its curved wall: the convection integrated on the parabolic triangles") {
  Session session("test");
  const auto doc = cylinderPart(session, "Rod", 40.0, 20.0);
  giveMaterial(session, doc);
  const double q = 1e6;  // W/m3
  const double h = 500.0;
  REQUIRE(errorOf(call(session, "study.save",
                       {{"doc", doc},
                        {"study", thermalStudy("Air", 3.0, {convectionOn("Wall", "cylinder:1:wall", h, cold)},
                                               Json::array({Json{{"name", "Current"}, {"type", "heatGeneration"}, {"bodies", Json::array()}, {"power", q}}}))}}))
              .empty());
  const Json summary = solved(session, doc, "Air");
  // The wall gives the air q pi R^2 per length through 2 pi R: T_wall = Ta + q R / (2 h), the core q R^2 / (4 k) above it.
  const double radius = 0.02;
  const double wall = cold + q * radius / (2 * h);
  const double rise = q * radius * radius / (4 * conductivity);
  CHECK(summary["imbalance"].get<double>() < 1e-6);
  CHECK_THAT(summary["fields"]["temperature"]["min"].get<double>(), WithinAbs(wall, 0.01 * (wall - cold)));
  CHECK_THAT(summary["fields"]["temperature"]["max"].get<double>(), WithinAbs(wall + rise, 0.01 * (wall + rise - cold)));
  CHECK_THAT(flowOf(summary, "Wall"), WithinRel(-flowOf(summary, "Current"), 1e-6));
  CHECK_THAT(flowOf(summary, "Current"), WithinRel(q * std::numbers::pi * radius * radius * 0.02, 0.005));
}

TEST_CASE("two adjacent faces at different temperatures: the shared edge at their average, the square's series solution inside") {
  Session session("test");
  const double side = 40.0;
  const auto doc = blockPart(session, "Square", side, side, 10.0);
  giveMaterial(session, doc);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", thermalStudy("Corner", 4.0, {temperatureOn("Cold", "box:1:xmin", cold), temperatureOn("Hot", "box:1:ymin", hot)})}}))
              .empty());
  const Json summary = solved(session, doc, "Corner");
  CHECK(summary["imbalance"].get<double>() < 1e-6);
  CHECK_THAT(flowOf(summary, "Hot"), WithinRel(-flowOf(summary, "Cold"), 1e-6));
  CHECK_THAT(summary["fields"]["temperature"]["min"].get<double>(), WithinRel(cold, 1e-12));
  CHECK_THAT(summary["fields"]["temperature"]["max"].get<double>(), WithinRel(hot, 1e-12));

  // u = 0 on x = 0, 1 on y = 0, insulated at x = L and y = L, by separation of variables:
  // u = sum 4 / ((2n + 1) pi) sin(l x) cosh(l (L - y)) / cosh(l L), l = (2n + 1) pi / (2 L).
  const auto series = [&](double x, double y) {
    double u = 0.0;
    for (int n = 0; n < 200; ++n) {
      const double l = (2 * n + 1) * std::numbers::pi / (2 * side);
      u += 4 / ((2 * n + 1) * std::numbers::pi) * std::sin(l * x) * std::exp(-l * y) * (1 + std::exp(-2 * l * (side - y))) / (1 + std::exp(-2 * l * side));
    }
    return cold + (hot - cold) * u;
  };
  // By symmetry the far edge, on the diagonal, sits at the average.
  CHECK_THAT(series(side, side), WithinAbs(0.5 * (hot + cold), 1e-9));

  const Json surface = call(session, "mesh.surface", {{"doc", doc}, {"study", "Corner"}});
  const Json t = values(session, doc, "Corner", "temperature");
  std::size_t onEdge = 0;
  double worst = 0.0;
  for (std::size_t v = 0; v < t.size(); ++v) {
    const double x = surface["positions"][3 * v].get<double>();
    const double y = surface["positions"][3 * v + 1].get<double>();
    if (std::abs(x) < 1e-9 && std::abs(y) < 1e-9) {
      ++onEdge;
      CHECK_THAT(t[v].get<double>(), WithinAbs(0.5 * (hot + cold), 1e-9));
    } else if (x >= side / 4 && y >= side / 4) {
      worst = std::max(worst, std::abs(t[v].get<double>() - series(x, y)));
    }
  }
  CHECK(onEdge >= 2);
  INFO("largest error away from the edge " << worst << " K");
  CHECK(worst < 0.01 * (hot - cold));
}
