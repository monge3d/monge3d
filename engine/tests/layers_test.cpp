// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "assembly_support.hpp"
#include "wireframe_support.hpp"

using namespace support;

namespace {

std::uint32_t layerOf(const Json& state, std::uint32_t id) {
  for (const auto& feature : state["features"]) {
    if (feature["id"] == id) {
      return feature["layer"].get<std::uint32_t>();
    }
  }
  FAIL("no feature " << id);
  return 0;
}

// A block, a datum CSYS and a point: one feature of each kind but curves.
Document mixed() {
  Document document = block();
  document.add("datumCsys", {{"translation", {5.0, 6.0, 7.0}}});
  document.add("point", {{"at", at(1.0, 2.0, 3.0)}});
  return document;
}

}  // namespace

TEST_CASE("a new feature goes on the layer of its kind while the defaults are on, on the work layer otherwise") {
  Document document = mixed();
  Json state = document.state();
  CHECK(state["layers"]["work"] == 1);
  CHECK(state["layers"]["statuses"] == Json::object());
  CHECK(state["layers"]["defaults"] == Json{{"enabled", true}, {"solid", 1}, {"sketch", 21}, {"curve", 41}, {"datum", 61}});
  CHECK(layerOf(state, 1) == 21);
  CHECK(layerOf(state, 2) == 1);
  CHECK(layerOf(state, 3) == 61);
  CHECK(layerOf(state, 4) == 41);
  // The body is on the layer of the feature that made it.
  REQUIRE(state["bodies"].size() == 1);
  CHECK(state["bodies"][0]["layer"] == 1);

  document.setWorkLayer(5);
  CHECK(document.layerStatus(5) == "work");
  CHECK(document.layerStatus(1) == "selectable");
  CHECK(document.add("datumCsys", {{"translation", {1.0, 1.0, 1.0}}}) == 5);
  CHECK(layerOf(document.state(), 5) == 61);
  document.setLayerDefaults({false, 1, 21, 41, 61});
  CHECK(document.add("block", {{"dx", 1.0}, {"dy", 1.0}, {"dz", 1.0}}) == 6);
  CHECK(layerOf(document.state(), 6) == 5);
  // Other numbers for the kinds.
  document.setLayerDefaults({true, 2, 22, 42, 62});
  CHECK(document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 3.0, 3.0)) == 7);
  CHECK(layerOf(document.state(), 7) == 22);
  CHECK(contains(refusal([&] { document.setLayerDefaults({true, 0, 21, 41, 61}); }), "from 1 to 256"));
}

TEST_CASE("layer statuses, moves to a layer and the work layer are saved, read back and undone") {
  Document document = mixed();
  const double before = volume(document);
  const std::size_t steps = document.steps();

  document.setLayerStatus({21, 61}, "invisible");
  document.setLayerStatus({41}, "visibleOnly");
  CHECK(document.state()["layers"]["statuses"] == Json{{"21", "invisible"}, {"41", "visibleOnly"}, {"61", "invisible"}});
  document.setLayerStatus({61}, "selectable");
  CHECK(document.layerStatus(61) == "selectable");
  CHECK(document.state()["layers"]["statuses"] == Json{{"21", "invisible"}, {"41", "visibleOnly"}});

  // An invisible layer made the work layer loses its status.
  document.setWorkLayer(21);
  CHECK(document.layerStatus(21) == "work");
  CHECK(document.state()["layers"]["statuses"] == Json{{"41", "visibleOnly"}});
  CHECK(contains(refusal([&] { document.setLayerStatus({21}, "invisible"); }), "is the work layer"));
  CHECK(contains(refusal([&] { document.setLayerStatus({3}, "hidden"); }), "\"selectable\", \"visibleOnly\" or \"invisible\""));
  CHECK(contains(refusal([&] { document.setLayerStatus({257}, "invisible"); }), "from 1 to 256"));
  CHECK(contains(refusal([&] { document.setWorkLayer(0); }), "from 1 to 256"));

  document.moveToLayer(30, {2, 4}, {});
  Json state = document.state();
  CHECK(layerOf(state, 2) == 30);
  CHECK(layerOf(state, 4) == 30);
  CHECK(layerOf(state, 1) == 21);
  CHECK(state["bodies"][0]["layer"] == 30);
  // A body moved alone leaves its feature where it is.
  document.moveToLayer(40, {}, {"2"});
  state = document.state();
  CHECK(state["bodies"][0]["layer"] == 40);
  CHECK(state["bodies"][0]["attributes"]["layer"] == 40);
  CHECK(layerOf(state, 2) == 30);
  CHECK(contains(refusal([&] { document.moveToLayer(30, {9}, {}); }), "9"));
  CHECK(contains(refusal([&] { document.moveToLayer(30, {}, {"7"}); }), "there is no body named 7"));
  CHECK(contains(refusal([&] { document.moveToLayer(300, {2}, {}); }), "from 1 to 256"));
  CHECK(contains(refusal([&] { document.moveToLayer(3, {}, {}); }), "nothing is given"));
  // A refused move changes nothing.
  CHECK(layerOf(document.state(), 2) == 30);

  const Document read = Document::load(document.save());
  const Json reread = read.state();
  CHECK(reread["layers"] == state["layers"]);
  for (std::uint32_t id = 1; id <= 4; ++id) {
    CHECK(layerOf(reread, id) == layerOf(state, id));
  }
  CHECK(reread["bodies"][0]["layer"] == 40);

  // Every change is one step, and none replays a different part.
  CHECK(document.steps() == steps + 6);
  document.undo();
  CHECK(document.state()["bodies"][0]["layer"] == 30);
  document.undo();
  CHECK(layerOf(document.state(), 2) == 1);
  CHECK(layerOf(document.state(), 4) == 41);
  document.undo();
  CHECK(document.workLayer() == 1);
  CHECK(document.layerStatus(21) == "invisible");
  document.redo();
  CHECK(document.workLayer() == 21);
  document.undo();
  document.undo();
  document.undo();
  document.undo();
  CHECK(document.state()["layers"]["statuses"] == Json::object());
  CHECK_THAT(volume(document), WithinRel(before, 1e-12));
}

TEST_CASE("a part saved before layers has everything on layer 1, the work layer, and no defaults by kind") {
  Json file = Json::parse(mixed().save());
  file.erase("layers");
  for (auto& feature : file["features"]) {
    feature.erase("layer");
  }
  Document document = Document::load(file.dump());
  Json state = document.state();
  for (std::uint32_t id = 1; id <= 4; ++id) {
    CHECK(layerOf(state, id) == 1);
  }
  CHECK(state["layers"]["work"] == 1);
  CHECK(state["layers"]["defaults"]["enabled"] == false);
  CHECK(document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 3.0, 3.0)) == 5);
  CHECK(layerOf(document.state(), 5) == 1);
  // A layer out of range in a file is refused, not clamped.
  file["features"][0]["layer"] = 0;
  CHECK(contains(refusal([&] { Document::load(file.dump()); }), "from 1 to 256"));
}

