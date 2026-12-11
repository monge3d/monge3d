// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "simulation_study.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <numbers>
#include <set>
#include <stdexcept>
#include <string>

namespace model::simulation {

namespace {

using Json = nlohmann::json;

std::string trimmed(const std::string& text) {
  const auto first = text.find_first_not_of(" \t");
  if (first == std::string::npos) {
    return {};
  }
  return text.substr(first, text.find_last_not_of(" \t") - first + 1);
}

void onlyKeys(const Json& object, const std::set<std::string>& keys, const std::string& what) {
  for (const auto& [key, value] : object.items()) {
    if (!keys.contains(key)) {
      std::string message = what;
      message += " has no \"" + key + "\"";
      throw std::invalid_argument(message);
    }
  }
}

std::string nameOf(const Json& object, const std::string& what) {
  if (!object.is_object() || !object.contains("name") || !object["name"].is_string() || trimmed(object["name"].get<std::string>()).empty()) {
    throw std::invalid_argument(what + " is an object with a name");
  }
  return trimmed(object["name"].get<std::string>());
}

bool finite(const Json& value) { return value.is_number() && std::isfinite(value.get<double>()); }

Json names(const Json& list, const std::string& what, bool required) {
  if (!list.is_array() || (required && list.empty())) {
    throw std::invalid_argument(what + (required ? " is a list of one name or more" : " is a list of names"));
  }
  for (const Json& name : list) {
    if (!name.is_string() || name.get<std::string>().empty()) {
      throw std::invalid_argument(what + " is a list of names");
    }
  }
  return list;
}

Json vector3(const Json& value, const std::string& what, bool nullable) {
  if (!value.is_array() || value.size() != 3) {
    throw std::invalid_argument(what + " has three components");
  }
  for (const Json& c : value) {
    if (!(finite(c) || (nullable && c.is_null()))) {
      throw std::invalid_argument(what + " has three components, each a number" + (nullable ? " or null for free" : ""));
    }
  }
  return value;
}

Json number(const Json& object, const char* key, const std::string& what) {
  if (!object.contains(key) || !finite(object[key])) {
    throw std::invalid_argument(what + " has a number " + key);
  }
  return object[key];
}

// The reference of the part a direction was taken from, kept as given: the session resolves it.
void directionRef(const Json& given, Json& kept) {
  if (!given.contains("directionRef")) {
    return;
  }
  if (!given["directionRef"].is_object() && !given["directionRef"].is_array()) {
    throw std::invalid_argument("the directionRef of " + kept["name"].get<std::string>() + " is an axis reference");
  }
  kept["directionRef"] = given["directionRef"];
}

Json checkedMesh(const Json& given) {
  if (!given.is_object()) {
    throw std::invalid_argument("the mesh of a study is an object");
  }
  // `curvature`, the slider of parts saved before the span angle, is read and dropped: none of the
  // sizes it gave can be made again.
  onlyKeys(given, {"size", "spanAngle", "growthRate", "curvature", "controls"}, "the mesh of a study");
  Json mesh = {{"size", nullptr}, {"spanAngle", "coarse"}, {"growthRate", simulation::defaultGrowthRate}, {"controls", Json::array()}};
  if (given.contains("size") && !given["size"].is_null()) {
    if (!finite(given["size"]) || !(given["size"].get<double>() > 0)) {
      throw std::invalid_argument("the element size is a length above 0, or null for an automatic size");
    }
    mesh["size"] = given["size"];
  }
  if (given.contains("spanAngle")) {
    if (!given["spanAngle"].is_string() || !simulation::spanAngleOf(given["spanAngle"].get<std::string>())) {
      throw std::invalid_argument("the span angle center is coarse, medium or fine");
    }
    mesh["spanAngle"] = given["spanAngle"];
  }
  if (given.contains("growthRate")) {
    // The mesher's grading, the rate less one, is documented between 0 and 1.
    if (!finite(given["growthRate"]) || !(given["growthRate"].get<double>() > 1) || given["growthRate"].get<double>() > 2) {
      throw std::invalid_argument("the growth rate is above 1 and at most 2");
    }
    mesh["growthRate"] = given["growthRate"];
  }
  for (const Json& control : given.value("controls", Json::array())) {
    if (!control.is_object() || (control.value("type", "") != "faceSize" && control.value("type", "") != "edgeSize")) {
      throw std::invalid_argument("a mesh control is a faceSize or an edgeSize");
    }
    onlyKeys(control, {"type", "refs", "size"}, "a mesh control");
    if (!finite(control.value("size", Json())) || !(control["size"].get<double>() > 0)) {
      throw std::invalid_argument("a mesh control has a size above 0");
    }
    mesh["controls"].push_back({{"type", control["type"]}, {"refs", names(control.value("refs", Json()), "the refs of a mesh control", true)}, {"size", control["size"]}});
  }
  return mesh;
}

Json checkedConstraint(const Json& given) {
  const std::string what = "a constraint";
  const std::string type = given.value("type", std::string());
  // Fixed, User Defined and Enforced Displacement also hold whole bodies: every face of each.
  const bool byBodies = given.contains("bodies") && (type == "fixed" || type == "userDefined" || type == "enforcedDisplacement");
  Json kept = {{"name", nameOf(given, what)}, {"type", type}, {"faces", names(given.value("faces", byBodies ? Json::array() : Json()), "the faces of a constraint", !byBodies)}};
  if (byBodies) {
    kept["bodies"] = names(given["bodies"], "the faces or bodies of a constraint", kept["faces"].empty());
  }
  if (type == "fixed" || type == "pinned" || type == "symmetric" || type == "simplySupported") {
    onlyKeys(given, {"name", "type", "faces", "bodies"}, "a " + type + " constraint");
  } else if (type == "userDefined") {
    onlyKeys(given, {"name", "type", "faces", "bodies", "dofs"}, "a userDefined constraint");
    kept["dofs"] = vector3(given.value("dofs", Json()), "the dofs of a userDefined constraint", true);
    if (kept["dofs"][0].is_null() && kept["dofs"][1].is_null() && kept["dofs"][2].is_null()) {
      throw std::invalid_argument("a userDefined constraint holds one component at least");
    }
  } else if (type == "enforcedDisplacement") {
    onlyKeys(given, {"name", "type", "faces", "bodies", "mode", "direction", "directionRef", "magnitude", "components"}, "an enforcedDisplacement constraint");
    const std::string mode = given.value("mode", "");
    kept["mode"] = mode;
    if (mode == "direction") {
      kept["direction"] = vector3(given.value("direction", Json()), "the direction of an enforced displacement", false);
      if (kept["direction"][0] == 0 && kept["direction"][1] == 0 && kept["direction"][2] == 0) {
        throw std::invalid_argument("the direction of an enforced displacement is not zero");
      }
      kept["magnitude"] = number(given, "magnitude", "an enforced displacement along a direction");
      directionRef(given, kept);
    } else if (mode == "normal") {
      kept["magnitude"] = number(given, "magnitude", "an enforced displacement along the normal");
    } else if (mode == "components") {
      kept["components"] = vector3(given.value("components", Json()), "the components of an enforced displacement", true);
      if (kept["components"][0].is_null() && kept["components"][1].is_null() && kept["components"][2].is_null()) {
        throw std::invalid_argument("an enforced displacement by components gives one at least");
      }
    } else {
      throw std::invalid_argument("an enforced displacement is given by direction, normal or components");
    }
  } else {
    throw std::invalid_argument("a constraint is fixed, pinned, simplySupported, symmetric, userDefined or enforcedDisplacement");
  }
  return kept;
}

Json checkedLoad(const Json& given) {
  const std::string what = "a load";
  Json kept = {{"name", nameOf(given, what)}, {"type", given.value("type", std::string())}};
  const std::string type = kept["type"].get<std::string>();
  if (type == "gravity") {
    onlyKeys(given, {"name", "type", "acceleration"}, "a gravity load");
    kept["acceleration"] = vector3(given.value("acceleration", Json()), "the acceleration of a gravity load", false);
    return kept;
  }
  kept["faces"] = names(given.value("faces", Json()), "the faces of a load", true);
  if (type == "force") {
    onlyKeys(given, {"name", "type", "faces", "mode", "direction", "directionRef", "magnitude", "components"}, "a force");
    const std::string mode = given.value("mode", "");
    kept["mode"] = mode;
    if (mode == "direction") {
      kept["direction"] = vector3(given.value("direction", Json()), "the direction of a force", false);
      if (kept["direction"][0] == 0 && kept["direction"][1] == 0 && kept["direction"][2] == 0) {
        throw std::invalid_argument("the direction of a force is not zero");
      }
      kept["magnitude"] = number(given, "magnitude", "a force along a direction");
      directionRef(given, kept);
    } else if (mode == "normal") {
      kept["magnitude"] = number(given, "magnitude", "a normal force");
    } else if (mode == "components") {
      kept["components"] = vector3(given.value("components", Json()), "the components of a force", false);
    } else {
      throw std::invalid_argument("a force is given by direction, normal or components");
    }
  } else if (type == "pressure") {
    onlyKeys(given, {"name", "type", "faces", "pressure"}, "a pressure");
    kept["pressure"] = number(given, "pressure", "a pressure");
  } else if (type == "torque") {
    onlyKeys(given, {"name", "type", "faces", "torque", "reverse"}, "a torque");
    kept["torque"] = number(given, "torque", "a torque");
    if (given.contains("reverse") && !given["reverse"].is_boolean()) {
      throw std::invalid_argument("the reverse of a torque is true or false");
    }
    kept["reverse"] = given.value("reverse", false);
  } else if (type == "bearing") {
    onlyKeys(given, {"name", "type", "faces", "direction", "directionRef", "force"}, "a bearing load");
    kept["direction"] = vector3(given.value("direction", Json()), "the direction of a bearing load", false);
    if (kept["direction"][0] == 0 && kept["direction"][1] == 0 && kept["direction"][2] == 0) {
      throw std::invalid_argument("the direction of a bearing load is not zero");
    }
    kept["force"] = number(given, "force", "a bearing load");
    directionRef(given, kept);
  } else {
    throw std::invalid_argument("a load is a force, a pressure, a torque, a bearing or gravity");
  }
  return kept;
}

Json temperature(const Json& object, const char* key, const std::string& what) {
  const Json value = number(object, key, what);
  if (!(value.get<double>() > 0)) {
    throw std::invalid_argument(what + " is a temperature in kelvin, above 0");
  }
  return value;
}

Json checkedThermalConstraint(const Json& given) {
  Json kept = {{"name", nameOf(given, "a constraint")}, {"type", given.value("type", std::string())}, {"faces", names(given.value("faces", Json()), "the faces of a constraint", true)}};
  const std::string type = kept["type"].get<std::string>();
  if (type == "temperature") {
    onlyKeys(given, {"name", "type", "faces", "temperature"}, "a temperature constraint");
    kept["temperature"] = temperature(given, "temperature", "a temperature constraint");
  } else if (type == "convection") {
    onlyKeys(given, {"name", "type", "faces", "coefficient", "ambient"}, "a convection constraint");
    kept["coefficient"] = number(given, "coefficient", "a convection constraint");
    if (!(kept["coefficient"].get<double>() > 0)) {
      throw std::invalid_argument("the convection coefficient is in W/(m2 K), above 0");
    }
    kept["ambient"] = temperature(given, "ambient", "the ambient of a convection constraint");
  } else {
    throw std::invalid_argument("a constraint of a thermal study is a temperature or a convection");
  }
  return kept;
}

Json checkedThermalLoad(const Json& given) {
  Json kept = {{"name", nameOf(given, "a load")}, {"type", given.value("type", std::string())}};
  const std::string type = kept["type"].get<std::string>();
  if (type == "heatFlux") {
    onlyKeys(given, {"name", "type", "faces", "flux"}, "a heat flux");
    kept["faces"] = names(given.value("faces", Json()), "the faces of a load", true);
    kept["flux"] = number(given, "flux", "a heat flux");
  } else if (type == "heatGeneration") {
    onlyKeys(given, {"name", "type", "bodies", "power"}, "a heat generation");
    kept["bodies"] = names(given.value("bodies", Json::array()), "the bodies of a heat generation", false);
    kept["power"] = number(given, "power", "a heat generation");
  } else {
    throw std::invalid_argument("a load of a thermal study is a heatFlux or a heatGeneration");
  }
  return kept;
}

Json checkedBodyTemperature(const Json& given) {
  onlyKeys(given, {"name", "type", "bodies", "temperature"}, "a body temperature");
  return {{"name", nameOf(given, "a load")},
          {"type", "bodyTemperature"},
          {"bodies", names(given.value("bodies", Json::array()), "the bodies of a body temperature", false)},
          {"temperature", temperature(given, "temperature", "a body temperature")}};
}

// A thermal-structural study takes the items of both kinds; its temperatures come from a steady
// conduction of its thermal items, or else from its body temperatures, the other bodies at the reference.
Json checkedThermalStructuralItem(const Json& given, bool constraint) {
  const std::string type = given.is_object() ? given.value("type", std::string()) : std::string();
  if (constraint) {
    return type == "temperature" || type == "convection" ? checkedThermalConstraint(given) : checkedConstraint(given);
  }
  if (type == "bodyTemperature") {
    return checkedBodyTemperature(given);
  }
  return type == "heatFlux" || type == "heatGeneration" ? checkedThermalLoad(given) : checkedLoad(given);
}

Json checkedModes(const Json& given) {
  if (!given.is_object()) {
    throw std::invalid_argument("the modes of a study are an object");
  }
  onlyKeys(given, {"count", "low", "high"}, "the modes of a study");
  const Json count = given.value("count", Json(6));
  if (!count.is_number_integer() || count.get<std::int64_t>() < 1 || count.get<std::int64_t>() > 200) {
    throw std::invalid_argument("the number of modes is a whole number from 1 to 200");
  }
  Json kept = {{"count", count}, {"low", nullptr}, {"high", nullptr}};
  for (const char* key : {"low", "high"}) {
    const Json value = given.value(key, Json());
    if (value.is_null()) {
      continue;
    }
    if (!finite(value) || value.get<double>() < 0) {
      throw std::invalid_argument("the frequency range of the modes is in Hz, 0 or more");
    }
    kept[key] = value;
  }
  if (kept["low"].is_number() && kept["high"].is_number() && !(kept["high"].get<double>() > kept["low"].get<double>())) {
    throw std::invalid_argument("the highest frequency of the modes is above the lowest");
  }
  return kept;
}

// Without `gluing`, the touching faces of different bodies are found and glued at the default distance.
Json checkedGluing(const Json& given) {
  if (!given.is_object()) {
    throw std::invalid_argument("the gluing of a study is an object");
  }
  onlyKeys(given, {"searchDistance", "pairs"}, "the gluing of a study");
  const Json distance = number(given, "searchDistance", "the gluing of a study");
  if (!(distance.get<double>() > 0)) {
    throw std::invalid_argument("the search distance of the gluing is above 0");
  }
  const Json pairs = given.value("pairs", Json::array());
  if (!pairs.is_array()) {
    throw std::invalid_argument("the face pairs of the gluing are a list");
  }
  Json kept = {{"searchDistance", distance}, {"pairs", Json::array()}};
  for (const Json& pair : pairs) {
    const std::string name = nameOf(pair, "a face pair");
    onlyKeys(pair, {"name", "source", "target"}, "a face pair");
    for (const char* side : {"source", "target"}) {
      if (!pair.contains(side) || !pair[side].is_string() || pair[side].get<std::string>().empty()) {
        throw std::invalid_argument(name + " has a " + side + " face");
      }
    }
    kept["pairs"].push_back({{"name", name}, {"source", pair["source"]}, {"target", pair["target"]}});
  }
  return kept;
}

// The touching face pairs left out of the gluing found without `gluing`, each by its two faces.
Json checkedUnglued(const Json& given) {
  if (!given.is_array()) {
    throw std::invalid_argument("the unglued face pairs of a study are a list");
  }
  Json kept = Json::array();
  for (const Json& pair : given) {
    if (!pair.is_object()) {
      throw std::invalid_argument("an unglued face pair is an object");
    }
    onlyKeys(pair, {"source", "target"}, "an unglued face pair");
    for (const char* side : {"source", "target"}) {
      if (!pair.contains(side) || !pair[side].is_string() || pair[side].get<std::string>().empty()) {
        throw std::invalid_argument(std::string("an unglued face pair has a ") + side + " face");
      }
    }
    kept.push_back({{"source", pair["source"]}, {"target", pair["target"]}});
  }
  return kept;
}

// Faces that press on each other and may open or slide, without friction.
Json checkedContact(const Json& given) {
  const std::string name = nameOf(given, "a contact");
  onlyKeys(given, {"name", "source", "target", "searchDistance"}, name);
  const Json distance = number(given, "searchDistance", name);
  if (!(distance.get<double>() > 0)) {
    throw std::invalid_argument("the search distance of " + name + " is above 0");
  }
  return {{"name", name},
          {"source", names(given.value("source", Json::array()), "the source faces of " + name, true)},
          {"target", names(given.value("target", Json::array()), "the target faces of " + name, true)},
          {"searchDistance", distance}};
}

// The contact regions of a study, one per pair of touching bodies found within `searchDistance`, mm: an
// entry with `bodies` overrides the region found between those two, one with `contact` and `target` faces is
// a region of its own. Frictionless is solved by linear statics only.
Json checkedConnections(const Json& given, bool statics) {
  if (!given.is_object()) {
    throw std::invalid_argument("the connections of a study are an object");
  }
  onlyKeys(given, {"searchDistance", "regions"}, "the connections of a study");
  Json kept = {{"regions", Json::array()}};
  if (given.contains("searchDistance")) {
    const Json distance = number(given, "searchDistance", "the connections of a study");
    if (!(distance.get<double>() > 0)) {
      throw std::invalid_argument("the tolerance of the connections is above 0");
    }
    kept["searchDistance"] = distance;
  }
  const Json regions = given.value("regions", Json::array());
  if (!regions.is_array()) {
    throw std::invalid_argument("the contact regions of a study are a list");
  }
  for (const Json& region : regions) {
    if (!region.is_object()) {
      throw std::invalid_argument("a contact region is an object");
    }
    onlyKeys(region, {"name", "type", "suppressed", "flipped", "bodies", "contact", "target", "searchDistance"}, "a contact region");
    const std::string type = region.value("type", "bonded");
    if (type != "bonded" && type != "frictionless") {
      throw std::invalid_argument("a contact region is bonded or frictionless");
    }
    if (type == "frictionless" && !statics) {
      throw std::invalid_argument("only a linearStatics study has frictionless contact regions");
    }
    Json entry = {{"type", type}};
    if (region.contains("name")) {
      entry["name"] = nameOf(region, "a contact region");
    }
    for (const char* flag : {"suppressed", "flipped"}) {
      if (region.contains(flag)) {
        if (!region[flag].is_boolean()) {
          throw std::invalid_argument(std::string("the ") + flag + " flag of a contact region is true or false");
        }
        entry[flag] = region[flag];
      }
    }
    if (region.contains("bodies")) {
      if (region.contains("contact") || region.contains("target")) {
        throw std::invalid_argument("a contact region is found between two bodies or given by its faces, not both");
      }
      entry["bodies"] = names(region["bodies"], "the bodies of a contact region", true);
      if (entry["bodies"].size() != 2) {
        throw std::invalid_argument("a contact region found is between two bodies");
      }
    } else {
      entry["contact"] = names(region.value("contact", Json::array()), "the contact faces of a contact region", true);
      entry["target"] = names(region.value("target", Json::array()), "the target faces of a contact region", true);
      if (region.contains("searchDistance")) {
        const Json distance = number(region, "searchDistance", "a contact region");
        if (!(distance.get<double>() > 0)) {
          throw std::invalid_argument("the pinball radius of a contact region is above 0");
        }
        entry["searchDistance"] = distance;
      }
    }
    kept["regions"].push_back(std::move(entry));
  }
  return kept;
}

Json checkedStudyOf(const Json& study) {
  const std::string name = nameOf(study, "a simulation study");
  onlyKeys(study, {"name", "type", "bodies", "mesh", "constraints", "loads", "modes", "referenceTemperature", "gluing", "unglued", "contacts", "connections"}, "a simulation study");
  const std::string type = study.value("type", "linearStatics");
  if (type != "linearStatics" && type != "modal" && type != "thermal" && type != "thermalStructural") {
    throw std::invalid_argument("a simulation study is a linearStatics, a modal, a thermal or a thermalStructural study");
  }
  const bool coupled = type == "thermalStructural";
  if (!coupled && study.contains("referenceTemperature")) {
    throw std::invalid_argument("only a thermalStructural study has a referenceTemperature");
  }
  if (type != "modal" && study.contains("modes")) {
    throw std::invalid_argument("only a modal study has modes");
  }
  Json kept = {{"name", name},
               {"type", type},
               {"bodies", names(study.value("bodies", Json::array()), "the bodies of a study", false)},
               {"mesh", checkedMesh(study.value("mesh", Json::object()))},
               {"constraints", Json::array()},
               {"loads", Json::array()}};
  const Json constraints = study.value("constraints", Json::array());
  const Json loads = study.value("loads", Json::array());
  if (!constraints.is_array() || !loads.is_array()) {
    throw std::invalid_argument("the constraints and the loads of a study are lists");
  }
  const bool thermal = type == "thermal";
  // Any constraint or load may be suppressed: kept in the study, left out of its check and its solve.
  const auto unsuppressed = [](const Json& item, bool& suppressed) {
    if (!item.is_object() || !item.contains("suppressed")) {
      return item;
    }
    if (!item["suppressed"].is_boolean()) {
      throw std::invalid_argument("the suppressed of a constraint or a load is true or false");
    }
    suppressed = item["suppressed"].get<bool>();
    Json rest = item;
    rest.erase("suppressed");
    return rest;
  };
  for (const Json& given : constraints) {
    bool suppressed = false;
    const Json constraint = unsuppressed(given, suppressed);
    Json item = coupled ? checkedThermalStructuralItem(constraint, true) : thermal ? checkedThermalConstraint(constraint) : checkedConstraint(constraint);
    if (suppressed) {
      item["suppressed"] = true;
    }
    kept["constraints"].push_back(std::move(item));
  }
  if (type == "modal" && !loads.empty()) {
    throw std::invalid_argument("a modal study has no loads");
  }
  for (const Json& given : loads) {
    bool suppressed = false;
    const Json load = unsuppressed(given, suppressed);
    Json item = coupled ? checkedThermalStructuralItem(load, false) : thermal ? checkedThermalLoad(load) : checkedLoad(load);
    if (suppressed) {
      item["suppressed"] = true;
    }
    kept["loads"].push_back(std::move(item));
  }
  if (coupled) {
    // 20 C.
    kept["referenceTemperature"] = study.contains("referenceTemperature") ? temperature(study, "referenceTemperature", "the reference temperature of a study") : Json(293.15);
    const auto conducting = std::ranges::any_of(kept["constraints"], [](const Json& c) { return c["type"] == "temperature" || c["type"] == "convection"; });
    const auto uniform = std::ranges::any_of(kept["loads"], [](const Json& l) { return l["type"] == "bodyTemperature"; });
    if (conducting && uniform) {
      throw std::invalid_argument("a thermalStructural study takes its temperatures from temperatures and convections on faces, or from body temperatures, not both");
    }
  }
  if (type == "modal") {
    kept["modes"] = checkedModes(study.value("modes", Json::object()));
  }
  // `gluing`, `unglued` and `contacts` are read as before `connections` replaced them, and ignored beside it.
  if (study.contains("connections")) {
    kept["connections"] = checkedConnections(study["connections"], type == "linearStatics");
  }
  if (study.contains("gluing")) {
    kept["gluing"] = checkedGluing(study["gluing"]);
  }
  if (study.contains("unglued")) {
    kept["unglued"] = checkedUnglued(study["unglued"]);
  }
  if (study.contains("contacts")) {
    if (type != "linearStatics") {
      throw std::invalid_argument("only a linearStatics study has contacts");
    }
    if (!study["contacts"].is_array()) {
      throw std::invalid_argument("the contacts of a study are a list");
    }
    kept["contacts"] = Json::array();
    for (const Json& contact : study["contacts"]) {
      kept["contacts"].push_back(checkedContact(contact));
    }
  }
  return kept;
}

}  // namespace

Json checkedStudy(const Json& study) {
  try {
    return checkedStudyOf(study);
  } catch (const Json::exception& error) {
    throw std::invalid_argument(std::string("a simulation study is not well formed: ") + error.what());
  }
}

std::optional<double> spanAngleOf(const std::string& name) {
  if (name == "coarse") {
    return (91.0 + 60.0) / 2;
  }
  if (name == "medium") {
    return (75.0 + 24.0) / 2;
  }
  if (name == "fine") {
    return (36.0 + 12.0) / 2;
  }
  return std::nullopt;
}

double bodySize(double studySize, double volume, double area, double diagonal) {
  return volume > 0 && area > 0 ? std::min(studySize, std::max({volume / area, 0.1 * studySize, thinDiagonalFactor * diagonal})) : studySize;
}

double reducedModulus(double e1, double nu1, double e2, double nu2) { return 1 / ((1 - nu1 * nu1) / e1 + (1 - nu2 * nu2) / e2); }

std::optional<double> hertzHalfWidth(double force, double reducedModulus, double k1, double k2, double length) {
  if (!(force > 0) || !(reducedModulus > 0) || !(k1 > 0)) {
    return std::nullopt;
  }
  if (k2 > lineRatio * k1) {
    // a = (3 F R / (4 E*))^(1/3), sphere on a half-space (Wikipedia, Contact mechanics).
    return std::cbrt(3 * force / std::sqrt(k1 * k2) / (4 * reducedModulus));
  }
  if (!(length > 0)) {
    return std::nullopt;
  }
  // Parallel cylinders: p0 = (E* F / (pi L R))^(1/2) and F = pi a L p0 / 2, so a = (4 F R / (pi L E*))^(1/2).
  return std::sqrt(4 * force / k1 / (std::numbers::pi * length * reducedModulus));
}

std::optional<ContactZone> contactZone(const std::array<double, 3>& from, const std::array<double, 3>& to, double halfWidth) {
  if (!(halfWidth > 0)) {
    return std::nullopt;
  }
  ContactZone zone{.from = from, .to = to, .radius = contactZoneFactor * halfWidth, .size = contactSizeFactor * halfWidth};
  const double length = std::hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  const double volume = std::numbers::pi * zone.radius * zone.radius * (length + 4 * zone.radius / 3);
  // A regular tetrahedron of edge h holds h^3 / (6 sqrt 2).
  zone.size = std::max(zone.size, std::cbrt(volume * 6 * std::numbers::sqrt2 / zoneElements));
  return zone;
}

std::vector<std::array<double, 4>> zonePoints(const ContactZone& zone, std::size_t cap) {
  const std::array<double, 3> axis = {zone.to[0] - zone.from[0], zone.to[1] - zone.from[1], zone.to[2] - zone.from[2]};
  const double length2 = axis[0] * axis[0] + axis[1] * axis[1] + axis[2] * axis[2];
  const double r = zone.radius;
  std::array<double, 3> low{};
  std::array<double, 3> high{};
  for (std::size_t i = 0; i < 3; ++i) {
    low[i] = std::min(zone.from[i], zone.to[i]) - r;
    high[i] = std::max(zone.from[i], zone.to[i]) + r;
  }
  const double box = (high[0] - low[0]) * (high[1] - low[1]) * (high[2] - low[2]);
  const double step = std::max(zone.size, std::cbrt(box / static_cast<double>(std::max<std::size_t>(cap, 1))));
  std::array<int, 3> n{};
  for (std::size_t i = 0; i < 3; ++i) {
    n[i] = std::max(1, static_cast<int>(std::ceil((high[i] - low[i]) / step)));
  }
  std::vector<std::array<double, 4>> out;
  for (int i = 0; i <= n[0]; ++i) {
    for (int j = 0; j <= n[1]; ++j) {
      for (int k = 0; k <= n[2]; ++k) {
        const std::array<double, 3> p = {low[0] + (high[0] - low[0]) * i / n[0], low[1] + (high[1] - low[1]) * j / n[1], low[2] + (high[2] - low[2]) * k / n[2]};
        const std::array<double, 3> d = {p[0] - zone.from[0], p[1] - zone.from[1], p[2] - zone.from[2]};
        const double t = length2 > 0 ? std::clamp((d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2]) / length2, 0.0, 1.0) : 0.0;
        if (std::hypot(d[0] - t * axis[0], d[1] - t * axis[1], d[2] - t * axis[2]) <= r && out.size() < cap) {
          out.push_back({p[0], p[1], p[2], zone.size});
        }
      }
    }
  }
  return out;
}

MeshSizing sizingOf(const nlohmann::json& mesh, double size) {
  // The mesher keeps an element under R / curvature on a radius R; its chord spans the angle when
  // R / curvature = 2 R sin(angle / 2). Its grading lets the size grow by h + grading x distance.
  const double angle = spanAngleOf(mesh.value("spanAngle", std::string("coarse"))).value_or(75.5) * std::numbers::pi / 180;
  return {.curvature = 1 / (2 * std::sin(angle / 2)),
          .elementsPerEdge = 1.0,
          .grading = mesh.value("growthRate", defaultGrowthRate) - 1,
          .minSize = minSizeFactor * size};
}

}  // namespace model::simulation
