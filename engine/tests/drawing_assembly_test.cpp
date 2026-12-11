// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <cmath>
#include <cstdint>
#include <string>

#include "assembly_support.hpp"

using namespace assembled;

namespace {

// A housing 100 x 60 x 20 with a hole of 10 through it at (50, 30), and a shaft of 8 standing in the
// hole from z = -10 to 30; a drawing of the assembly with a top view of its component at (150, 200).
struct Pump {
  Session session{"test"};
  std::uint32_t assembly = 0;
  std::uint32_t housing = 0;
  std::uint32_t shaft = 0;
  std::uint32_t rodPart = 0;
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;
  std::uint32_t top = 0;

  Pump() {
    const auto block = blockPart(session, "housing", 100.0, 60.0, 20.0);
    const Json hole = {{"points", {{{"type", "point"}, {"at", {50.0, 30.0, 20.0}}}}}, {"diameter", 10.0}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}};
    REQUIRE(errorOf(call(session, "feature.add", {{"doc", block}, {"type", "hole"}, {"params", hole}})).empty());
    const auto rod = cylinderPart(session, "shaft", 8.0, 40.0);
    rodPart = rod;
    assembly = newPart(session, "pump");
    housing = addComponent(session, assembly, block);
    shaft = addComponent(session, assembly, rod, at(50.0, 30.0, -10.0));
    const Json created = call(session, "drawing.create", {{"part", assembly}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    sheet = created["sheet"].get<std::uint32_t>();
    top = ok("drawingView.add", {{"sheet", sheet}, {"orientation", "top"}, {"origin", {150.0, 200.0}}, {"source", ids({1})}})["id"].get<std::uint32_t>();
  }

  Json run(const std::string& method, Json params) {
    params["doc"] = doc;
    return call(session, method, params);
  }
  Json ok(const std::string& method, Json params) {
    Json result = run(method, std::move(params));
    INFO(method << " " << result.dump().substr(0, 400));
    REQUIRE(errorOf(result).empty());
    return result;
  }
  Json path(std::uint32_t component) const { return ids({1, component}); }
  std::uint32_t section() {
    return ok("drawingView.add", {{"type", "section"}, {"parent", top}, {"side", "below"}, {"distance", 60.0}, {"line", {{"points", {{50.0, 30.0}}}}}})["id"]
        .get<std::uint32_t>();
  }
};

struct Seen {
  int curves = 0;
  int silhouettes = 0;
  int ofCut = 0;
  double length = 0.0;
  // Every curve of the occurrence, hidden ones included, for a failure to show.
  Json all = Json::object();
};

// What a curve was drawn from: an edge, or for a silhouette the face it bounds.
const Json& namedBy(const Json& curve) {
  static const Json none;
  const Json& source = curve["source"];
  if (!source.is_object()) {
    return none;
  }
  return source.contains("silhouette") ? source["silhouette"]["face"] : source;
}

// The visible curves of a view seen through `occurrence`.
Seen seenOf(const Json& laid, const Json& occurrence) {
  Seen seen;
  for (const auto& [category, curves] : laid["curves"].items()) {
    for (const Json& curve : curves) {
      if (namedBy(curve).is_object() && namedBy(curve).value("occurrence", Json()) == occurrence) {
        seen.all[category].push_back({curve["type"], curve["length"]});
      }
    }
  }
  for (const char* category : {"visibleSharp", "visibleSmooth", "visibleSilhouette"}) {
    for (const Json& curve : laid["curves"].value(category, Json::array())) {
      const Json& named = namedBy(curve);
      if (!named.is_object() || named.value("occurrence", Json()) != occurrence) {
        continue;
      }
      ++seen.curves;
      seen.length += curve["length"].get<double>();
      const std::string ref = named["ref"].dump();
      seen.silhouettes += std::string(category) == "visibleSilhouette" ? 1 : 0;
      seen.ofCut += ref.find("section:cut:") != std::string::npos ? 1 : 0;
    }
  }
  return seen;
}

double regionArea(const Json& laid) {
  double total = 0.0;
  for (const Json& region : laid["regions"]) {
    total += region["area"].get<double>();
  }
  return total;
}

}  // namespace

TEST_CASE("a section view draws a non-sectioned shaft whole, the cut crossing only the housing") {
  Pump p;
  const auto section = p.section();
  const Json cut = p.ok("drawingView.curves", {{"id", section}});
  // Cut at y = 30: the housing on both sides of its hole, 45 x 20 each, and the shaft through its axis, 8 x 40.
  REQUIRE(cut["regions"].size() == 3);
  REQUIRE_THAT(regionArea(cut), WithinAbs(2.0 * 45.0 * 20.0 + 8.0 * 40.0, 1e-6));
  const Seen cutShaft = seenOf(cut, p.path(p.shaft));
  const Seen cutHousing = seenOf(cut, p.path(p.housing));
  REQUIRE(cutShaft.ofCut > 0);
  REQUIRE(cutHousing.ofCut > 0);

  p.ok("drawingView.update", {{"id", section}, {"assembly", {{"nonSectioned", Json::array({p.path(p.shaft)})}}}});
  const Json uncut = p.ok("drawingView.curves", {{"id", section}});
  REQUIRE(uncut["regions"].size() == 2);
  REQUIRE_THAT(regionArea(uncut), WithinAbs(2.0 * 45.0 * 20.0, 1e-6));
  const Seen wholeShaft = seenOf(uncut, p.path(p.shaft));
  // The shaft seen from its side, none of it a face of the cut: its two sides of 40 and its two ends of 8.
  INFO(wholeShaft.all.dump());
  REQUIRE(wholeShaft.ofCut == 0);
  REQUIRE(wholeShaft.curves >= 4);
  REQUIRE(wholeShaft.silhouettes >= 2);
  REQUIRE_THAT(wholeShaft.length, WithinAbs(2.0 * 40.0 + 2.0 * 8.0, 1e-6));
  // The housing is cut as before; the shaft stands inside its hole, clear of the cut faces.
  const Seen wholeHousing = seenOf(uncut, p.path(p.housing));
  REQUIRE(wholeHousing.ofCut == cutHousing.ofCut);
  REQUIRE(wholeHousing.curves == cutHousing.curves);

  const Json listed = p.ok("drawingView.components", {{"id", section}});
  REQUIRE(listed["components"].size() == 2);
  for (const Json& one : listed["components"]) {
    REQUIRE(one["nonSectioned"] == (one["path"] == p.path(p.shaft)));
    REQUIRE(one["nonSectionedByDefault"] == false);
  }
  REQUIRE(p.run("drawingView.update", {{"id", section}, {"assembly", {{"sectioned", Json::array({p.path(p.shaft)})}}}})["error"] ==
          "the assembly settings of a view give nonSectioned, the components a section draws whole, not sectioned");
}

TEST_CASE("the attribute of a component sets which components a section draws whole, a view taking one back") {
  Pump p;
  REQUIRE(errorOf(call(p.session, "component.update", {{"doc", p.assembly}, {"component", p.shaft}, {"nonSectioned", true}})).empty());
  REQUIRE(componentOf(stateOf(p.session, p.assembly), p.shaft)["nonSectioned"] == true);
  const auto section = p.section();
  REQUIRE(p.ok("drawingView.curves", {{"id", section}})["regions"].size() == 2);
  REQUIRE(p.ok("drawingView.components", {{"id", section}})["components"][1]["nonSectionedByDefault"] == true);

  // Cut all the same in this view: kept as taken back from the default, not as a list of its own.
  p.ok("drawingView.update", {{"id", section}, {"assembly", {{"nonSectioned", Json::array()}}}});
  const Json stored = call(p.session, "doc.state", {{"doc", p.doc}})["drawing"]["views"][1];
  REQUIRE(stored["assembly"] == Json{{"sectioned", Json::array({p.path(p.shaft)})}});
  REQUIRE(p.ok("drawingView.curves", {{"id", section}})["regions"].size() == 3);

  // The attribute taken away: the shaft is cut by every view, and the setting of this one changes nothing.
  REQUIRE(errorOf(call(p.session, "component.update", {{"doc", p.assembly}, {"component", p.shaft}, {"nonSectioned", false}})).empty());
  REQUIRE(p.ok("drawingView.curves", {{"id", section}})["regions"].size() == 3);
  REQUIRE(call(p.session, "component.update", {{"doc", p.assembly}, {"component", p.shaft}, {"nonSectioned", 1}})["error"] == "nonSectioned: give true or false");
}

TEST_CASE("a view shows an explosion of its assembly, its projection moved by the offset, and hides components") {
  Pump p;
  const auto front = p.ok("drawingView.add", {{"sheet", p.sheet}, {"orientation", "front"}, {"origin", {150.0, 100.0}}, {"source", ids({1})}})["id"].get<std::uint32_t>();
  const Json still = p.ok("drawingView.curves", {{"id", front}});
  // Seen from the front: the shaft from z = -10 to 30 over the housing from 0 to 20.
  REQUIRE_THAT(still["bounds"]["max"][1].get<double>() - still["bounds"]["min"][1].get<double>(), WithinAbs(40.0, 1e-6));

  REQUIRE(call(p.session, "explosion.create", {{"doc", p.assembly}})["id"] == 1);
  const Json moved = call(p.session, "explosion.move", {{"doc", p.assembly}, {"id", 1}, {"components", ids({p.shaft})},
                                                         {"motion", {{"type", "delta"}, {"delta", {0.0, 0.0, 50.0}}}}});
  REQUIRE(moved.contains("occurrences"));
  // Not shown until the view chooses it.
  REQUIRE(p.ok("drawingView.curves", {{"id", front}})["bounds"] == still["bounds"]);

  p.ok("drawingView.update", {{"id", front}, {"assembly", {{"explosion", 1}}}});
  const Json exploded = p.ok("drawingView.curves", {{"id", front}});
  // The shaft from z = 40 to 80, the housing staying from 0 to 20.
  REQUIRE_THAT(exploded["bounds"]["min"][1].get<double>() - still["bounds"]["min"][1].get<double>(), WithinAbs(10.0, 1e-6));
  REQUIRE_THAT(exploded["bounds"]["max"][1].get<double>() - still["bounds"]["max"][1].get<double>(), WithinAbs(50.0, 1e-6));
  // In place, the housing hides the middle 20 of each side of the shaft; lifted clear, all of it shows.
  REQUIRE_THAT(seenOf(still, p.path(p.shaft)).length, WithinAbs(2.0 * 8.0 + 4.0 * 10.0, 1e-6));
  REQUIRE_THAT(seenOf(exploded, p.path(p.shaft)).length, WithinAbs(2.0 * 8.0 + 2.0 * 40.0, 1e-6));
  const Json listed = p.ok("drawingView.components", {{"id", front}});
  REQUIRE(listed["explosion"] == 1);
  REQUIRE(listed["explosions"] == Json::array({{{"id", 1}, {"name", "Explosion 1"}}}));

  // A projected view made from it shows the same explosion.
  const auto right = p.ok("drawingView.add", {{"type", "projected"}, {"parent", front}, {"side", "left"}, {"distance", 120.0}})["id"].get<std::uint32_t>();
  const Json side = p.ok("drawingView.curves", {{"id", right}});
  REQUIRE_THAT(side["bounds"]["max"][1].get<double>() - side["bounds"]["min"][1].get<double>(), WithinAbs(80.0, 1e-6));

  // The offset changed in the assembly moves the view with it.
  call(p.session, "explosion.move", {{"doc", p.assembly}, {"id", 1}, {"components", ids({p.shaft})}, {"motion", {{"type", "delta"}, {"delta", {0.0, 0.0, 10.0}}}}});
  REQUIRE_THAT(p.ok("drawingView.curves", {{"id", front}})["bounds"]["max"][1].get<double>() - still["bounds"]["max"][1].get<double>(), WithinAbs(60.0, 1e-6));

  // Hidden in the view: the housing alone, 20 high.
  p.ok("drawingView.update", {{"id", front}, {"assembly", {{"hidden", Json::array({p.path(p.shaft)})}}}});
  const Json alone = p.ok("drawingView.curves", {{"id", front}});
  REQUIRE_THAT(alone["bounds"]["max"][1].get<double>() - alone["bounds"]["min"][1].get<double>(), WithinAbs(20.0, 1e-6));
  REQUIRE(seenOf(alone, p.path(p.shaft)).curves == 0);
  REQUIRE(p.ok("drawingView.components", {{"id", front}})["components"][1]["hidden"] == true);

  p.ok("drawingView.update", {{"id", front}, {"assembly", {{"explosion", nullptr}, {"hidden", Json::array()}}}});
  REQUIRE(p.ok("drawingView.curves", {{"id", front}})["bounds"] == still["bounds"]);
  REQUIRE_FALSE(call(p.session, "doc.state", {{"doc", p.doc}})["drawing"]["views"][1].contains("assembly"));
  REQUIRE(p.run("drawingView.update", {{"id", front}, {"assembly", {{"explosion", 7}}}})["error"] == "the assembly the view shows has no explosion 7");
}

TEST_CASE("a view shows another arrangement of its assembly than the one its component uses") {
  Pump p;
  REQUIRE(errorOf(call(p.session, "component.update", {{"doc", p.assembly}, {"component", p.shaft}, {"individuallyPositioned", true}})).empty());
  const Json made = call(p.session, "arrangement.create", {{"doc", p.assembly}, {"name", "Raised"}});
  INFO(made.dump());
  const auto raised = made["id"].get<std::uint32_t>();
  REQUIRE(errorOf(call(p.session, "arrangement.use", {{"doc", p.assembly}, {"id", raised}})).empty());
  REQUIRE(errorOf(call(p.session, "component.setTransform", {{"doc", p.assembly}, {"component", p.shaft}, {"transform", at(50.0, 30.0, 10.0)}})).empty());
  REQUIRE(errorOf(call(p.session, "arrangement.use", {{"doc", p.assembly}, {"id", 1}})).empty());

  const auto front = p.ok("drawingView.add", {{"sheet", p.sheet}, {"orientation", "front"}, {"origin", {150.0, 100.0}}, {"source", ids({1})}})["id"].get<std::uint32_t>();
  const Json still = p.ok("drawingView.curves", {{"id", front}});
  REQUIRE_THAT(still["bounds"]["max"][1].get<double>() - still["bounds"]["min"][1].get<double>(), WithinAbs(40.0, 1e-6));
  p.ok("drawingView.update", {{"id", front}, {"assembly", {{"arrangement", raised}}}});
  const Json other = p.ok("drawingView.curves", {{"id", front}});
  // The shaft from z = 10 to 50 over the housing from 0 to 20.
  REQUIRE_THAT(other["bounds"]["max"][1].get<double>() - other["bounds"]["min"][1].get<double>(), WithinAbs(50.0, 1e-6));
  REQUIRE(p.ok("drawingView.components", {{"id", front}})["arrangements"].size() == 2);
  REQUIRE(p.run("drawingView.update", {{"id", front}, {"assembly", {{"arrangement", 9}}}})["error"] == "the assembly the view shows has no arrangement 9");
}

TEST_CASE("a non-sectioned component is drawn once by a stepped or revolved section") {
  Pump p;
  REQUIRE(errorOf(call(p.session, "component.update", {{"doc", p.assembly}, {"component", p.shaft}, {"nonSectioned", true}})).empty());
  const Json lines = Json::array({Json{{"points", {{50.0, 30.0}, {20.0, 10.0}}}}, Json{{"method", "revolved"}, {"points", {{50.0, 30.0}, {80.0, 10.0}}}}});
  for (const Json& line : lines) {
    INFO(line.dump());
    const auto section = p.ok("drawingView.add", {{"type", "section"}, {"parent", p.top}, {"side", "below"}, {"distance", 60.0}, {"line", line}})["id"].get<std::uint32_t>();
    const Seen shaft = seenOf(p.ok("drawingView.curves", {{"id", section}}), p.path(p.shaft));
    INFO(shaft.all.dump());
    REQUIRE(shaft.ofCut == 0);
    REQUIRE(shaft.curves > 0);
    REQUIRE(shaft.length <= 2.0 * 40.0 + 2.0 * 8.0 + 1e-6);
  }
}

namespace {

// The housing of `Pump`, and the shaft in a subassembly turned a quarter about z where the shaft of
// `Pump` stands; a drawing of the outer assembly with a top view of it at (150, 200).
struct NestedPump {
  Session session{"test"};
  std::uint32_t outer = 0;
  std::uint32_t housing = 0;
  std::uint32_t sub = 0;
  std::uint32_t shaft = 0;
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;
  std::uint32_t top = 0;

