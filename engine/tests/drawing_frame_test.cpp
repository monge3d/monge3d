// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <regex>
#include <span>
#include <string>
#include <vector>

#include "assembly_support.hpp"
#include "drawing_export.hpp"
#include "drawing_model.hpp"

std::span<const unsigned char> osifontBytes();

using namespace assembled;
using model::drawing::display::Item;
using model::drawing::display::List;
using model::drawing::display::Point;

namespace {

bool close(double a, double b, double tolerance = 1e-6) { return std::abs(a - b) < tolerance; }

List frameOf(double width, double height, const Json& extra = Json::object()) {
  List list;
  list.width = width;
  list.height = height;
  Json sheet = {{"width", width}, {"height", height}, {"scale", 0.5}, {"projection", "first"}, {"index", 1}, {"count", 1}};
  sheet.update(extra);
  model::drawing::display::sheetFrame(list, sheet);
  return list;
}

std::vector<const Item*> textsAt(const List& list, double y) {
  std::vector<const Item*> out;
  for (const Item& item : list.items) {
    if (item.kind == Item::Kind::Text && close(item.center[1], y) && item.height == 3.5) {
      out.push_back(&item);
    }
  }
  return out;
}

std::vector<const Item*> textsLeftAt(const List& list, double x) {
  std::vector<const Item*> out;
  for (const Item& item : list.items) {
    if (item.kind == Item::Kind::Text && close(item.center[0], x)) {
      out.push_back(&item);
    }
  }
  return out;
}

bool hasLine(const List& list, double width, Point from, Point to) {
  for (const Item& item : list.items) {
    if (item.kind == Item::Kind::Line && close(item.width, width) && close(item.points[0][0], from[0]) && close(item.points[0][1], from[1]) &&
        close(item.points[1][0], to[0]) && close(item.points[1][1], to[1])) {
      return true;
    }
  }
  return false;
}

const Item* textNamed(const List& list, const std::string& value) {
  for (const Item& item : list.items) {
    if (item.kind == Item::Kind::Text && item.text == value) {
      return &item;
    }
  }
  return nullptr;
}

// Read from the font file itself, not through the engine: the em over the height of the capitals.
double fontEmPerCap() {
  const auto bytes = osifontBytes();
  const auto u16 = [&](std::size_t at) { return static_cast<unsigned>((bytes[at] << 8U) | bytes[at + 1]); };
  const auto u32 = [&](std::size_t at) { return (u16(at) << 16U) | u16(at + 2); };
  std::size_t head = 0;
  std::size_t os2 = 0;
  for (unsigned i = 0; i < u16(4); ++i) {
    const std::string tag(reinterpret_cast<const char*>(&bytes[12 + 16 * i]), 4);
    head = tag == "head" ? u32(12 + 16 * i + 8) : head;
    os2 = tag == "OS/2" ? u32(12 + 16 * i + 8) : os2;
  }
  REQUIRE(head != 0);
  REQUIRE(os2 != 0);
  return static_cast<double>(u16(head + 18)) / static_cast<double>(u16(os2 + 88));
}

struct Drawn {
  Session session{"test"};
  std::uint32_t part = 0;
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;