TEST_CASE("the layer calls of the protocol change the state of the document") {
  protocol::Session session("test");
  using assembled::call;
  using assembled::errorOf;
  const auto doc = assembled::newPart(session, "layers");
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}}}})["id"] == 1);
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "datumCsys"}, {"params", {{"translation", {1.0, 0.0, 0.0}}}}})["id"] == 2);
  Json state = call(session, "doc.state", {{"doc", doc}});
  CHECK(layerOf(state, 1) == 1);
  CHECK(layerOf(state, 2) == 61);

  CHECK(errorOf(call(session, "layer.setWork", {{"doc", doc}, {"layer", 10}})).empty());
  CHECK(errorOf(call(session, "layer.setStatus", {{"doc", doc}, {"layers", {61, 62}}, {"status", "invisible"}})).empty());
  CHECK(errorOf(call(session, "layer.move", {{"doc", doc}, {"layer", 12}, {"features", {1}}})).empty());
  CHECK(errorOf(call(session, "layer.move", {{"doc", doc}, {"layer", 13}, {"bodies", {"1"}}})).empty());
  CHECK(errorOf(call(session, "layer.setDefaults", {{"doc", doc}, {"enabled", false}})).empty());
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "datumCsys"}, {"params", {{"translation", {2.0, 0.0, 0.0}}}}})["id"] == 3);
  state = call(session, "doc.state", {{"doc", doc}});
  CHECK(state["layers"]["work"] == 10);
  CHECK(state["layers"]["statuses"] == Json{{"61", "invisible"}, {"62", "invisible"}});
  CHECK(state["layers"]["defaults"]["enabled"] == false);
  CHECK(state["layers"]["defaults"]["datum"] == 61);
  CHECK(layerOf(state, 1) == 12);
  CHECK(layerOf(state, 3) == 10);
  CHECK(state["bodies"][0]["layer"] == 13);
  CHECK(errorOf(call(session, "layer.setStatus", {{"doc", doc}, {"layers", {10}}, {"status", "invisible"}})).find("work layer") != std::string::npos);

  call(session, "doc.undo", {{"doc", doc}});
  call(session, "doc.undo", {{"doc", doc}});
  state = call(session, "doc.state", {{"doc", doc}});
  CHECK(state["layers"]["defaults"]["enabled"] == true);
  CHECK(state["bodies"][0]["layer"] == 13);
  call(session, "doc.undo", {{"doc", doc}});
  CHECK(call(session, "doc.state", {{"doc", doc}})["bodies"][0]["layer"] == 12);
}

TEST_CASE("counter-review: a layer attribute given as a signed number is the layer of the body") {
  Document document = block();
  // A C++ `int` makes a signed JSON number; the protocol's parser makes an unsigned one.
  document.setBodyAttributes("2", {{"layer", 7}});
  CHECK(document.state()["bodies"][0]["layer"] == 7);
  CHECK(contains(refusal([&] { document.setBodyAttributes("2", {{"layer", Json(4294967297ULL)}}); }), "from 1 to 256"));
}

TEST_CASE("counter-review: the piece a split cuts off stays on the layer of the body it was cut from") {
  Document document = block();
  document.moveToLayer(10, {2}, {});
  document.add("datumPlane", {{"type", "yczc"}, {"distance", 10.0}});
  document.add("splitBody", {{"plane", featureRef(3)}});
  const Json state = document.state();
  REQUIRE(state["bodies"].size() == 2);
  CHECK(layerOf(state, 4) == 1);
  CHECK(state["bodies"][0]["layer"] == 10);
  CHECK(state["bodies"][1]["layer"] == 10);
  // Moved on its own, the piece leaves the body it was cut from where it is.
  document.moveToLayer(12, {}, {"4"});
  CHECK(document.state()["bodies"][0]["layer"] == 10);
  CHECK(document.state()["bodies"][1]["layer"] == 12);
}

TEST_CASE("counter-review: a layer that is not a whole number from 1 to 256 is refused by every layer call") {
  protocol::Session session("test");
  using assembled::call;
  using assembled::errorOf;
  const auto doc = assembled::newPart(session, "layers");
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}}}})["id"] == 1);
  const std::array wrong = {Json(5.7), Json(true), Json(4294967297ULL), Json(-1), Json("3"), Json(0), Json(257)};
  for (const Json& layer : wrong) {
    INFO(layer.dump());
    CHECK(contains(errorOf(call(session, "layer.setWork", {{"doc", doc}, {"layer", layer}})), "from 1 to 256"));
    CHECK(contains(errorOf(call(session, "layer.setStatus", {{"doc", doc}, {"layers", {2, layer}}, {"status", "invisible"}})), "from 1 to 256"));
    CHECK(contains(errorOf(call(session, "layer.move", {{"doc", doc}, {"layer", layer}, {"features", {1}}})), "from 1 to 256"));
    CHECK(contains(errorOf(call(session, "layer.setDefaults", {{"doc", doc}, {"sketch", layer}})), "from 1 to 256"));
  }
  CHECK(!errorOf(call(session, "layer.setStatus", {{"doc", doc}, {"layers", 3}, {"status", "invisible"}})).empty());
  const Json state = call(session, "doc.state", {{"doc", doc}});
  CHECK(state["layers"]["work"] == 1);
  CHECK(state["layers"]["statuses"] == Json::object());
  CHECK(state["layers"]["defaults"]["sketch"] == 21);
  CHECK(layerOf(state, 1) == 1);
}

TEST_CASE("counter-review: a layer written as text in a part file is a number and nothing else") {
  Json file = Json::parse(mixed().save());
  file["layers"]["statuses"] = {{"5x", "invisible"}};
  CHECK(contains(refusal([&] { Document::load(file.dump()); }), "from 1 to 256"));
  file["layers"]["statuses"] = {{"x", "invisible"}};
  CHECK(contains(refusal([&] { Document::load(file.dump()); }), "from 1 to 256"));
  file["layers"]["statuses"] = {{"256", "invisible"}, {"1", "invisible"}};
  // The work layer keeps no status.
  CHECK(Document::load(file.dump()).state()["layers"]["statuses"] == Json{{"256", "invisible"}});
}

TEST_CASE("counter-review: Move to Layer in an assembly whose work part is a component moves the objects of that part") {
  protocol::Session session("test");
  using namespace assembled;
  const auto plate = blockPart(session, "plate", 100.0, 50.0, 10.0);
  const auto assembly = newPart(session, "assembly");
  addComponent(session, assembly, plate);
  call(session, "assembly.setWorkPart", {{"doc", assembly}, {"occurrence", ids({1})}});
  const Json first = call(session, "doc.state", {{"doc", plate}})["features"][0];
  const Json moved = call(session, "layer.move", {{"doc", assembly}, {"layer", 30}, {"features", {first["id"]}}});
  CHECK(errorOf(moved).empty());
  CHECK(layerOf(call(session, "doc.state", {{"doc", plate}}), first["id"].get<std::uint32_t>()) == 30);
}

TEST_CASE("counter-review: a body moved into a new component stays on its layer") {
  protocol::Session session("test");
  using namespace assembled;
  const auto assembly = newPart(session, "assembly");
  REQUIRE(call(session, "feature.add", {{"doc", assembly}, {"type", "block"}, {"params", {{"dx", 10.0}, {"dy", 20.0}, {"dz", 30.0}}}})["id"] == 1);
  REQUIRE(errorOf(call(session, "layer.move", {{"doc", assembly}, {"layer", 15}, {"features", {1}}})).empty());
  const Json made = call(session, "component.create", {{"doc", assembly}, {"name", "block"}, {"bodies", {"1"}}});
  REQUIRE(made.contains("doc"));
  const Json state = call(session, "doc.state", {{"doc", made["doc"]}});
  REQUIRE(state["bodies"].size() == 1);
  CHECK(state["bodies"][0]["layer"] == 15);
}

