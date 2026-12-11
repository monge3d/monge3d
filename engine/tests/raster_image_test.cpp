// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "modeling_support.hpp"

using namespace support;

namespace {

// The engine keeps the bytes and never decodes them.
const std::string picture = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8DwnwEIGBkAAP8F/QHzUtkAAAAASUVORK5CYII=";

const model::Feature& featureOf(const Document& document, std::uint32_t id) {
  for (const auto& feature : document.features()) {
    if (feature.id == id) {
      return feature;
    }
  }
  throw std::runtime_error("no feature " + std::to_string(id));
}

std::array<double, 3> corner(const Document& document, std::uint32_t id, std::size_t k) {
  return featureOf(document, id).info.at("corners").at(k).get<std::array<double, 3>>();
}

}  // namespace

TEST_CASE("a raster image lies on its plane, follows it, is saved in the part and makes no body") {
  Document document;
  document.add("block", {{"origin", {0.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  const auto plane = document.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("XY")}, {"distance", 20.0}});
  const auto image = document.add("rasterImage", {{"plane", featureRef(plane)}, {"content", picture}, {"fileName", "board.png"},
                                                  {"width", 100.0}, {"height", 50.0}, {"insertion", {10.0, 5.0}}, {"basepoint", {0.0, 0.0}},
                                                  {"translucency", 50}});
  REQUIRE(featureOf(document, image).error.empty());
  // The lower left corner at the insertion point, the width along X, the height along Y, on the plane.
  CHECK_THAT(corner(document, image, 0)[0], WithinAbs(10.0, 1e-9));
  CHECK_THAT(corner(document, image, 0)[1], WithinAbs(5.0, 1e-9));
  CHECK_THAT(corner(document, image, 0)[2], WithinAbs(20.0, 1e-9));
  CHECK_THAT(corner(document, image, 2)[0], WithinAbs(110.0, 1e-9));
  CHECK_THAT(corner(document, image, 2)[1], WithinAbs(55.0, 1e-9));
  CHECK(document.bodies().size() == 1);
  CHECK_THAT(volume(document), WithinRel(1000.0, 1e-9));

  // Moving the datum plane moves the image.
  document.update(plane, {{"type", "atDistance"}, {"plane", datum("XY")}, {"distance", 35.0}});
  CHECK_THAT(corner(document, image, 3)[2], WithinAbs(35.0, 1e-9));

  // Turned by 90 degrees about its basepoint, the centre by default: the width now runs along Y.
  document.update(image, {{"plane", featureRef(plane)}, {"width", 100.0}, {"height", 50.0}, {"angle", 90.0}, {"translucency", 50}});
  CHECK_THAT(corner(document, image, 0)[0], WithinAbs(25.0, 1e-9));
  CHECK_THAT(corner(document, image, 0)[1], WithinAbs(-50.0, 1e-9));
  CHECK_THAT(corner(document, image, 1)[1], WithinAbs(50.0, 1e-9));
  // An update without the picture keeps it.
  CHECK(featureOf(document, image).params.at("content") == picture);

  // The file holds the picture once, in its pool, and opens alone with it.
  const std::string saved = document.save();
  const Json file = Json::parse(saved);
  CHECK(file.at("contents").size() == 1);
  for (const auto& feature : file.at("features")) {
    CHECK(!feature.at("params").contains("content"));
  }
  const Document reopened = Document::load(saved);
  const auto& again = featureOf(reopened, image);
  CHECK(kernel::textKey(again.params.at("content").get<std::string>()) == kernel::textKey(picture));
  CHECK(again.info.at("imageKey") == featureOf(document, image).info.at("imageKey"));
  CHECK(again.params.at("width") == 100.0);
  CHECK(again.params.at("translucency") == 50);
  for (std::size_t k = 0; k < 4; ++k) {
    for (std::size_t axis = 0; axis < 3; ++axis) {
      CHECK_THAT(corner(reopened, image, k)[axis], WithinAbs(corner(document, image, k)[axis], 1e-9));
    }
  }

  // A second image reuses the picture of the first; neither is in the STEP of the part.
  const auto second = document.add("rasterImage", {{"plane", datum("XZ")}, {"imageOf", image}, {"width", 10.0}, {"height", 5.0}});
  CHECK(featureOf(document, second).params.at("content") == picture);
  CHECK(!featureOf(document, second).params.contains("imageOf"));
  std::vector<const kernel::Solid*> solids;
  for (const auto& body : document.bodies()) {
    solids.push_back(&body.solid);
  }
  REQUIRE(solids.size() == 1);
  const std::string step = kernel::exportStep(solids);
  CHECK(step.find("iVBORw0KGgo") == std::string::npos);
  CHECK(step.find("board") == std::string::npos);

  CHECK(contains(refusal([&] { document.add("rasterImage", {{"plane", datum("XY")}, {"content", "not a picture"}, {"width", 1.0}, {"height", 1.0}}); }), "data URL"));
  CHECK(contains(refusal([&] { document.add("rasterImage", {{"plane", datum("XY")}, {"content", picture}, {"width", 0.0}, {"height", 1.0}}); }), "positive"));
}

TEST_CASE("a raster image is previewed in an empty part") {
  Document document;
  const Json params = {{"plane", datum("XY")}, {"content", picture}, {"fileName", "board.png"}, {"width", 100.0}, {"height", 50.0}, {"translucency", 50}};
  const auto preview = document.previewWithTools(0, "rasterImage", params);
  CHECK(preview.bodies.empty());
  CHECK(preview.tools.empty());
  CHECK(document.features().empty());

  // Edited, the page sends no picture back: the preview keeps the one of the feature.
  const auto image = document.add("rasterImage", params);
  Json resized = params;
  resized.erase("content");
  resized["width"] = 60.0;
  resized["height"] = 30.0;
  CHECK_NOTHROW(document.previewWithTools(image, "rasterImage", resized));
  // Taking the picture of another image of the part is previewed too.
  CHECK_NOTHROW(document.previewWithTools(0, "rasterImage", {{"plane", datum("XZ")}, {"imageOf", image}, {"width", 10.0}, {"height", 5.0}}));
}

TEST_CASE("a raster image is scaled by two points on the picture and two on the model") {
  Document document;
  // 500 pixels apart on the picture, 250 mm apart on the plane: half a millimetre a pixel.
  const Json reference = {{"image", {{100.0, 400.0}, {600.0, 400.0}}}, {"model", {{0.0, 0.0}, {250.0, 0.0}}}};
  const auto image = document.add("rasterImage", {{"plane", datum("XY")}, {"content", picture}, {"pixels", {1000, 500}}, {"width", 1.0}, {"height", 1.0},
                                                  {"scaling", "reference"}, {"reference", reference}});
  REQUIRE(featureOf(document, image).error.empty());
  CHECK_THAT(featureOf(document, image).info.at("size")[0].get<double>(), WithinAbs(500.0, 1e-9));
  CHECK_THAT(featureOf(document, image).info.at("size")[1].get<double>(), WithinAbs(250.0, 1e-9));
  // The first image point, 100 px from the left and 100 px from the bottom, lies on the first model point.
  CHECK_THAT(corner(document, image, 0)[0], WithinAbs(-50.0, 1e-9));
  CHECK_THAT(corner(document, image, 0)[1], WithinAbs(-50.0, 1e-9));
  CHECK_THAT(corner(document, image, 2)[0], WithinAbs(450.0, 1e-9));
  CHECK_THAT(corner(document, image, 2)[1], WithinAbs(200.0, 1e-9));

  // Model points of the part, laid square onto the plane: the image follows them.
  const auto first = document.add("point", {{"at", {10.0, 20.0, 5.0}}});
  const auto second = document.add("point", {{"at", {10.0, 120.0, 5.0}}});
  const Json picked = {{"image", {{0.0, 0.0}, {0.0, 200.0}}}, {"model", {featureRef(first), featureRef(second)}}};
  const auto traced = document.add("rasterImage", {{"plane", datum("XY")}, {"content", picture}, {"pixels", {1000, 500}}, {"width", 1.0}, {"height", 1.0},
                                                   {"scaling", "reference"}, {"reference", picked}});
  REQUIRE(featureOf(document, traced).error.empty());
  CHECK_THAT(featureOf(document, traced).info.at("size")[0].get<double>(), WithinAbs(500.0, 1e-9));
  CHECK_THAT(corner(document, traced, 3)[0], WithinAbs(10.0, 1e-9));
  CHECK_THAT(corner(document, traced, 3)[1], WithinAbs(20.0, 1e-9));
  CHECK_THAT(corner(document, traced, 3)[2], WithinAbs(0.0, 1e-9));
  CHECK_THAT(corner(document, traced, 0)[1], WithinAbs(-230.0, 1e-9));
  document.update(second, {{"at", {10.0, 220.0, 5.0}}});
  CHECK_THAT(featureOf(document, traced).info.at("size")[0].get<double>(), WithinAbs(1000.0, 1e-9));
  CHECK_THAT(featureOf(document, traced).info.at("size")[1].get<double>(), WithinAbs(500.0, 1e-9));

  // Saved and opened again: the same picture, byte for byte, and the same placement.
  const std::string saved = document.save();
  const Document reopened = Document::load(saved);
  for (const auto id : {image, traced}) {
    CHECK(featureOf(reopened, id).params.at("content").get<std::string>() == picture);
    CHECK(featureOf(reopened, id).params.at("reference") == featureOf(document, id).params.at("reference"));
    for (std::size_t k = 0; k < 4; ++k) {
      for (std::size_t axis = 0; axis < 3; ++axis) {
        CHECK_THAT(corner(reopened, id, k)[axis], WithinAbs(corner(document, id, k)[axis], 1e-9));
      }
    }
  }
  CHECK(Json::parse(reopened.save()).at("contents") == Json::parse(saved).at("contents"));

  const Json same = {{"image", {{100.0, 400.0}, {100.0, 400.0}}}, {"model", {{0.0, 0.0}, {250.0, 0.0}}}};
  CHECK(contains(refusal([&] {
                   document.add("rasterImage", {{"plane", datum("XY")}, {"content", picture}, {"pixels", {1000, 500}}, {"width", 1.0}, {"height", 1.0},
                                                {"scaling", "reference"}, {"reference", same}});
                 }),
                 "apart"));
  CHECK(contains(refusal([&] {
                   document.add("rasterImage", {{"plane", datum("XY")}, {"content", picture}, {"width", 1.0}, {"height", 1.0}, {"scaling", "reference"}, {"reference", reference}});
                 }),
                 "pixels"));
}