  explicit Drawn(const Json& sheetParams = {{"scale", "1:2"}}) {
    part = blockPart(session, "holed", 100.0, 60.0, 20.0);
    const Json created = call(session, "drawing.create", {{"part", part}, {"sheet", sheetParams}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    sheet = created["sheet"].get<std::uint32_t>();
  }
  Json run(const std::string& method, Json params) {
    params["doc"] = doc;
    return call(session, method, params);
  }
  Json frame() {
    Json result = run("sheet.frame", {{"id", sheet}});
    REQUIRE(errorOf(result).empty());
    return result;
  }
  Json fieldsByKey() {
    Json out = Json::object();
    const Json block = run("drawing.titleBlock", Json::object());
    for (const Json& field : block["fields"]) {
      out[field["key"].get<std::string>()] = field;
    }
    return out;
  }
  bool canUndo() { return call(session, "doc.state", {{"doc", doc}})["canUndo"].get<bool>(); }
};

bool frameHasText(const Json& frame, const std::string& value) {
  for (const Json& item : frame["items"]) {
    if (item["kind"] == "text" && item["text"] == value) {
      return true;
    }
  }
  return false;
}

}  // namespace

TEST_CASE("the grid reference zones of ISO 5457 run every 50 mm from the axes of the sheet, numbers across and letters down without I and O") {
  struct Case {
    double width;
    double height;
    std::size_t columns;
    std::size_t rows;
    const char* lastLetter;
  };
  for (const Case c : {Case{1189, 841, 24, 16, "R"}, Case{841, 594, 16, 12, "M"}, Case{594, 420, 12, 8, "H"}, Case{420, 297, 8, 6, "F"},
                       Case{297, 210, 6, 4, "D"}, Case{210, 297, 4, 6, "F"}}) {
    INFO(c.width << " x " << c.height);
    const List list = frameOf(c.width, c.height);
    // Numbers in the bands below and above, 3.5 high, centred in their 5 mm band.
    const auto below = textsAt(list, 5.75);
    const auto above = textsAt(list, c.height - 9.25);
    CHECK(below.size() == c.columns);
    CHECK(above.size() == c.columns);
    // Letters in the bands left and right.
    const auto left = textsLeftAt(list, 7.5);
    const auto right = textsLeftAt(list, c.width - 7.5);
    REQUIRE(left.size() == c.rows);
    CHECK(right.size() == c.rows);
    CHECK(left.front()->text == "A");
    CHECK(left.back()->text == c.lastLetter);
    for (const Item* letter : left) {
      CHECK(letter->text != "I");
      CHECK(letter->text != "O");
    }
    // A zone line on each side of the vertical axis, 50 mm from it.
    CHECK(hasLine(list, 0.35, {c.width / 2.0 + 50.0, 5.0}, {c.width / 2.0 + 50.0, 10.0}));
    CHECK(hasLine(list, 0.35, {5.0, c.height / 2.0 - 50.0}, {10.0, c.height / 2.0 - 50.0}));
  }
  // A3: the first and last zones take what is left beyond the lines at 210 -/+ 150 and 148.5 +/- 100.
  const List a3 = frameOf(420, 297);
  const auto numbers = textsAt(a3, 5.75);
  CHECK(numbers.front()->text == "1");
  CHECK(close(numbers.front()->center[0], (5.0 + 60.0) / 2.0));
  CHECK(numbers.back()->text == "8");
  CHECK(close(numbers.back()->center[0], (360.0 + 415.0) / 2.0));
  const auto letters = textsLeftAt(a3, 7.5);
  CHECK(close(letters.front()->center[1], (292.0 + 248.5) / 2.0 - 1.75));
  CHECK(close(letters.back()->center[1], (48.5 + 5.0) / 2.0 - 1.75));
}

TEST_CASE("the frame is 10 mm from every edge, centred on the sheet, the centring marks on its axes, no graduation") {
  const List a3 = frameOf(420, 297);
  const Item& border = a3.items.front();
  REQUIRE(border.kind == Item::Kind::Polyline);
  CHECK(border.width == 0.7);
  CHECK(border.points[0] == Point{10, 10});
  CHECK(border.points[2] == Point{410, 287});
  CHECK(hasLine(a3, 0.7, {210, 5}, {210, 15}));
  CHECK(hasLine(a3, 0.7, {210, 292}, {210, 282}));
  CHECK(hasLine(a3, 0.7, {5, 148.5}, {15, 148.5}));
  CHECK(hasLine(a3, 0.7, {415, 148.5}, {405, 148.5}));
  // Nothing outside the zone band: the metric graduation is gone, the margins equal.
  for (const Item& item : a3.items) {
    for (const Point& p : item.points) {
      CHECK(p[0] >= 5.0 - 1e-9);
      CHECK(p[0] <= 415.0 + 1e-9);
    }
  }
  // A document saved with the graduation is read, the key dropped.
  CHECK(model::drawing::bordersFrom(Json::object(), {{"graduation", true}}) == Json::object());
  CHECK(model::drawing::bordersFrom({{"graduation", true}, {"zones", false}}, {{"centringMarks", false}}) == Json{{"zones", false}, {"centringMarks", false}});
  // On an A4 portrait the lower mark stops 1 mm into the frame, above the title block.
  const List a4 = frameOf(210, 297);
  CHECK(hasLine(a4, 0.7, {105, 5}, {105, 11}));
  // No trimming marks unless asked for; then an L in each corner.
  const auto fills = [](const List& list) { return std::count_if(list.items.begin(), list.items.end(), [](const Item& item) { return item.kind == Item::Kind::Fill; }); };
  CHECK(fills(a3) == 0);
  CHECK(fills(frameOf(420, 297, {{"borders", {{"trimmingMarks", true}}}})) == 4);
  // Zones and marks switched off leave the frame and the title block.
  const List bare = frameOf(420, 297, {{"borders", {{"zones", false}, {"centringMarks", false}, {"sizeInBorder", false}, {"titleBlock", false}}}});
  CHECK(bare.items.size() == 1);
}

TEST_CASE("the title block is 180 x 60 in the lower right corner of the frame, with the fields of ISO 7200 and the band above them") {
  const List a3 = frameOf(420, 297, {{"size", "A3"}, {"titleBlock", {{"language", "en"}, {"values", {{"title", "holed"}, {"material", "S235"}}}}}});
  const Item* outline = nullptr;
  for (const Item& item : a3.items) {
    if (item.kind == Item::Kind::Polyline && item.closed && item.width == 0.7 && item.points[0] == Point{230, 10}) {
      outline = &item;
    }
  }
  REQUIRE(outline != nullptr);
  CHECK(outline->points[2] == Point{410, 70});
  const Item* scale = textNamed(a3, "1:2");
  REQUIRE(scale != nullptr);
  CHECK(scale->height == 3.5);
  CHECK(scale->center[0] > 350.0);
  CHECK(scale->center[0] < 370.0);
  CHECK(scale->center[1] > 58.0);
  REQUIRE(textNamed(a3, "1/1") != nullptr);
  CHECK(textNamed(a3, "1/1")->center[0] > 390.0);
  REQUIRE(textNamed(a3, "holed") != nullptr);
  CHECK(textNamed(a3, "holed")->height == 5.0);
  CHECK(textNamed(a3, "S235") != nullptr);
  CHECK(textNamed(a3, "Scale") != nullptr);
  CHECK(textNamed(a3, "Identification number") != nullptr);
  // A3 twice: in the Size field and in the last zone of the band below.
  CHECK(std::count_if(a3.items.begin(), a3.items.end(), [](const Item& item) { return item.kind == Item::Kind::Text && item.text == "A3"; }) == 2);
  // ISO 5456-2, first angle, at the 2.5 of the cell's label: circles of radius 2.5 and 1.25 on the right of a cone 5 long.
  std::vector<const Item*> circles;
  for (const Item& item : a3.items) {
    if (item.kind == Item::Kind::Arc) {
      circles.push_back(&item);
    }
  }
  REQUIRE(circles.size() == 2);
  CHECK(close(circles[0]->radius, 2.5));
  CHECK(close(circles[1]->radius, 1.25));
  CHECK(close(circles[0]->width, 0.25));
  const Item* cone = nullptr;
  for (const Item& item : a3.items) {
    if (item.kind == Item::Kind::Polyline && item.points.size() == 4 && close(item.width, 0.25) && item.points[0][0] > 300.0 && item.points[0][0] < circles[0]->center[0]) {
      cone = &item;
    }
  }
  REQUIRE(cone != nullptr);
  CHECK(close(cone->points[1][0] - cone->points[0][0], 5.0));
  CHECK(close(cone->points[0][1] - cone->points[3][1], 2.5));
  CHECK(close(cone->points[1][1] - cone->points[2][1], 5.0));
  CHECK(close(circles[0]->center[0] - 2.5 - cone->points[1][0], 1.0));
  CHECK(close(circles[0]->center[1], 10.0 + 48.0 + 3.75));
  // Its vertical axis leaves more than 1 mm clear under the label of the cell, whose capitals start 8.5 above the cell,
  // and stays inside the cell.
  CHECK(circles[0]->center[1] + 2.5 + 0.5 < 10.0 + 48.0 + 8.5 - 1.0);
  CHECK(circles[0]->center[1] - 2.5 - 0.5 > 10.0 + 48.0);
  // The size in the band below stands 2.5 from the outer border.
  const auto banded = std::find_if(a3.items.begin(), a3.items.end(), [](const Item& item) { return item.kind == Item::Kind::Text && item.text == "A3" && item.center[1] < 10.0; });
  REQUIRE(banded != a3.items.end());
  CHECK(close(banded->center[0], 420.0 - 10.0 + 5.0 - 2.5));
  // Third angle: the end view on the left.
  const List third = frameOf(420, 297, {{"projection", "third"}});
  for (const Item& item : third.items) {
    if (item.kind == Item::Kind::Polyline && item.points.size() == 4 && close(item.width, 0.25) && item.points[0][0] > 300.0) {
      for (const Item& other : third.items) {
        if (other.kind == Item::Kind::Arc) {
          CHECK(other.center[0] < item.points[0][0]);
        }
      }
    }
  }
}

TEST_CASE("the engine fills the title block from the model, the sheet and the system, and keeps what the user types") {
  Drawn d;
  const Json fields = d.fieldsByKey();
  CHECK(fields["title"]["value"] == "holed");
  CHECK(fields["title"]["origin"] == "model");
  CHECK(fields["scale"]["value"] == "1:2");
  CHECK(fields["scale"]["origin"] == "sheet");
  CHECK(fields["sheet"]["value"] == "1/1");
  CHECK(fields["size"]["value"] == "A3");
  CHECK(fields["projection"]["value"] == "first");
  CHECK(fields["documentType"]["value"] == "Detail drawing");
  CHECK(fields["drawingNumber"]["value"] == "holed_dwg");
  CHECK(fields["generalTolerances"]["value"] == "ISO 2768-mK");
  CHECK(fields["dateOfIssue"]["value"] == model::drawing::today());
  CHECK(fields["dateOfIssue"]["origin"] == "system");
  // 100 x 60 x 20 of default steel, 7.83064e-6 kg/mm3.
  CHECK(fields["mass"]["value"] == "0.940 kg");
  CHECK_FALSE(fields["mass"]["editable"].get<bool>());
  // The steel the mass is of when the part has no material.
  CHECK(fields["material"]["value"] == "Steel (default)");
  CHECK(fields["material"]["origin"] == "model");
  CHECK(fields["language"]["value"] == "en");
  CHECK(fields["scale"]["label"] == "Scale");
  Json frame = d.frame();
  CHECK(frameHasText(frame, "1:2"));
  CHECK(frameHasText(frame, "holed"));
  CHECK(frameHasText(frame, "0.940 kg"));
  CHECK(close(frame["emPerCap"].get<double>(), fontEmPerCap(), 1e-9));

  // Typed values: one step of undo for the request, none for a request that changes nothing.
  REQUIRE(errorOf(d.run("drawing.updateTitleBlock", {{"fields", {{"title", "Bracket"}, {"revision", "A"}, {"creator", "C. B."}}}})).empty());
  CHECK(d.fieldsByKey()["title"]["origin"] == "typed");
  CHECK(frameHasText(d.frame(), "Bracket"));
  CHECK(frameHasText(d.frame(), "A"));
  REQUIRE(errorOf(call(d.session, "doc.undo", {{"doc", d.doc}})).empty());
  CHECK(d.fieldsByKey()["title"]["value"] == "holed");
  CHECK(d.fieldsByKey()["revision"]["value"] == "");
  REQUIRE(errorOf(call(d.session, "doc.redo", {{"doc", d.doc}})).empty());
  CHECK(d.fieldsByKey()["title"]["value"] == "Bracket");
  const std::string before = call(d.session, "doc.save", {{"doc", d.doc}})["content"].get<std::string>();
  REQUIRE(errorOf(d.run("drawing.updateTitleBlock", {{"fields", {{"title", "Bracket"}, {"generalTolerances", "ISO 2768-mK"}}}})).empty());
  CHECK(call(d.session, "doc.save", {{"doc", d.doc}})["content"].get<std::string>() == before);

  // French labels and defaults.
  REQUIRE(errorOf(d.run("drawing.updateTitleBlock", {{"fields", {{"language", "fr"}}}})).empty());
  const Json french = d.fieldsByKey();
  CHECK(french["scale"]["label"] == "Échelle");
  CHECK(french["documentType"]["value"] == "Dessin de définition");
  CHECK(french["material"]["value"] == "Acier (par défaut)");
  frame = d.frame();
  CHECK(frameHasText(frame, "Échelle"));
  CHECK(frameHasText(frame, "Feuille"));
  CHECK(frameHasText(frame, "Numéro d'identification"));
  CHECK_FALSE(frameHasText(frame, "Scale"));
  // A null gives the default back.
  REQUIRE(errorOf(d.run("drawing.updateTitleBlock", {{"fields", {{"title", nullptr}}}})).empty());
  CHECK(d.fieldsByKey()["title"]["value"] == "holed");

  // A material given to the part replaces the default, and its density the mass: 120 cm3 of 2.70 g/cm3.
  REQUIRE(call(d.session, "material.assign", {{"doc", d.part}, {"part", true}, {"material", "Aluminium 6061-T6"}}).value("error", "").empty());
  const Json given = d.fieldsByKey();
  CHECK(given["material"]["value"] == "Aluminium 6061-T6");
  CHECK(given["mass"]["value"] == "0.324 kg");
}

TEST_CASE("the title block names no default steel for a body whose mass is of its own density") {
  Drawn d;
  REQUIRE(errorOf(call(d.session, "body.setAttributes", {{"doc", d.part}, {"body", "1"}, {"attributes", {{"density", 1.0e-6}}}})).empty());
  const Json fields = d.fieldsByKey();
  CHECK(fields["mass"]["value"] == "0.120 kg");
  CHECK(fields["material"]["value"] == "");
}

TEST_CASE("a request on the title block or the borders that cannot be honoured whole changes nothing") {
  Drawn d;
  const std::string before = call(d.session, "doc.save", {{"doc", d.doc}})["content"].get<std::string>();
  const auto refused = [&](const std::string& method, const Json& params, const std::string& message) {
    const Json result = d.run(method, params);
    CHECK(errorOf(result) == message);
    CHECK(call(d.session, "doc.save", {{"doc", d.doc}})["content"].get<std::string>() == before);
  };
  refused("drawing.updateTitleBlock", {{"fields", {{"title", "X"}, {"colour", "red"}}}}, "the title block has no field colour");
  refused("drawing.updateTitleBlock", {{"fields", {{"title", "X"}, {"scale", "1:5"}}}}, "the Scale of the title block is not typed: it comes from the sheet");
  refused("drawing.updateTitleBlock", {{"fields", {{"language", "de"}}}}, "the language of a title block is en or fr");
  refused("drawing.updateTitleBlock", {{"fields", {{"dateOfIssue", "18/10/2026"}}}}, "a date of issue is written YYYY-MM-DD");
  refused("drawing.updateTitleBlock", {{"fields", {{"revision", 3}}}}, "the Revision of the title block is a text of at most 64 characters");
  refused("drawing.updateTitleBlock", {{"fields", {{"title", "a\nb"}}}}, "the Title of the title block is one line");
  refused("drawing.updateTitleBlock", {{"values", Json::object()}}, "drawing.updateTitleBlock has no values");
  refused("sheet.update", {{"id", d.sheet}, {"borders", {{"zones", false}, {"grid", true}}}}, "the borders of a sheet have no grid");
  refused("sheet.update", {{"id", d.sheet}, {"borders", {{"zoneSize", 5}}}}, "the size of a zone is from 10 to 500 millimetres");
  refused("sheet.update", {{"id", d.sheet}, {"borders", {{"zones", "no"}}}}, "the zones of the borders of a sheet is true or false");
  CHECK(errorOf(d.run("sheet.frame", {{"id", 99}})) == "the drawing has no sheet 99");
  // A default given changes nothing and makes no step of undo.
  REQUIRE(errorOf(d.run("sheet.update", {{"id", d.sheet}, {"borders", {{"zones", true}, {"trimmingMarks", false}}}})).empty());
  CHECK_FALSE(d.canUndo());
  CHECK(call(d.session, "doc.save", {{"doc", d.doc}})["content"].get<std::string>() == before);
}

TEST_CASE("the borders and the title block of a drawing are saved with it, opened again and undone") {
  Drawn d({{"size", "A4"}, {"orientation", "portrait"}});
  REQUIRE(errorOf(d.run("sheet.update", {{"id", d.sheet}, {"borders", {{"zones", false}, {"trimmingMarks", true}}}})).empty());
  REQUIRE(d.canUndo());
  REQUIRE(errorOf(d.run("drawing.updateTitleBlock", {{"fields", {{"approver", "M. N."}, {"supplementaryTitle", "left\nright"}, {"language", "fr"}}}})).empty());
  const Json state = call(d.session, "doc.state", {{"doc", d.doc}});
  CHECK(state["drawing"]["sheets"][0]["borders"] == Json{{"zones", false}, {"trimmingMarks", true}});
  const Json frame = d.frame();
  const Json saved = call(d.session, "doc.save", {{"doc", d.doc}});

  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  const auto doc = opened["doc"].get<std::uint32_t>();
  const Json reopened = call(other, "sheet.frame", {{"doc", doc}, {"id", d.sheet}});
  CHECK(reopened == frame);
  CHECK(frameHasText(reopened, "M. N."));
  CHECK(frameHasText(reopened, "right"));

  // A file whose title block is not well formed is refused.
  Json broken = Json::parse(saved["content"].get<std::string>());
  broken["parts"][0]["content"]["drawing"]["titleBlock"]["language"] = "xx";
  CHECK(call(other, "doc.load", {{"content", broken.dump()}})["error"] == "the drawing of this file cannot be read");

  REQUIRE(errorOf(call(d.session, "doc.undo", {{"doc", d.doc}})).empty());
  REQUIRE(errorOf(call(d.session, "doc.undo", {{"doc", d.doc}})).empty());
  CHECK_FALSE(call(d.session, "doc.state", {{"doc", d.doc}})["drawing"]["sheets"][0].contains("borders"));
}

TEST_CASE("a text 3.5 high has capitals 3.5 high in SVG, PDF and DXF, after the metrics of osifont") {
  List list;
  list.width = 100;
  list.height = 50;
  list.items.push_back(model::drawing::display::text(model::drawing::display::Layer::Text, "ZONE", {10, 10}, 3.5, 0.0, Item::Anchor::Left));
  const double em = fontEmPerCap();
  CHECK(close(model::drawing::display::emPerCap(), em, 1e-9));
  const std::string svg = model::drawing::display::svg(list);
  std::smatch found;
  REQUIRE(std::regex_search(svg, found, std::regex(R"re(font-size="([0-9.]+)")re")));
  CHECK(close(std::stod(found[1]) / em, 3.5, 0.05));
  const std::string pdf = model::drawing::display::pdf(list);
  REQUIRE(std::regex_search(pdf, found, std::regex(R"re(/F1 ([0-9.]+) Tf)re")));
  CHECK(close(std::stod(found[1]) / em, 3.5, 0.05));
  const std::string dxf = model::drawing::display::dxf(list);
  CHECK(dxf.find("\n 40\n3.5\n") != std::string::npos);
}

TEST_CASE("small zones keep no sliver at the ends, and the size stays clear of the last number") {
  const List a4 = frameOf(297, 210, {{"size", "A4"}});
  const Item* six = nullptr;
  const Item* size = nullptr;
  for (const Item& item : a4.items) {
    if (item.kind == Item::Kind::Text && close(item.center[1], 5.75)) {
      six = item.text == "6" ? &item : six;
      size = item.text == "A4" ? &item : size;
    }
  }
  REQUIRE(six != nullptr);
  REQUIRE(size != nullptr);
  CHECK(six->center[0] + model::drawing::display::advanceOf("6", 3.5) / 2.0 < size->center[0] - model::drawing::display::advanceOf("A4", 3.5));
  for (const double zone : {10.0, 30.0, 70.0}) {
    INFO("zones of " << zone);
    const List list = frameOf(420, 297, {{"borders", {{"zoneSize", zone}, {"centringMarks", false}}}});
    std::vector<double> xs{5.0, 415.0};
    for (const Item& item : list.items) {
      if (item.kind == Item::Kind::Line && close(item.points[0][1], 5.0) && close(item.points[1][1], 10.0)) {
        xs.push_back(item.points[0][0]);
      }
    }
    std::sort(xs.begin(), xs.end());
    for (std::size_t i = 1; i < xs.size(); ++i) {
      CHECK(xs[i] - xs[i - 1] >= zone / 2.0 - 1e-9);
      CHECK(xs[i] - xs[i - 1] < 1.5 * zone + 1e-9);
    }
  }
}

TEST_CASE("the title block refuses control characters, counts characters not bytes, checks dates, and keeps a cleared date") {
  Drawn d;
  const auto error = [&](const Json& fields) { return errorOf(d.run("drawing.updateTitleBlock", {{"fields", fields}})); };
  CHECK(error({{"title", "a\tb"}}) == "the Title of the title block holds a control character");
  CHECK(error({{"supplementaryTitle", "a\rb"}}) == "the Supplementary title of the title block holds a control character");
  CHECK(error({{"supplementaryTitle", "a\nb"}}).empty());
  std::string accents;
  for (int i = 0; i < 64; ++i) {
    accents += "\xc3\xa9";
  }
  CHECK(error({{"owner", accents}}).empty());
  CHECK(error({{"owner", accents + "e"}}) == "the Legal owner of the title block is a text of at most 64 characters");
  CHECK(error({{"dateOfIssue", "2026-02-29"}}) == "a date of issue is written YYYY-MM-DD");
  CHECK(error({{"dateOfIssue", "2026-04-31"}}) == "a date of issue is written YYYY-MM-DD");
  CHECK(error({{"dateOfIssue", "2028-02-29"}}).empty());
  CHECK(error({{"dateOfIssue", nullptr}}).empty());
  const Json state = call(d.session, "doc.state", {{"doc", d.doc}});
  CHECK(state["drawing"]["titleBlock"]["dateOfIssue"] == model::drawing::today());
  // A trailing line break writes no empty text.
  CHECK(error({{"supplementaryTitle", "left\n"}}).empty());
  const Json frame = d.frame();
  for (const Json& item : frame["items"]) {
    CHECK((item["kind"] != "text" || !item["text"].get<std::string>().empty()));
  }
}

TEST_CASE("only a drawing takes drawing requests, a small custom sheet has no room for the title block, and an unsaved part lends its shown name") {
  Session session{"test"};
  const auto part = call(session, "doc.create")["doc"].get<std::uint32_t>();
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "block"}, {"params", {{"dx", 40.0}, {"dy", 30.0}, {"dz", 5.0}}}})).empty());
  CHECK(errorOf(call(session, "drawing.updateTitleBlock", {{"doc", part}, {"fields", {{"title", "X"}}}})) == "the document holds no drawing");
  CHECK(errorOf(call(session, "sheet.add", {{"doc", part}})) == "the document holds no drawing");
  CHECK_FALSE(call(session, "doc.state", {{"doc", part}}).contains("drawing"));

  const Json created = call(session, "drawing.create", {{"part", part}, {"name", "model1_dwg1"}, {"partName", "model1"}});
  REQUIRE(errorOf(created).empty());
  const auto doc = created["doc"].get<std::uint32_t>();
  const Json block = call(session, "drawing.titleBlock", {{"doc", doc}});
  CHECK(block["fields"][6]["key"] == "title");
  CHECK(block["fields"][6]["value"] == "model1");
  CHECK(block["fields"][12]["value"] == "model1_dwg1");
  CHECK(block["fields"][1]["value"] == "0.047 kg");
  // The mass follows the master when it changes.
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", part}, {"id", 1}, {"params", {{"dx", 80.0}, {"dy", 30.0}, {"dz", 5.0}}}})).empty());
  const Json longer = call(session, "drawing.titleBlock", {{"doc", doc}});
  CHECK(longer["fields"][1]["value"] == "0.094 kg");

  const Json small = {{"width", 200.0}, {"height", 100.0}};
  CHECK(errorOf(call(session, "sheet.add", {{"doc", doc}, {"size", small}})) == "a sheet of custom size is at least 210 x 90 mm, to hold the 180 x 60 title block inside its frame");
  CHECK(errorOf(call(session, "sheet.add", {{"doc", doc}, {"size", small}, {"borders", {{"titleBlock", false}}}})).empty());
}