TEST_CASE("counter-review 2: doc.bodies gives the layer of every body, as doc.state does") {
  protocol::Session session("test");
  using assembled::call;
  const auto doc = assembled::newPart(session, "layers");
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}}}})["id"] == 1);
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}}}})["id"] == 2);
  call(session, "layer.move", {{"doc", doc}, {"layer", 9}, {"features", {2}}});
  call(session, "layer.move", {{"doc", doc}, {"layer", 12}, {"bodies", {"1"}}});
  const Json bodies = call(session, "doc.bodies", {{"doc", doc}})["bodies"];
  REQUIRE(bodies.size() == 2);
  CHECK(bodies[0]["layer"] == 12);
  CHECK(bodies[1]["layer"] == 9);
  const Json before = call(session, "doc.bodies", {{"doc", doc}, {"before", 2}})["bodies"];
  REQUIRE(before.size() == 1);
  CHECK(before[0]["layer"] == 12);
}

TEST_CASE("counter-review 2: a link goes on the layer of what it copies, a sheet on the layer of solids") {
  using namespace assembled;
  Session session("test");
  const auto a = blockPart(session, "a", 10.0, 20.0, 30.0);
  const auto b = newPart(session, "b");
  const auto assembly = newPart(session, "assembly");
  const auto first = addComponent(session, assembly, a);
  const auto second = addComponent(session, assembly, b, assembled::at(50.0, 0.0, 0.0));
  REQUIRE(call(session, "feature.add", {{"doc", a}, {"type", "datumPlane"},
                                        {"params", {{"type", "atDistance"}, {"plane", {{"type", "datum"}, {"name", "XY"}}}, {"distance", 40.0}}}})
              .contains("id"));
  REQUIRE(call(session, "feature.add", {{"doc", a}, {"type", "line"}, {"params", {{"points", {{0.0, 0.0, 0.0}, {0.0, 0.0, 30.0}}}}}}).contains("id"));
  REQUIRE(call(session, "feature.add", {{"doc", a}, {"type", "point"}, {"params", {{"type", "coordinates"}, {"at", {1.0, 2.0, 3.0}}}}}).contains("id"));
  call(session, "component.update", {{"doc", assembly}, {"component", first}, {"referenceSet", "entire"}});
  const auto link = [&](const std::string& kind, const Json& source) {
    const Json made = call(session, "feature.add", {{"doc", b}, {"type", "waveLink"},
                                                     {"params", {{"kind", kind}, {"source", source}, {"assembly", assembly}, {"from", ids({second})}}}});
    REQUIRE(made.contains("id"));
    return layerOf(call(session, "doc.state", {{"doc", b}}), made["id"].get<std::uint32_t>());
  };
  CHECK(link("body", whole(first)) == 1);
  CHECK(link("datum", on(first, {{"type", "feature"}, {"id", 2}})) == 61);
  CHECK(link("curve", on(first, {{"type", "curve"}, {"id", 3}})) == 41);
  CHECK(link("point", on(first, {{"type", "feature"}, {"id", 4}})) == 41);

  // An extruded line is a sheet: a surface, on the layer of solids.
  Document wire;
  wire.add("line", {{"points", {support::at(0.0, 0.0, 0.0), support::at(10.0, 0.0, 0.0)}}});
  const auto sheet = wire.add("extrude", {{"section", {curveRef(1)}}, {"end", 5.0}, {"direction", datum("Y")}});
  CHECK(layerOf(wire.state(), 1) == 41);
  CHECK(layerOf(wire.state(), sheet) == 1);
  CHECK(wire.state()["bodies"][0]["layer"] == 1);
}

TEST_CASE("counter-review 2: a layer call that changes nothing makes no step of undo") {
  Document document = mixed();
  const std::size_t steps = document.steps();
  document.setWorkLayer(1);
  document.setLayerStatus({41}, "selectable");
  document.setLayerStatus({1}, "selectable");
  document.setLayerDefaults(document.layerDefaults());
  CHECK(document.steps() == steps);
  document.setLayerStatus({41, 42}, "visibleOnly");
  CHECK(document.steps() == steps + 1);
  document.setLayerStatus({41, 42}, "visibleOnly");
  document.setWorkLayer(3);
  document.setWorkLayer(3);
  CHECK(document.steps() == steps + 2);

  protocol::Session session("test");
  using assembled::call;
  using assembled::errorOf;
  const auto doc = assembled::newPart(session, "layers");
  const Json answer = call(session, "layer.setWork", {{"doc", doc}, {"layer", 1}});
  CHECK(errorOf(answer).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["canUndo"] == false);
}

TEST_CASE("counter-review 2: the work layer and the defaults of an assembly are those of its work part, the statuses those of the assembly") {
  protocol::Session session("test");
  using namespace assembled;
  const auto plate = blockPart(session, "plate", 100.0, 50.0, 10.0);
  const auto assembly = newPart(session, "assembly");
  addComponent(session, assembly, plate);
  call(session, "assembly.setWorkPart", {{"doc", assembly}, {"occurrence", ids({1})}});
  CHECK(errorOf(call(session, "layer.setWork", {{"doc", assembly}, {"layer", 7}})).empty());
  CHECK(errorOf(call(session, "layer.setDefaults", {{"doc", assembly}, {"enabled", false}})).empty());
  CHECK(errorOf(call(session, "layer.setStatus", {{"doc", assembly}, {"layers", {30}}, {"status", "invisible"}})).empty());
  const Json work = call(session, "doc.state", {{"doc", plate}})["layers"];
  CHECK(work["work"] == 7);
  CHECK(work["defaults"]["enabled"] == false);
  CHECK(work["statuses"] == Json::object());
  const Json shown = call(session, "doc.state", {{"doc", assembly}})["layers"];
  CHECK(shown["work"] == 1);
  CHECK(shown["defaults"]["enabled"] == true);
  CHECK(shown["statuses"] == Json{{"30", "invisible"}});
}

TEST_CASE("the display of a datum CSYS and of the absolute CSYS is kept by the part, saved and undone") {
  Document document = mixed();
  const auto steps = document.steps();
  const auto volume = document.state()["stats"]["volume"].get<double>();
  CHECK(document.state()["csysDisplay"] == Json::object());

  document.setCsysDisplay(3, {{"size", 120}, {"width", 2.5}, {"color", {214, 40, 40}}});
  document.setCsysDisplay(0, {{"size", 150}});
  CHECK(document.steps() == steps + 2);
  Json state = document.state();
  CHECK(state["csysDisplay"] == Json{{"0", {{"size", 150}}}, {"3", {{"size", 120}, {"width", 2.5}, {"color", {214, 40, 40}}}}});
  CHECK(state["stats"]["volume"].get<double>() == volume);

  // Merged, a null taking a setting away; the same values again make no step.
  document.setCsysDisplay(3, {{"color", nullptr}, {"size", 90}});
  document.setCsysDisplay(3, {{"size", 90}});
  CHECK(document.steps() == steps + 3);
  CHECK(document.state()["csysDisplay"]["3"] == Json{{"size", 90}, {"width", 2.5}});

  const Document loaded = Document::load(document.save());
  CHECK(loaded.state()["csysDisplay"] == document.state()["csysDisplay"]);

  document.undo();
  CHECK(document.state()["csysDisplay"]["3"]["size"] == 120);
  document.undo();
  document.undo();
  CHECK(document.state()["csysDisplay"] == Json::object());
  document.redo();
  CHECK(document.state()["csysDisplay"] == Json{{"3", {{"size", 120}, {"width", 2.5}, {"color", {214, 40, 40}}}}});

  CHECK(contains(refusal([&] { document.setCsysDisplay(2, {{"size", 10}}); }), "not a datum coordinate system"));
  CHECK(contains(refusal([&] { document.setCsysDisplay(9, {{"size", 10}}); }), "not a datum coordinate system"));
  CHECK(contains(refusal([&] { document.setCsysDisplay(3, {{"size", 0}}); }), "above 0 and up to 400"));
  CHECK(contains(refusal([&] { document.setCsysDisplay(3, {{"width", 11}}); }), "above 0 and up to 10"));
  CHECK(contains(refusal([&] { document.setCsysDisplay(3, {{"color", {1.0, 0.5, 0.0}}}); }), "from 0 to 255"));
  CHECK(contains(refusal([&] { document.setCsysDisplay(3, {{"labels", false}}); }), "no setting labels"));

  // The display goes with its feature.
  document.remove(3);
  CHECK(document.state()["csysDisplay"] == Json::object());
}