  NestedPump() {
    const auto block = blockPart(session, "housing", 100.0, 60.0, 20.0);
    const Json hole = {{"points", {{{"type", "point"}, {"at", {50.0, 30.0, 20.0}}}}}, {"diameter", 10.0}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}};
    REQUIRE(errorOf(call(session, "feature.add", {{"doc", block}, {"type", "hole"}, {"params", hole}})).empty());
    const auto rod = cylinderPart(session, "shaft", 8.0, 40.0);
    const auto inner = newPart(session, "rotor");
    shaft = addComponent(session, inner, rod);
    outer = newPart(session, "pump");
    housing = addComponent(session, outer, block);
    sub = addComponent(session, outer, inner, {{"origin", {50.0, 30.0, -10.0}}, {"x", {0.0, 1.0, 0.0}}, {"y", {-1.0, 0.0, 0.0}}});
    const Json created = call(session, "drawing.create", {{"part", outer}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    sheet = created["sheet"].get<std::uint32_t>();
    top = ok("drawingView.add", {{"sheet", sheet}, {"orientation", "top"}, {"origin", {150.0, 200.0}}, {"source", ids({1})}})["id"].get<std::uint32_t>();
  }

  Json run(const std::string& method, Json params) {
    params["doc"] = doc;
    return call(session, method, params);
  }
  Json ok(const std::string& method, Json params) {
    Json result = run(method, std::move(params));
    INFO(method << " " << result.dump().substr(0, 400));
    REQUIRE(errorOf(result).empty());
    return result;
  }
  Json shaftPath() const { return ids({1, sub, shaft}); }
};

double span(const Json& laid, std::size_t axis, bool high) { return laid["bounds"][high ? "max" : "min"][axis].get<double>(); }

}  // namespace

TEST_CASE("an explosion moves the parts of a turned subassembly in the coordinates of the exploded assembly") {
  NestedPump p;
  p.ok("drawingView.update", {{"id", p.top}, {"assembly", {{"hidden", Json::array({ids({1, p.housing})})}}}});
  const Json still = p.ok("drawingView.curves", {{"id", p.top}});
  // The shaft alone, seen end on: a circle of 8.
  REQUIRE_THAT(span(still, 0, true) - span(still, 0, false), WithinAbs(8.0, 1e-6));

  REQUIRE(call(p.session, "explosion.create", {{"doc", p.outer}})["id"] == 1);
  // Along x of the pump, not of the turned subassembly, whose x is the y of the pump; the subassembly carries it 5 along y.
  REQUIRE(call(p.session, "explosion.move", {{"doc", p.outer}, {"id", 1}, {"components", Json::array({ids({p.sub, p.shaft})})},
                                              {"motion", {{"type", "delta"}, {"delta", {10.0, 0.0, 0.0}}}}})
              .contains("occurrences"));
  REQUIRE(call(p.session, "explosion.move", {{"doc", p.outer}, {"id", 1}, {"components", ids({p.sub})}, {"motion", {{"type", "delta"}, {"delta", {0.0, 5.0, 0.0}}}}})
              .contains("occurrences"));
  p.ok("drawingView.update", {{"id", p.top}, {"assembly", {{"explosion", 1}}}});
  const Json exploded = p.ok("drawingView.curves", {{"id", p.top}});
  for (const bool high : {false, true}) {
    REQUIRE_THAT(std::abs(span(exploded, 0, high) - span(still, 0, high)), WithinAbs(10.0, 1e-6));
    REQUIRE_THAT(std::abs(span(exploded, 1, high) - span(still, 1, high)), WithinAbs(5.0, 1e-6));
  }
}

TEST_CASE("a non-sectioned subassembly is drawn whole, hidden or not, and its component removed leaves the view working") {
  NestedPump p;
  REQUIRE(errorOf(call(p.session, "component.update", {{"doc", p.outer}, {"component", p.sub}, {"nonSectioned", true}})).empty());
  const auto section =
      p.ok("drawingView.add", {{"type", "section"}, {"parent", p.top}, {"side", "below"}, {"distance", 60.0}, {"line", {{"points", {{50.0, 30.0}}}}}})["id"].get<std::uint32_t>();
  const Json laid = p.ok("drawingView.curves", {{"id", section}});
  REQUIRE(laid["regions"].size() == 2);
  REQUIRE_THAT(regionArea(laid), WithinAbs(2.0 * 45.0 * 20.0, 1e-6));
  const Seen shaft = seenOf(laid, p.shaftPath());
  INFO(shaft.all.dump());
  REQUIRE(shaft.ofCut == 0);
  REQUIRE(shaft.silhouettes >= 2);
  REQUIRE_THAT(shaft.length, WithinAbs(2.0 * 40.0 + 2.0 * 8.0, 1e-6));
  const Json listed = p.ok("drawingView.components", {{"id", section}});
  REQUIRE(listed["components"].size() == 3);
  for (const Json& one : listed["components"]) {
    REQUIRE(one["nonSectionedByDefault"] == (one["path"] == ids({1, p.sub})));
    REQUIRE(one["nonSectioned"] == (one["path"] != ids({1, p.housing})));
  }

  // Hidden as well: neither cut nor drawn, and the housing cut as before.
  p.ok("drawingView.update", {{"id", section}, {"assembly", {{"hidden", Json::array({ids({1, p.sub})})}}}});
  const Json hidden = p.ok("drawingView.curves", {{"id", section}});
  REQUIRE(hidden["regions"].size() == 2);
  REQUIRE(seenOf(hidden, p.shaftPath()).curves == 0);
  REQUIRE(errorOf(p.run("doc.undo", {})).empty());
  REQUIRE(seenOf(p.ok("drawingView.curves", {{"id", section}}), p.shaftPath()).curves == shaft.curves);
  REQUIRE(errorOf(p.run("doc.redo", {})).empty());

  // The subassembly removed: what the view names of it matches nothing.
  REQUIRE(errorOf(call(p.session, "component.remove", {{"doc", p.outer}, {"component", p.sub}})).empty());
  const Json gone = p.ok("drawingView.curves", {{"id", section}});
  REQUIRE(gone["regions"].size() == 2);
  REQUIRE(seenOf(gone, p.shaftPath()).curves == 0);
  REQUIRE(p.ok("drawingView.components", {{"id", section}})["components"].size() == 1);
}

TEST_CASE("a body hidden in its part, or in the assembly the view shows, is not drawn by the view") {
  Pump p;
  const Json whole = p.ok("drawingView.curves", {{"id", p.top}});
  REQUIRE(seenOf(whole, p.path(p.shaft)).curves > 0);
  REQUIRE(seenOf(whole, p.path(p.housing)).curves > 0);

  const auto hide = [&](const Json& names) {
    return call(p.session, "component.update", {{"doc", p.assembly}, {"occurrences", Json::array({{{"path", ids({p.shaft})}, {"hiddenBodies", names}}})}});
  };
  const Json rodBody = call(p.session, "doc.state", {{"doc", p.rodPart}})["bodies"][0]["name"];
  REQUIRE(errorOf(hide(Json::array({rodBody}))).empty());
  const Json noShaft = p.ok("drawingView.curves", {{"id", p.top}});
  CHECK(seenOf(noShaft, p.path(p.shaft)).curves == 0);
  CHECK(seenOf(noShaft, p.path(p.housing)).curves == seenOf(whole, p.path(p.housing)).curves);

  REQUIRE(errorOf(hide(Json::array())).empty());
  CHECK(seenOf(p.ok("drawingView.curves", {{"id", p.top}}), p.path(p.shaft)).curves == seenOf(whole, p.path(p.shaft)).curves);

  REQUIRE(errorOf(call(p.session, "body.setAttributes", {{"doc", p.rodPart}, {"body", 1}, {"attributes", {{"visible", false}}}})).empty());
  const Json noRod = p.ok("drawingView.curves", {{"id", p.top}});
  CHECK(seenOf(noRod, p.path(p.shaft)).curves == 0);
  CHECK(seenOf(noRod, p.path(p.housing)).curves > 0);
}