TEST_CASE("the zone of a point is the ISO 5457 one, the nearest for a point at or past the edges of the band") {
  const Json a3 = {{"id", 1}, {"size", "A3"}};
  // Columns 15, 60, 110 ... 360, 415; rows 292, 248.5, 198.5, 148.5, 98.5, 48.5, 5.
  CHECK(model::drawing::zoneAt(a3, 420.0, 297.0, {0.0, 0.0}) == "F1");
  CHECK(model::drawing::zoneAt(a3, 420.0, 297.0, {420.0, 297.0}) == "A8");
  CHECK(model::drawing::zoneAt(a3, 420.0, 297.0, {15.0, 292.0}) == "A1");
  CHECK(model::drawing::zoneAt(a3, 420.0, 297.0, {415.0, 5.0}) == "F8");
  // A point on a line takes the zone right of it and the one above it.
  CHECK(model::drawing::zoneAt(a3, 420.0, 297.0, {60.0, 248.5}) == "A2");
  CHECK(model::drawing::zoneAt(a3, 420.0, 297.0, {59.999, 248.4}) == "B1");
  CHECK(model::drawing::zoneAt({{"id", 1}, {"size", "A3"}, {"borders", {{"zones", false}}}}, 420.0, 297.0, {100.0, 100.0}).empty());
}