TEST_CASE("the axes and planes of a CSYS hidden are saved with the part, come back hidden and are shown again") {
  Document document = mixed();
  const auto volume = document.state()["stats"]["volume"].get<double>();
  document.setCsysDisplay(0, {{"hidden", {"Y", "XZ"}}});
  document.setCsysDisplay(3, {{"hidden", {"X"}}, {"size", 90}});
  CHECK(document.state()["csysDisplay"] == Json{{"0", {{"hidden", {"Y", "XZ"}}}}, {"3", {{"hidden", {"X"}}, {"size", 90}}}});
  CHECK(document.state()["stats"]["volume"].get<double>() == volume);

  Document loaded = Document::load(document.save());
  CHECK(loaded.state()["csysDisplay"] == document.state()["csysDisplay"]);

  loaded.setCsysDisplay(0, {{"hidden", Json::array()}});
  loaded.setCsysDisplay(3, {{"hidden", nullptr}});
  CHECK(loaded.state()["csysDisplay"] == Json{{"3", {{"size", 90}}}});

  CHECK(contains(refusal([&] { document.setCsysDisplay(3, {{"hidden", {"W"}}}); }), "distinct names"));
  CHECK(contains(refusal([&] { document.setCsysDisplay(3, {{"hidden", {"X", "X"}}}); }), "distinct names"));
  CHECK(contains(refusal([&] { document.setCsysDisplay(3, {{"hidden", "X"}}); }), "distinct names"));
}

TEST_CASE("csys.setDisplay sets the display through the protocol and sketch.solve gives the state of each curve") {
  protocol::Session session("test");
  using assembled::call;
  using assembled::errorOf;
  const auto doc = assembled::newPart(session, "csys");
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "datumCsys"}, {"params", {{"translation", {1.0, 0.0, 0.0}}}}})["id"] == 1);
  CHECK(errorOf(call(session, "csys.setDisplay", {{"doc", doc}, {"feature", 1}, {"display", {{"width", 3}}}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["csysDisplay"] == Json{{"1", {{"width", 3}}}});
  CHECK(contains(errorOf(call(session, "csys.setDisplay", {{"doc", doc}, {"feature", 1}, {"display", 3}})), "is an object"));

  const Json sketch = {{"entities", {{{"id", 1}, {"type", "point"}, {"x", 0.0}, {"y", 0.0}},
                                     {{"id", 2}, {"type", "point"}, {"x", 10.0}, {"y", 1.0}},
                                     {{"id", 3}, {"type", "line"}, {"p1", 1}, {"p2", 2}}}},
                       {"constraints", {{{"id", 1}, {"type", "fixed"}, {"refs", {1}}}, {{"id", 2}, {"type", "horizontal"}, {"refs", {3}}}}}};
  const Json solved = call(session, "sketch.solve", {{"sketch", sketch}});
  CHECK(solved["dof"] == 1);
  CHECK(solved["status"]["curves"] == Json::array({{{"id", 3}, {"constrained", false}, {"dof", 1}, {"state", "partially"}}}));
  CHECK(solved["status"]["points"][0]["state"] == "fully");
  CHECK(solved["status"]["points"][1]["state"] == "partially");
  CHECK(solved["status"]["constraints"] == Json::array({{{"id", 1}, {"state", "ok"}}, {{"id", 2}, {"state", "ok"}}}));
}

TEST_CASE("counter-review: csys.setDisplay acts on the work part of an assembly, and a malformed file is refused") {
  protocol::Session session("test");
  using namespace assembled;
  const auto plate = blockPart(session, "plate", 100.0, 50.0, 10.0);
  REQUIRE(call(session, "feature.add", {{"doc", plate}, {"type", "datumCsys"}, {"params", {{"translation", {1.0, 0.0, 0.0}}}}})["id"] == 2);
  const auto assembly = newPart(session, "assembly");
  addComponent(session, assembly, plate);
  call(session, "assembly.setWorkPart", {{"doc", assembly}, {"occurrence", ids({1})}});
  CHECK(errorOf(call(session, "csys.setDisplay", {{"doc", assembly}, {"feature", 2}, {"display", {{"size", 80}}}})).empty());
  CHECK(call(session, "doc.state", {{"doc", plate}})["csysDisplay"] == Json{{"2", {{"size", 80}}}});
  CHECK(call(session, "doc.state", {{"doc", assembly}})["csysDisplay"] == Json::object());

  // Suppressed, the feature keeps its display; deleted and undone, it has it back.
  Document document = mixed();
  document.setCsysDisplay(3, {{"width", 4}});
  document.setSuppressed(3, true);
  CHECK(document.state()["csysDisplay"] == Json{{"3", {{"width", 4}}}});
  document.setSuppressed(3, false);
  document.remove(3);
  CHECK(document.state()["csysDisplay"] == Json::object());
  document.undo();
  CHECK(document.state()["csysDisplay"] == Json{{"3", {{"width", 4}}}});

  // A part saved before the display was kept loads with none.
  Json file = Json::parse(document.save());
  file.erase("csysDisplay");
  CHECK(Document::load(file.dump()).state()["csysDisplay"] == Json::object());
  for (const char* key : {"-1", "3x", "4294967296", ""}) {
    INFO("key " << key);
    file["csysDisplay"] = Json{{key, {{"width", 4}}}};
    CHECK(contains(refusal([&] { (void)Document::load(file.dump()); }), "kept by feature id"));
  }
  file["csysDisplay"] = Json{{"3", {{"width", 40}}}};
  CHECK(contains(refusal([&] { (void)Document::load(file.dump()); }), "above 0 and up to 10"));
}

TEST_CASE("the named views of a part are kept by the part, saved, undone and carried by a session") {
  protocol::Session session("test");
  using assembled::call;
  using assembled::errorOf;
  const auto doc = assembled::newPart(session, "views");
  const Json front = {{"name", " Front detail "}, {"orientation", {0.0, 0.0, 0.0, 1.0}}, {"centre", {1.0, 2.0, 3.0}}, {"half", 40.0}};
  const Json iso = {{"name", "Iso"}, {"orientation", {0.28, 0.36, 0.11, 0.88}}, {"centre", {0.0, 0.0, 0.0}}, {"half", 25.5}};
  CHECK(call(session, "doc.state", {{"doc", doc}})["namedViews"] == Json::array());

  CHECK(errorOf(call(session, "view.save", {{"doc", doc}, {"view", front}})).empty());
  CHECK(errorOf(call(session, "view.save", {{"doc", doc}, {"view", iso}})).empty());
  Json views = call(session, "doc.state", {{"doc", doc}})["namedViews"];
  REQUIRE(views.size() == 2);
  CHECK(views[0]["name"] == "Front detail");
  CHECK(views[0]["half"] == 40.0);
  CHECK(views[1] == iso);

  // A name of another case replaces the view in its place; the same view again changes nothing.
  Json replacement = front;
  replacement["name"] = "FRONT DETAIL";
  replacement["half"] = 12.0;
  CHECK(errorOf(call(session, "view.save", {{"doc", doc}, {"view", replacement}})).empty());
  CHECK(errorOf(call(session, "view.save", {{"doc", doc}, {"view", replacement}})).empty());
  views = call(session, "doc.state", {{"doc", doc}})["namedViews"];
  REQUIRE(views.size() == 2);
  CHECK(views[0]["name"] == "FRONT DETAIL");
  CHECK(views[0]["half"] == 12.0);

  // Saved with the part and carried by the session.
  const Json saved = call(session, "doc.save", {{"doc", doc}});
  protocol::Session other("test");
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  CHECK(call(other, "doc.state", {{"doc", opened["doc"]}})["namedViews"] == views);
  protocol::Session restarted("test");
  CHECK(errorOf(call(restarted, "session.restore", call(session, "session.save"))).empty());
  CHECK(call(restarted, "doc.state", {{"doc", doc}})["namedViews"] == views);

  // One step of undo for each change.
  CHECK(call(session, "doc.undo", {{"doc", doc}}).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["namedViews"][0]["half"] == 40.0);
  CHECK(errorOf(call(session, "view.delete", {{"doc", doc}, {"name", "iso"}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["namedViews"].size() == 1);
  CHECK(call(session, "doc.undo", {{"doc", doc}}).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["namedViews"].size() == 2);
  CHECK(call(session, "doc.undo", {{"doc", doc}}).empty());
  CHECK(call(session, "doc.undo", {{"doc", doc}}).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["namedViews"] == Json::array());

  CHECK(contains(errorOf(call(session, "view.delete", {{"doc", doc}, {"name", "Top"}})), "no view named \"Top\""));
  Json bad = iso;
  bad["half"] = 0.0;
  CHECK(contains(errorOf(call(session, "view.save", {{"doc", doc}, {"view", bad}})), "above 0"));
  bad = iso;
  bad["centre"] = {1.0, 2.0};
  CHECK(contains(errorOf(call(session, "view.save", {{"doc", doc}, {"view", bad}})), "3 finite numbers"));
  bad = iso;
  bad["name"] = "  ";
  CHECK(contains(errorOf(call(session, "view.save", {{"doc", doc}, {"view", bad}})), "has a name"));
  bad = iso;
  bad["eye"] = {0.0, 0.0, 1.0};
  CHECK(contains(errorOf(call(session, "view.save", {{"doc", doc}, {"view", bad}})), "no eye"));

  // A file whose views the interface wrote before the engine kept them: what is not a view is dropped.
  Json file = Json::parse(saved["content"].get<std::string>());
  file["namedViews"] = Json::array({iso, {{"name", "Broken"}, {"half", 3.0}}, {{"name", "iso"}, {"orientation", {0.0, 0.0, 0.0, 1.0}}, {"centre", {0.0, 0.0, 0.0}}, {"half", 1.0}}});
  protocol::Session legacy("test");
  const Json reopened = call(legacy, "doc.load", {{"content", file.dump()}});
  CHECK(call(legacy, "doc.state", {{"doc", reopened["doc"]}})["namedViews"] == Json::array({iso}));
}

TEST_CASE("the view layouts of a part are kept by the part, saved, undone and carried by a session") {
  protocol::Session session("test");
  using assembled::call;
  using assembled::errorOf;
  const auto doc = assembled::newPart(session, "layouts");
  const Json camera = {{"orientation", {0.0, 0.0, 0.0, 1.0}}, {"centre", {1.0, 2.0, 3.0}}, {"half", 40.0}};
  const Json iso = {{"orientation", {0.28, 0.36, 0.11, 0.88}}, {"centre", {0.0, 0.0, 0.0}}, {"half", 25.5}};
  const Json review = {{"name", " Review "},
                       {"layout", {{"name", "L2"}, {"views", {"front", "trimetric"}}, {"work", 1}, {"columns", {0.3, 0.7}}, {"rows", {1.0}}}},
                       {"cameras", {camera, iso}}};
  const Json quad = {{"name", "Quad"},
                     {"layout", {{"name", "L4"}, {"views", {"top", "trimetric", "front", "right"}}, {"work", 0}, {"columns", {0.5, 0.5}}, {"rows", {0.5, 0.5}}}},
                     {"cameras", {camera, iso, camera, iso}}};
  const auto layouts = [&] { return call(session, "doc.state", {{"doc", doc}})["layouts"]; };
  CHECK(layouts() == Json::array());

  CHECK(errorOf(call(session, "layout.save", {{"doc", doc}, {"layout", review}})).empty());
  CHECK(errorOf(call(session, "layout.save", {{"doc", doc}, {"layout", quad}})).empty());
  Json kept = layouts();
  REQUIRE(kept.size() == 2);
  CHECK(kept[0]["name"] == "Review");
  CHECK(kept[0]["layout"] == review["layout"]);
  CHECK(kept[0]["cameras"] == review["cameras"]);
  CHECK(kept[1] == quad);

  // A name of another case replaces the layout in its place; the same layout again changes nothing.
  Json replacement = quad;
  replacement["name"] = "REVIEW";
  CHECK(errorOf(call(session, "layout.save", {{"doc", doc}, {"layout", replacement}})).empty());
  CHECK(errorOf(call(session, "layout.save", {{"doc", doc}, {"layout", replacement}})).empty());
  kept = layouts();
  REQUIRE(kept.size() == 2);
  CHECK(kept[0] == replacement);
  CHECK(kept[1] == quad);

  // Saved with the part and carried by the session.
  const Json saved = call(session, "doc.save", {{"doc", doc}});
  CHECK(Json::parse(saved["content"].get<std::string>())["layouts"] == kept);
  protocol::Session other("test");
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  CHECK(call(other, "doc.state", {{"doc", opened["doc"]}})["layouts"] == kept);
  protocol::Session restarted("test");
  CHECK(errorOf(call(restarted, "session.restore", call(session, "session.save"))).empty());
  CHECK(call(restarted, "doc.state", {{"doc", doc}})["layouts"] == kept);

  // One step of undo for each change, and redo.
  CHECK(call(session, "doc.undo", {{"doc", doc}}).empty());
  CHECK(layouts()[0]["layout"]["name"] == "L2");
  CHECK(call(session, "doc.redo", {{"doc", doc}}).empty());
  CHECK(layouts() == kept);
  CHECK(errorOf(call(session, "layout.delete", {{"doc", doc}, {"name", " quad"}})).empty());
  CHECK(layouts() == Json::array({replacement}));
  CHECK(call(session, "doc.undo", {{"doc", doc}}).empty());
  CHECK(layouts() == kept);
  CHECK(call(session, "doc.redo", {{"doc", doc}}).empty());
  CHECK(layouts().size() == 1);
  for (int step = 0; step < 4; ++step) {
    CHECK(call(session, "doc.undo", {{"doc", doc}}).empty());
  }
  CHECK(layouts() == Json::array());
  CHECK(call(session, "doc.state", {{"doc", doc}})["canUndo"] == false);

  CHECK(contains(errorOf(call(session, "layout.delete", {{"doc", doc}, {"name", "Quad"}})), "no layout named \"Quad\""));
  const auto refused = [&](const Json& layout) { return errorOf(call(session, "layout.save", {{"doc", doc}, {"layout", layout}})); };
  Json bad = review;
  bad["name"] = "l4";
  CHECK(contains(refused(bad), "standard layout"));
  bad = review;
  bad["name"] = " ";
  CHECK(contains(refused(bad), "has a name"));
  bad = review;
  bad["layout"]["name"] = "L5";
  CHECK(contains(refused(bad), "L1, L2, L3, L4, L6 or L9"));
  bad = review;
  bad["layout"]["views"] = {"front", "sideways"};
  CHECK(contains(refused(bad), "2 standard views"));
  bad = review;
  bad["layout"]["work"] = 2;
  CHECK(contains(refused(bad), "Work View"));
  bad = review;
  bad["layout"]["columns"] = {1.0, -1.0};
  CHECK(contains(refused(bad), "2 shares above 0"));
  bad = review;
  bad["cameras"] = {camera};
  CHECK(contains(refused(bad), "a camera for each"));
  bad = review;
  bad["cameras"][1]["half"] = 0.0;
  CHECK(contains(refused(bad), "above 0"));
  bad = review;
  bad["cameras"][0]["name"] = "Front";
  CHECK(contains(refused(bad), "no name"));
  bad = review;
  bad["title"] = "Review";
  CHECK(contains(refused(bad), "no title"));
  CHECK(layouts() == Json::array());

  // A file with layouts that are not well formed: those are dropped, not the part nor the other layouts.
  Json file = Json::parse(saved["content"].get<std::string>());
  Json broken = quad;
  broken["name"] = "Broken";
  broken["cameras"] = Json::array();
  Json again = review;
  again["name"] = "quad";
  file["layouts"] = Json::array({quad, broken, 7, again});
  protocol::Session legacy("test");
  const Json reopened = call(legacy, "doc.load", {{"content", file.dump()}});
  CHECK(call(legacy, "doc.state", {{"doc", reopened["doc"]}})["layouts"] == Json::array({quad}));
  file["layouts"] = "not a list";
  const Json odd = call(legacy, "doc.load", {{"content", file.dump()}});
  CHECK(call(legacy, "doc.state", {{"doc", odd["doc"]}})["layouts"] == Json::array());
}

TEST_CASE("the view sections of a part are kept by the part, renamed, undone, saved and checked") {
  protocol::Session session("test");
  using assembled::call;
  using assembled::errorOf;
  const auto doc = assembled::newPart(session, "sections");
  const Json across = {{"name", " Across "},
                       {"type", "one"},
                       {"origin", {0.0, 0.0, 5.0}},
                       {"normal", {0.0, 0.0, 1.0}},
                       {"xAxis", {1.0, 0.0, 0.0}},
                       {"offset", 2.5},
                       {"thickness", 10.0},
                       {"size", {40.0, 30.0}},
                       {"cap", {{"show", true}, {"colour", "body"}}},
                       {"curves", {{"show", true}, {"colour", {1.0, 0.5, 0.0}}, {"width", 3}}},
                       {"manipulator", true}};
  Json slab = across;
  slab["name"] = "Slab";
  slab["type"] = "two";
  slab["normal"] = {0.0, 2.0, 0.0};
  slab["xAxis"] = {0.0, 0.0, 3.0};
  const auto sections = [&] { return call(session, "doc.state", {{"doc", doc}})["sections"]; };
  CHECK(sections() == Json::array());

  CHECK(errorOf(call(session, "section.save", {{"doc", doc}, {"section", across}})).empty());
  CHECK(errorOf(call(session, "section.save", {{"doc", doc}, {"section", slab}})).empty());
  Json kept = sections();
  REQUIRE(kept.size() == 2);
  CHECK(kept[0]["name"] == "Across");
  CHECK(kept[0]["curves"]["width"] == 3);
  CHECK(kept[1] == slab);

  CHECK(errorOf(call(session, "section.rename", {{"doc", doc}, {"name", "across"}, {"to", " Mid "}})).empty());
  CHECK(sections()[0]["name"] == "Mid");
  CHECK_FALSE(errorOf(call(session, "section.rename", {{"doc", doc}, {"name", "Mid"}, {"to", "SLAB"}})).empty());
  CHECK_FALSE(errorOf(call(session, "section.rename", {{"doc", doc}, {"name", "None"}, {"to", "Other"}})).empty());
  CHECK(errorOf(call(session, "section.delete", {{"doc", doc}, {"name", "slab"}})).empty());
  CHECK(sections().size() == 1);
  CHECK_FALSE(errorOf(call(session, "section.delete", {{"doc", doc}, {"name", "slab"}})).empty());

  // One step of undo each.
  CHECK(call(session, "doc.undo", {{"doc", doc}}).empty());
  CHECK(sections().size() == 2);
  CHECK(call(session, "doc.undo", {{"doc", doc}}).empty());
  CHECK(sections() == kept);
  CHECK(call(session, "doc.redo", {{"doc", doc}}).empty());
  CHECK(call(session, "doc.redo", {{"doc", doc}}).empty());
  const Json last = sections();
  REQUIRE(last.size() == 1);
  CHECK(last[0]["name"] == "Mid");

  const Json saved = call(session, "doc.save", {{"doc", doc}});
  CHECK(Json::parse(saved["content"].get<std::string>())["sections"] == last);
  protocol::Session other("test");
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  CHECK(call(other, "doc.state", {{"doc", opened["doc"]}})["sections"] == last);

  const auto refused = [&](const char* key, const Json& value) {
    Json bad = across;
    bad["name"] = "Bad";
    bad[key] = value;
    return !errorOf(call(session, "section.save", {{"doc", doc}, {"section", bad}})).empty();
  };
  CHECK(refused("type", "three"));
  CHECK(refused("normal", {0.0, 0.0, 0.0}));
  CHECK(refused("xAxis", {0.0, 0.0, 1.0}));
  CHECK(refused("thickness", 0.0));
  CHECK(refused("size", {1.0}));
  CHECK(refused("cap", {{"show", true}, {"colour", {2.0, 0.0, 0.0}}}));
  CHECK(refused("curves", {{"show", true}, {"colour", "body"}, {"width", 9}}));
  CHECK(refused("manipulator", "yes"));
  CHECK(refused("name", "  "));
  CHECK(refused("extra", 1));
  CHECK(sections() == last);

  // Read leniently from a file: entries not well formed are dropped, not the part.
  Json file = Json::parse(saved["content"].get<std::string>());
  Json broken = across;
  broken["type"] = "cone";
  file["sections"] = Json::array({broken, last[0], 3});
  protocol::Session legacy("test");
  const Json reopened = call(legacy, "doc.load", {{"content", file.dump()}});
  CHECK(call(legacy, "doc.state", {{"doc", reopened["doc"]}})["sections"] == last);
}

TEST_CASE("Edit Object Display on a face, an edge, a curve, a sketch and a datum plane is kept by the part, saved and undone") {
  Document document = mixed();
  document.add("datumPlane", {{"type", "xcyc"}, {"distance", 10.0}});
  document.add("line", {{"points", {at(0.0, 0.0, 30.0), at(10.0, 0.0, 30.0)}}});
  const auto steps = document.steps();
  const auto volume = document.state()["stats"]["volume"].get<double>();
  REQUIRE(document.bodies().size() == 1);
  const std::string body = document.bodies()[0].name;
  const std::vector<std::string> faces = document.bodies()[0].solid.faceNames();
  const std::vector<std::string> edges = document.bodies()[0].solid.edgeNames();
  REQUIRE(faces.size() == 6);
  REQUIRE(edges.size() == 12);
  CHECK(document.state()["objectDisplay"] == Json::object());

  // A setting an object cannot carry is left out for it: the face takes no font, the edge no translucency.
  document.setObjectDisplay({{{"face", faces[0]}}}, {{"color", {1.0, 0.0, 0.0}}, {"font", "dashed"}});
  document.setObjectDisplay({{{"edge", edges[0]}}}, {{"font", "phantom"}, {"width", 0.35}, {"translucency", 50}});
  document.setObjectDisplay({{{"feature", 1}}, {{"feature", 6}}}, {{"font", "dashed"}, {"width", 0.5}, {"color", {0.0, 0.0, 1.0}}});
  document.setObjectDisplay({{{"feature", 5}}}, {{"translucency", 60}});
  document.setObjectDisplay({{{"body", body}}}, {{"font", "centerline"}});
  CHECK(document.steps() == steps + 5);
  // The same values again make no step.
  document.setObjectDisplay({{{"feature", 5}}}, {{"translucency", 60}});
  CHECK(document.steps() == steps + 5);

  Json state = document.state();
  CHECK(state["stats"]["volume"].get<double>() == volume);
  const Json features = {{"1", {{"font", "dashed"}, {"width", 0.5}, {"color", {0.0, 0.0, 1.0}}}},
                         {"5", {{"translucency", 60}}},
                         {"6", {{"font", "dashed"}, {"width", 0.5}, {"color", {0.0, 0.0, 1.0}}}}};
  CHECK(state["objectDisplay"] == features);
  const Json attributes = state["bodies"][0]["attributes"];
  CHECK(attributes["font"] == "centerline");
  CHECK(attributes["faceDisplay"] == Json{{faces[0], {{"color", {1.0, 0.0, 0.0}}}}});
  CHECK(attributes["edgeDisplay"] == Json{{edges[0], {{"font", "phantom"}, {"width", 0.35}}}});
  // The face is drawn in its colour, as a face with a visual material of its own is.
  const Json drawn = state["bodies"][0]["visual"]["faces"];
  REQUIRE(drawn.size() == 1);
  CHECK(drawn[0]["name"] == faces[0]);
  CHECK(drawn[0]["material"]["color"] == Json{1.0, 0.0, 0.0});
  CHECK(drawn[0]["material"]["transmission"].get<double>() == 0.0);

  const Document loaded = Document::load(document.save());
  CHECK(loaded.state()["objectDisplay"] == features);
  CHECK(loaded.state()["bodies"][0]["attributes"] == attributes);

  // A null takes a setting away.
  document.setObjectDisplay({{{"face", faces[0]}}}, {{"color", nullptr}});
  CHECK_FALSE(document.state()["bodies"][0]["attributes"].contains("faceDisplay"));
  CHECK_FALSE(document.state()["bodies"][0].contains("visual"));
  document.undo();
  CHECK(document.state()["bodies"][0]["attributes"]["faceDisplay"] == Json{{faces[0], {{"color", {1.0, 0.0, 0.0}}}}});
  document.undo();
  CHECK_FALSE(document.state()["bodies"][0]["attributes"].contains("font"));
  document.undo();
  CHECK(document.state()["objectDisplay"] == Json{{"1", features["1"]}, {"6", features["6"]}});
  document.undo();
  document.undo();
  document.undo();
  CHECK(document.state()["objectDisplay"] == Json::object());
  CHECK_FALSE(document.state()["bodies"][0].value("attributes", Json::object()).contains("faceDisplay"));
  document.redo();
  CHECK(document.state()["bodies"][0]["attributes"]["faceDisplay"] == Json{{faces[0], {{"color", {1.0, 0.0, 0.0}}}}});

  CHECK(contains(refusal([&] { document.setObjectDisplay({{{"feature", 1}}}, {{"font", "wavy"}}); }), "a line font is"));
  CHECK(contains(refusal([&] { document.setObjectDisplay({{{"feature", 1}}}, {{"width", 0.3}}); }), "a line width is"));
  CHECK(contains(refusal([&] { document.setObjectDisplay({{{"feature", 1}}}, {{"color", {255, 0, 0}}}); }), "from 0 to 1"));
  CHECK(contains(refusal([&] { document.setObjectDisplay({{{"feature", 1}}}, {{"glow", 1}}); }), "no setting glow"));
  CHECK(contains(refusal([&] { document.setObjectDisplay({{{"feature", 99}}}, {{"width", 0.5}}); }), "no feature 99"));
  CHECK(contains(refusal([&] { document.setObjectDisplay({{{"face", "nowhere"}}}, {{"translucency", 10}}); }), "no face named"));
  CHECK(contains(refusal([&] { document.setObjectDisplay(Json::array(), {{"width", 0.5}}); }), "select the objects"));

  // The display goes with its feature.
  document.setObjectDisplay({{{"feature", 5}}}, {{"translucency", 60}});
  document.remove(5);
  CHECK_FALSE(document.state()["objectDisplay"].contains("5"));
}

TEST_CASE("selection sets are kept by the part by name, renamed, deleted, saved, undone and read leniently") {
  protocol::Session session("test");
  using assembled::call;
  using assembled::errorOf;
  const auto doc = assembled::newPart(session, "sets");
  const auto sets = [&] { return call(session, "doc.state", {{"doc", doc}})["selectionSets"]; };
  CHECK(sets() == Json::array());

  const Json face = {{"kind", "face"}, {"name", "extrude:1:side:1"}};
  const Json body = {{"kind", "body"}, {"name", "Body"}};
  const Json feature = {{"kind", "feature"}, {"id", 2}};
  const Json component = {{"kind", "component"}, {"path", {3, 1}}};
  CHECK(errorOf(call(session, "selectionSet.save", {{"doc", doc}, {"set", {{"name", " Holes "}, {"members", {face, face, body}}}}})).empty());
  CHECK(errorOf(call(session, "selectionSet.save", {{"doc", doc}, {"set", {{"name", "Mixed"}, {"members", {feature, component}}}}})).empty());
  Json kept = sets();
  REQUIRE(kept.size() == 2);
  CHECK(kept[0] == Json{{"name", "Holes"}, {"members", {face, body}}});
  CHECK(kept[1]["members"] == Json::array({feature, component}));

  // A name of another case replaces the set in its place; the same set again makes no step.
  CHECK(errorOf(call(session, "selectionSet.save", {{"doc", doc}, {"set", {{"name", "HOLES"}, {"members", Json::array({face})}}}})).empty());
  CHECK(errorOf(call(session, "selectionSet.save", {{"doc", doc}, {"set", {{"name", "HOLES"}, {"members", Json::array({face})}}}})).empty());
  kept = sets();
  REQUIRE(kept.size() == 2);
  CHECK(kept[0] == Json{{"name", "HOLES"}, {"members", Json::array({face})}});
  CHECK(call(session, "doc.undo", {{"doc", doc}}).empty());
  CHECK(sets()[0]["members"].size() == 2);
  CHECK(errorOf(call(session, "doc.redo", {{"doc", doc}})).empty());

  CHECK(errorOf(call(session, "selectionSet.rename", {{"doc", doc}, {"name", "holes"}, {"to", " Bores "}})).empty());
  CHECK(sets()[0]["name"] == "Bores");
  CHECK(contains(errorOf(call(session, "selectionSet.rename", {{"doc", doc}, {"name", "Bores"}, {"to", "mixed"}})), "already has a selection set named \"mixed\""));
  CHECK(contains(errorOf(call(session, "selectionSet.rename", {{"doc", doc}, {"name", "Nothing"}, {"to", "A"}})), "no selection set named \"Nothing\""));
  CHECK(contains(errorOf(call(session, "selectionSet.rename", {{"doc", doc}, {"name", "Bores"}, {"to", " "}})), "has a name"));
  CHECK(call(session, "doc.undo", {{"doc", doc}}).empty());
  CHECK(sets()[0]["name"] == "HOLES");
  CHECK(errorOf(call(session, "doc.redo", {{"doc", doc}})).empty());

  // Saved with the part and carried by the session.
  kept = sets();
  const Json saved = call(session, "doc.save", {{"doc", doc}});
  protocol::Session other("test");
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  CHECK(call(other, "doc.state", {{"doc", opened["doc"]}})["selectionSets"] == kept);
  protocol::Session restarted("test");
  CHECK(errorOf(call(restarted, "session.restore", call(session, "session.save"))).empty());
  CHECK(call(restarted, "doc.state", {{"doc", doc}})["selectionSets"] == kept);

  CHECK(errorOf(call(session, "selectionSet.delete", {{"doc", doc}, {"name", "MIXED"}})).empty());
  CHECK(sets().size() == 1);
  CHECK(contains(errorOf(call(session, "selectionSet.delete", {{"doc", doc}, {"name", "Mixed"}})), "no selection set named \"Mixed\""));
  CHECK(call(session, "doc.undo", {{"doc", doc}}).empty());
  CHECK(sets().size() == 2);

  const auto refused = [&](const Json& set) { return errorOf(call(session, "selectionSet.save", {{"doc", doc}, {"set", set}})); };
  CHECK(contains(refused({{"name", "  "}, {"members", Json::array({face})}}), "has a name"));
  CHECK(contains(refused({{"name", "E"}, {"members", Json::array()}}), "has members"));
  CHECK(contains(refused({{"name", "E"}, {"members", Json::array({{{"kind", "vertex"}, {"name", "v"}}})}}), "not vertex"));
  CHECK(contains(refused({{"name", "E"}, {"members", Json::array({{{"kind", "feature"}, {"id", 0}}})}}), "has an id"));
  CHECK(contains(refused({{"name", "E"}, {"members", Json::array({{{"kind", "component"}, {"path", Json::array()}}})}}), "path of ids"));
  CHECK(!refused({{"name", "E"}, {"members", Json::array({{{"kind", "edge"}, {"name", "e"}, {"id", 1}}})}}).empty());
  CHECK(!refused({{"name", "E"}, {"members", Json::array({face})}, {"colour", 1}}).empty());
  CHECK(sets().size() == 2);

  // A malformed entry or a repeated name in a file is dropped, not the part.
  Json file = Json::parse(saved["content"].get<std::string>());
  file["selectionSets"] = Json::array({kept[0], {{"name", "Broken"}, {"members", 3}}, {{"name", "BORES"}, {"members", Json::array({body})}}});
  protocol::Session legacy("test");
  const Json reopened = call(legacy, "doc.load", {{"content", file.dump()}});
  CHECK(call(legacy, "doc.state", {{"doc", reopened["doc"]}})["selectionSets"] == Json::array({kept[0]}));
}

TEST_CASE("the visibility of sketches and datums is kept by the part, saved, undone and absent from an older file") {
  Document document = mixed();
  const auto steps = document.steps();
  const auto volume = document.state()["stats"]["volume"].get<double>();
  CHECK(document.state()["featureVisibility"] == Json::object());

  // Sketch 1 shown although a feature was built from it, CSYS 3 and point 4 hidden in one step.
  document.setFeatureVisibility({{"3", false}, {"4", false}});
  document.setFeatureVisibility({{"1", true}});
  CHECK(document.steps() == steps + 2);
  CHECK(document.state()["featureVisibility"] == Json{{"1", true}, {"3", false}, {"4", false}});
  CHECK(document.state()["stats"]["volume"].get<double>() == volume);
  document.setFeatureVisibility({{"3", false}, {"4", false}});
  CHECK(document.steps() == steps + 2);

  const std::string saved = document.save();
  Document loaded = Document::load(saved);
  CHECK(loaded.state()["featureVisibility"] == document.state()["featureVisibility"]);

  loaded.setFeatureVisibility({{"1", nullptr}, {"3", nullptr}});
  CHECK(loaded.state()["featureVisibility"] == Json{{"4", false}});

  document.undo();
  CHECK(document.state()["featureVisibility"] == Json{{"3", false}, {"4", false}});
  document.undo();
  CHECK(document.state()["featureVisibility"] == Json::object());
  document.redo();
  CHECK(document.state()["featureVisibility"] == Json{{"3", false}, {"4", false}});

  Json older = Json::parse(saved);
  older.erase("featureVisibility");
  CHECK(Document::load(older.dump()).state()["featureVisibility"] == Json::object());
  Json wrong = Json::parse(saved);
  wrong["featureVisibility"] = {{"3", "no"}};
  CHECK(contains(refusal([&] { (void)Document::load(wrong.dump()); }), "true or false"));

  CHECK(contains(refusal([&] { document.setFeatureVisibility({{"9", false}}); }), "no feature 9"));
  CHECK(contains(refusal([&] { document.setFeatureVisibility({{"x3", false}}); }), "kept by feature id"));
  CHECK(contains(refusal([&] { document.setFeatureVisibility(Json::object()); }), "select the features"));
  CHECK(contains(refusal([&] { document.setFeatureVisibility({{"3", "hidden"}}); }), "true, false or null"));

  document.remove(4);
  CHECK(document.state()["featureVisibility"] == Json{{"3", false}});
}

TEST_CASE("feature.setVisibility hides features through the protocol, in one step") {
  protocol::Session session("test");
  using assembled::call;
  using assembled::errorOf;
  const auto doc = assembled::newPart(session, "visibility");
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "datumCsys"}, {"params", {{"translation", {1.0, 0.0, 0.0}}}}})["id"] == 1);
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "point"}, {"params", {{"at", at(1.0, 2.0, 3.0)}}}})["id"] == 2);
  CHECK(errorOf(call(session, "feature.setVisibility", {{"doc", doc}, {"visibility", {{"1", false}, {"2", false}}}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["featureVisibility"] == Json{{"1", false}, {"2", false}});
  CHECK(errorOf(call(session, "doc.undo", {{"doc", doc}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["featureVisibility"] == Json::object());
  CHECK(!errorOf(call(session, "feature.setVisibility", {{"doc", doc}, {"visibility", {{"7", false}}}})).empty());
}
