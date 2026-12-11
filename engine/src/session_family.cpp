// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "protocol/session.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdlib>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include "kernel/solid.hpp"
#include "protocol/wire.hpp"
#include "assembly.hpp"
#include "session_parts.hpp"
#include "work_paths.hpp"

namespace protocol {

using model::Json;

namespace {

// Member names are unique whatever their case, as the files they name may be.
std::string folded(std::string name) {
  std::transform(name.begin(), name.end(), name.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return name;
}

// The identity a row gives its member: the same at every Create Parts and Update, so that assemblies keep finding it.
std::string memberIdentity(const std::string& templateIdentity, const std::string& name) {
  const std::string key = folded(name);
  return kernel::hashOf(templateIdentity + "#member#" + key) + kernel::hashOf(key + "#member#" + templateIdentity);
}

// What `Document::setFamily` takes as a column: a formula that is a finite plain number.
bool constantFormula(const std::string& formula) {
  const auto first = formula.find_first_not_of(" \t");
  if (first == std::string::npos) {
    return false;
  }
  const std::string text = formula.substr(first, formula.find_last_not_of(" \t") + 1 - first);
  char* end = nullptr;
  const double value = std::strtod(text.c_str(), &end);
  return end == text.c_str() + text.size() && std::isfinite(value);
}

const Json* rowNamed(const Json& family, const std::string& name) {
  if (!family.is_object() || name.empty()) {
    return nullptr;
  }
  for (const Json& row : family["rows"]) {
    if (folded(row.value("name", std::string())) == folded(name)) {
      return &row;
    }
  }
  return nullptr;
}

Json valuesOf(const Json& family, const Json& row) {
  Json values = Json::object();
  for (std::size_t column = 0; column < family["columns"].size(); ++column) {
    values[family["columns"][column].get<std::string>()] = row["values"][column];
  }
  return values;
}

// What a member is built from: the template without its table, what saving adds and what only shows it, and the
// values of its row. The rollback is left out too: a member is built with every feature.
std::string stampOf(const model::Document& source, const Json& row) {
  source.exact();
  Json content = Json::parse(source.save());
  for (const char* key : {"family", "facets", "measures", "picture", "keptViews", "contents", "name", "current", "layers", "namedViews", "sections", "layouts", "selectionSets",
                          "pmi", "visualMaterials", "csysDisplay", "featureVisibility", "wcs", "animations", "lights", "floor", "scene", "analyses", "measurements", "groups", "nextGroup"}) {
    content.erase(key);
  }
  // Feature cells join the stamp only when the table has some, so that members made before stay current.
  const std::string features = row.contains("features") ? row["features"].dump() : std::string();
  return kernel::textKey(content.dump() + valuesOf(source.family(), row).dump() + features);
}

struct Built {
  std::optional<model::Document> document;
  std::string message;
  Json feature;
};

// The template replayed with the values of a row, the template itself untouched.
Built build(const model::Document& source, const Json& row) {
  Built made;
  try {
    // The geometry of a member does not depend on the load state of its template.
    source.exact();
    Json file = Json::parse(source.save());
    file.erase("family");
    file.erase("current");
    model::Document copy = model::Document::load(file.dump());
    const Json& columns = source.family()["columns"];
    for (std::size_t column = 0; column < columns.size(); ++column) {
      const std::string value = row["values"][column].get<std::string>();
      if (!value.empty()) {
        copy.updateExpression(columns[column].get<std::string>(), value, "");
      }
    }
    const Json featureColumns = source.family().value("features", Json::array());
    const Json cells = row.value("features", Json::array());
    for (std::size_t column = 0; column < featureColumns.size() && column < cells.size(); ++column) {
      const std::string cell = cells[column].get<std::string>();
      const auto feature = featureColumns[column].get<std::uint32_t>();
      const auto found = std::find_if(copy.features().begin(), copy.features().end(), [&](const model::Feature& each) { return each.id == feature; });
      if (found == copy.features().end()) {
        made.message = "the feature " + std::to_string(feature) + " of a family column is no longer in the template";
        return made;
      }
      if (!cell.empty() && found->suppressed != (cell == "No")) {
        copy.setSuppressed(feature, cell == "No");
      }
    }
    for (const model::Feature& feature : copy.features()) {
      if (!feature.suppressed && !feature.error.empty()) {
        made.message = (feature.name.empty() ? feature.type + " " + std::to_string(feature.id) : feature.name) + ": " + feature.error;
        made.feature = feature.id;
        return made;
      }
    }
    made.document.emplace(std::move(copy));
  } catch (const std::exception& error) {
    made.message = error.what();
  }
  return made;
}

// The value of a row in a column, the template's own formula standing for an empty cell.
std::string cellOf(const model::Document& source, const Json& row, std::size_t column) {
  std::string value = row["values"][column].get<std::string>();
  if (!value.empty()) {
    return value;
  }
  const std::string name = source.family()["columns"][column].get<std::string>();
  for (const model::Expression& expression : source.expressions()) {
    if (expression.name == name) {
      return expression.formula;
    }
  }
  return value;
}

std::string trimmed(const std::string& text) {
  const auto first = text.find_first_not_of(" \t");
  return first == std::string::npos ? std::string() : text.substr(first, text.find_last_not_of(" \t") + 1 - first);
}

std::optional<double> numberOf(const std::string& text) {
  const std::string plain = trimmed(text);
  char* end = nullptr;
  const double value = std::strtod(plain.c_str(), &end);
  if (plain.empty() || end != plain.c_str() + plain.size() || !std::isfinite(value)) {
    return std::nullopt;
  }
  return value;
}

std::vector<std::string> splitOn(const std::string& text, const std::string& separator) {
  std::vector<std::string> parts;
  std::size_t from = 0;
  for (std::size_t at = text.find(separator); at != std::string::npos; at = text.find(separator, from)) {
    parts.push_back(text.substr(from, at - from));
    from = at + separator.size();
  }
  parts.push_back(text.substr(from));
  return parts;
}

// A criterion of Choose Family Member, kept on the component: a value, or comparisons joined by `&&` and `||`
// (`&&` binding first), each an operator and a formula of the assembly, the column's name allowed before the
// operator; wrapped in `Largest(...)` or `Smallest(...)` it keeps the member of the largest or smallest value.
struct Criterion {
  struct Term {
    std::string op;
    std::string operand;
    std::optional<double> value;
  };
  std::vector<std::vector<Term>> any;
  int extreme = 0;
};

Criterion parsedCriterion(const std::string& column, const std::string& text, const model::Document* assembly) {
  Criterion criterion;
  std::string body = trimmed(text);
  for (const auto& [word, sign] : {std::pair<std::string, int>{"largest(", 1}, {"smallest(", -1}}) {
    if (folded(body).starts_with(word) && body.ends_with(")")) {
      criterion.extreme = sign;
      body = trimmed(body.substr(word.size(), body.size() - word.size() - 1));
    }
  }
  for (const std::string& alternative : splitOn(body, "||")) {
    std::vector<Criterion::Term> all;
    for (std::string term : splitOn(alternative, "&&")) {
      term = trimmed(term);
      if (folded(term).starts_with(folded(column))) {
        const std::string rest = trimmed(term.substr(column.size()));
        if (!rest.empty() && std::string("<>=!").find(rest[0]) != std::string::npos) {
          term = rest;
        }
      }
      if (term.empty()) {
        continue;
      }
      Criterion::Term made{"=", "", std::nullopt};
      for (const std::string op : {"<=", ">=", "==", "!=", "<", ">", "="}) {
        if (term.starts_with(op)) {
          made.op = op == "==" ? "=" : op;
          term = trimmed(term.substr(op.size()));
          break;
        }
      }
      if (term.empty()) {
        throw std::invalid_argument(made.op + " needs a value");
      }
      const bool comparison = made.op != "=" && made.op != "!=";
      made.operand = term;
      made.value = numberOf(term);
      if (!made.value && assembly != nullptr) {
        try {
          const double value = assembly->evaluate(term);
          made.value = std::isfinite(value) ? std::optional<double>(value) : std::nullopt;
        } catch (const std::exception&) {
          made.value = std::nullopt;
        }
      }
      if (!made.value && comparison) {
        throw std::invalid_argument(term + " is not a number nor an expression of the assembly");
      }
      all.push_back(std::move(made));
    }
    if (!all.empty()) {
      criterion.any.push_back(std::move(all));
    }
  }
  return criterion;
}

bool holds(const Criterion& criterion, const std::string& cell) {
  const std::optional<double> value = numberOf(cell);
  const auto test = [&](const Criterion::Term& term) {
    if (!value || !term.value) {
      const bool same = trimmed(cell) == term.operand;
      return term.op == "=" ? same : term.op == "!=" && !same;
    }
    const double tolerance = 1e-9 * std::max(1.0, std::abs(*term.value));
    const double difference = *value - *term.value;
    if (term.op == "=") return std::abs(difference) <= tolerance;
    if (term.op == "!=") return std::abs(difference) > tolerance;
    if (term.op == "<") return difference < -tolerance;
    if (term.op == "<=") return difference <= tolerance;
    if (term.op == ">") return difference > tolerance;
    return difference >= -tolerance;
  };
  return criterion.any.empty() ||
         std::any_of(criterion.any.begin(), criterion.any.end(), [&](const std::vector<Criterion::Term>& all) { return std::all_of(all.begin(), all.end(), test); });
}

// The members a set of criteria leaves, and the one they choose: the only one left, or the largest or smallest
// in the column a criterion names so. A criterion that cannot be read is said by its column, and nothing matches.
Json matchedMembers(const model::Document& source, const Json& criteria, const model::Document* assembly) {
  const Json& family = source.family();
  const Json& columns = family["columns"];
  if (!criteria.is_null() && !criteria.is_object()) {
    throw ProtocolError("criteria gives a criterion by column");
  }
  std::vector<std::pair<std::size_t, Criterion>> parsed;
  Json problems = Json::object();
  const Json given = criteria.is_object() ? criteria : Json::object();
  for (const auto& [column, text] : given.items()) {
    const auto at = std::find(columns.begin(), columns.end(), Json(column));
    if (!text.is_string()) {
      throw ProtocolError("criteria: the criterion of " + column + " is a text");
    }
    if (at == columns.end()) {
      problems[column] = "the family has no column " + column;
      continue;
    }
    try {
      parsed.emplace_back(static_cast<std::size_t>(at - columns.begin()), parsedCriterion(column, text.get<std::string>(), assembly));
    } catch (const std::exception& error) {
      problems[column] = error.what();
    }
  }
  Json matching = Json::array();
  std::vector<const Json*> rows;
  if (problems.empty()) {
    for (const Json& row : family["rows"]) {
      if (!row.value("name", std::string()).empty() &&
          std::all_of(parsed.begin(), parsed.end(), [&](const auto& each) { return holds(each.second, cellOf(source, row, each.first)); })) {
        matching.push_back(row["name"]);
        rows.push_back(&row);
      }
    }
  }
  for (const auto& [column, criterion] : parsed) {
    if (criterion.extreme == 0) {
      continue;
    }
    std::optional<double> best;
    std::vector<const Json*> kept;
    for (const Json* row : rows) {
      const std::optional<double> value = numberOf(cellOf(source, *row, column));
      if (value && (!best || (*value - *best) * criterion.extreme > 1e-9)) {
        best = value;
        kept = {row};
      } else if (value && std::abs(*value - *best) <= 1e-9) {
        kept.push_back(row);
      }
    }
    rows = std::move(kept);
  }
  Json chosen = rows.size() == 1 ? Json(rows.front()->at("name")) : Json();
  return Json{{"matching", std::move(matching)}, {"chosen", std::move(chosen)}, {"problems", std::move(problems)}};
}

}  // namespace

std::optional<std::uint32_t> Session::makeMember(std::uint32_t templateId, const Json& row, std::string& failure) {
  const model::Document& source = documents_.at(templateId);
  const std::string name = row.value("name", std::string());
  const std::string identity = memberIdentity(source.identity(), name);
  const auto known = locations_.find(source.identity());
  const std::string templateFile = known != locations_.end() ? known->second.path : std::string();
  const std::string folder = source.family().value("folder", std::string()).empty() ? paths::folderOf(templateFile) : source.family()["folder"].get<std::string>();
  const std::string file = paths::joined(folder, name + ".mprt");
  if (!paths::valid(file)) {
    failure = "the family save folder cannot hold a file: " + folder;
    return std::nullopt;
  }
  Built made = build(source, row);
  if (!made.document) {
    failure = made.message;
    return std::nullopt;
  }
  model::Document member = std::move(*made.document);
  member.setIdentity(identity);
  member.setName(name, false);
  member.setMember({{"template", source.identity()},
                    {"templateName", source.name()},
                    {"templateFile", templateFile},
                    {"row", name},
                    {"description", row.value("description", std::string())},
                    {"values", valuesOf(source.family(), row)},
                    {"stamp", stampOf(source, row)}});
  std::uint32_t id = 0;
  for (const auto& [open, document] : documents_) {
    id = document.identity() == identity ? open : id;
  }
  if (id != 0) {
    documents_.erase(id);
    documents_.emplace(id, std::move(member));
    views_.erase(id);
    touched(id);
  } else {
    id = nextDocument_++;
    documents_.emplace(id, std::move(member));
    revisions_[id] = ++clock_;
  }
  closedMembers_.erase(identity);
  memberKept_.erase(id);
  Location& place = locations_[identity];
  place.path = file;
  place.member = {{"template", source.identity()}, {"templateName", source.name()}, {"templateFile", templateFile}, {"row", name}};
  return id;
}

Json Session::awaitedTemplates() const {
  const SessionParts parts(*this);
  std::map<std::string, Json> wanted;
  for (const Json& waiting : unresolvedParts()) {
    const auto known = locations_.find(waiting["part"].get<std::string>());
    if (known == locations_.end() || !known->second.member.is_object()) {
      continue;
    }
    const Json& member = known->second.member;
    const std::string source = member.value("template", std::string());
    if (source.empty() || parts.find(source) != nullptr) {
      continue;
    }
    Json& entry = wanted[source];
    if (entry.is_null()) {
      const std::string file = member.value("templateFile", std::string());
      entry = {{"part", source}, {"name", member.value("templateName", std::string())}, {"file", file.empty() ? Json() : Json(file)}, {"members", Json::array()}};
    }
    entry["members"].push_back(waiting["part"]);
  }
  Json list = Json::array();
  for (auto& [identity, entry] : wanted) {
    list.push_back(std::move(entry));
  }
  return list;
}

Json Session::regenerateMembers(const std::set<std::string>& wanted, std::vector<std::uint32_t>& loaded) {
  Json regenerated = Json::array();
  for (const Json& waiting : unresolvedParts()) {
    const std::string part = waiting["part"].get<std::string>();
    const auto known = locations_.find(part);
    if (!wanted.contains(part) || carried_.contains(part) || closedMembers_.contains(part) || known == locations_.end() || !known->second.member.is_object()) {
      continue;
    }
    const Json member = known->second.member;
    const std::string source = member.value("template", std::string());
    std::uint32_t templateId = 0;
    for (const auto& [id, document] : documents_) {
      templateId = document.identity() == source ? id : templateId;
    }
    if (templateId == 0) {
      templateId = libraryTemplate(source);
    }
    if (templateId == 0) {
      continue;
    }
    const std::string name = member.value("row", std::string());
    Json entry = {{"part", part}, {"name", name}, {"doc", nullptr}, {"message", ""}};
    const Json* row = rowNamed(documents_.at(templateId).family(), name);
    if (row == nullptr || memberIdentity(source, name) != part) {
      entry["message"] = "the template " + documents_.at(templateId).name() + " has no row " + name + " any more";
      regenerated.push_back(std::move(entry));
      continue;
    }
    // Made again where the assemblies last found it, not where the family would put a new one.
    const std::string where = known->second.path;
    std::string failure;
    if (const std::optional<std::uint32_t> made = makeMember(templateId, *row, failure)) {
      if (!where.empty()) {
        locations_[part].path = where;
      }
      loaded.push_back(*made);
      entry["doc"] = *made;
    } else {
      entry["message"] = failure;
    }
    regenerated.push_back(std::move(entry));
  }
  return regenerated;
}

Json Session::familyOfAssembly(std::uint32_t id, bool update) {
  const auto openId = [&](const std::string& identity) {
    std::uint32_t found = 0;
    for (const auto& [open, document] : documents_) {
      found = document.identity() == identity ? open : found;
    }
    return found;
  };
  const auto stale = [&](std::uint32_t templateId, std::uint32_t member, const Json& row) {
    return documents_.at(member).member().value("stamp", std::string()) != stampOf(documents_.at(templateId), row);
  };
  const Json assembly = documents_.at(id).assembly();
  Json components = Json::array();
  for (const Json& component : assembly.is_object() ? assembly.value("components", Json::array()) : Json::array()) {
    // The copies of a pattern or a mirror follow their seed.
    if (assembly::patterned(component)) {
      continue;
    }
    const std::string part = component.at("part").get<std::string>();
    const std::uint32_t memberId = openId(part);
    Json member = memberId != 0 ? documents_.at(memberId).member() : Json();
    if (const auto known = locations_.find(part); !member.is_object() && known != locations_.end()) {
      member = known->second.member;
    }
    if (!member.is_object() || (memberId != 0 && !documents_.at(memberId).member().is_object())) {
      continue;
    }
    const std::string source = member.value("template", std::string());
    const std::string name = member.value("row", std::string());
    std::uint32_t templateId = openId(source);
    templateId = templateId != 0 && documents_.at(templateId).family().is_object() ? templateId : 0;
    Json entry = {{"component", component["id"]},
                  {"name", component.value("name", name)},
                  {"member", name},
                  {"part", part},
                  {"doc", memberId != 0 ? Json(memberId) : Json()},
                  {"template", source},
                  {"templateName", member.value("templateName", std::string())},
                  {"templateDoc", templateId != 0 ? Json(templateId) : Json()},
                  {"criteria", component.value("criteria", Json::object())},
                  {"chosen", nullptr},
                  {"holds", nullptr},
                  {"message", ""}};
    const Json* row = templateId != 0 ? rowNamed(documents_.at(templateId).family(), name) : nullptr;
    if (memberId == 0) {
      entry["state"] = "missing";
    } else if (templateId == 0) {
      entry["state"] = "unknown";
    } else if (row == nullptr) {
      entry["state"] = "orphan";
    } else {
      entry["state"] = stale(templateId, memberId, *row) ? "stale" : "current";
    }
    if (templateId != 0 && !entry["criteria"].empty()) {
      const Json matched = matchedMembers(documents_.at(templateId), entry["criteria"], &documents_.at(id));
      if (!matched["problems"].empty()) {
        entry["message"] = matched["problems"].begin().key() + ": " + matched["problems"].begin()->get<std::string>();
        entry["holds"] = false;
      } else {
        entry["chosen"] = matched["chosen"];
        entry["holds"] = matched["chosen"].is_string() && folded(matched["chosen"].get<std::string>()) == folded(name);
        if (!matched["chosen"].is_string()) {
          entry["message"] = matched["matching"].empty() ? "no member meets the criteria" : "the criteria leave " + std::to_string(matched["matching"].size()) + " members";
        }
      }
    }
    entry["update"] = entry["state"] == "stale" || (entry["holds"] == false && entry["chosen"].is_string());
    components.push_back(std::move(entry));
  }
  if (!update) {
    return Json{{"components", std::move(components)}};
  }
  // Part Family Update: the stale members made again, then each component whose criteria choose another member
  // replaced by it, made when it is not open and current; the replacement keeps the constraints.
  std::vector<std::uint32_t> made;
  std::set<std::string> remade;
  Json regenerated = Json::array();
  Json replaced = Json::array();
  Json problems = Json::array();
  const auto remake = [&](std::uint32_t templateId, const Json& row) -> std::uint32_t {
    std::string failure;
    // Made again where the assembly found it, not where the family would put a new one.
    const std::string part = memberIdentity(documents_.at(templateId).identity(), row["name"].get<std::string>());
    const auto known = locations_.find(part);
    const std::string where = known != locations_.end() ? known->second.path : std::string();
    if (const std::optional<std::uint32_t> member = makeMember(templateId, row, failure)) {
      if (!where.empty()) {
        locations_[part].path = where;
      }
      made.push_back(*member);
      return *member;
    }
    problems.push_back(row["name"].get<std::string>() + ": " + failure);
    return 0;
  };
  for (const Json& entry : components) {
    if (entry["state"] == "stale" && remade.insert(entry["part"].get<std::string>()).second) {
      const auto templateId = entry["templateDoc"].get<std::uint32_t>();
      if (remake(templateId, *rowNamed(documents_.at(templateId).family(), entry["member"].get<std::string>())) != 0) {
        regenerated.push_back(entry["member"]);
      }
    }
  }
  for (const Json& entry : components) {
    if (entry["holds"] != false || !entry["chosen"].is_string()) {
      continue;
    }
    const auto templateId = entry["templateDoc"].get<std::uint32_t>();
    const Json& row = *rowNamed(documents_.at(templateId).family(), entry["chosen"].get<std::string>());
    std::uint32_t chosen = openId(memberIdentity(entry["template"].get<std::string>(), row["name"].get<std::string>()));
    if (chosen == 0 || stale(templateId, chosen, row)) {
      chosen = remake(templateId, row);
    }
    if (chosen == 0) {
      continue;
    }
    try {
      call("component.replace", {{"doc", id}, {"components", Json::array({entry["component"]})}, {"part", chosen}, {"criteria", entry["criteria"]}});
      replaced.push_back({{"component", entry["component"]}, {"name", entry["name"]}, {"from", entry["member"]}, {"to", row["name"]}, {"criteria", entry["criteria"]}});
    } catch (const std::exception& error) {
      problems.push_back(entry["name"].get<std::string>() + ": " + error.what());
    }
  }
  refreshFacets(made);
  Json files = Json::array();
  for (const std::uint32_t member : std::set<std::uint32_t>(made.begin(), made.end())) {
    const model::Document& document = documents_.at(member);
    files.push_back({{"part", document.identity()}, {"doc", member}, {"name", document.name()}, {"file", locations_[document.identity()].path},
                     {"content", savedContent(document, false)}});
  }
  return Json{{"components", std::move(components)}, {"regenerated", std::move(regenerated)}, {"replaced", std::move(replaced)}, {"problems", std::move(problems)}, {"files", std::move(files)}};
}

std::optional<Json> Session::callFamily(const std::string& method, const Json& params) {
  if (!method.starts_with("family.")) {
    return std::nullopt;
  }
  const auto id = params.at("doc").get<std::uint32_t>();
  model::Document& source = document(id);
  if (method == "family.columns") {
    Json columns = Json::array();
    for (const model::Expression& expression : source.expressions()) {
      if (constantFormula(expression.formula)) {
        columns.push_back({{"name", expression.name}, {"formula", expression.formula}, {"unit", expression.unit}});
      }
    }
    Json features = Json::array();
    for (const model::Feature& feature : source.features()) {
      features.push_back({{"id", feature.id}, {"type", feature.type}, {"name", feature.name}, {"suppressed", feature.suppressed}});
    }
    return Json{{"columns", std::move(columns)}, {"features", std::move(features)}};
  }
  if (method == "family.report" || method == "family.updateAssembly") {
    return familyOfAssembly(id, method == "family.updateAssembly");
  }
  if (method == "family.discard") {
    // Close Without Saving of a member's edits: the member as it was before them.
    const auto kept = memberKept_.find(id);
    if (!editedMember(id)) {
      throw ProtocolError(source.name() + " is not a member of a family with changes");
    }
    if (kept->second.content.empty()) {
      throw ProtocolError(source.name() + " came back with its changes from a recovered session: close it to discard them");
    }
    model::Document restored = model::Document::load(kept->second.content);
    const bool wasSaved = kept->second.saved;
    memberKept_.erase(kept);
    documents_.erase(id);
    documents_.emplace(id, std::move(restored));
    views_.erase(id);
    touched(id);
    if (wasSaved) {
      savedAt_[id] = revisions_[id];
    }
    refreshFacets({id});
    refresh(documents_.at(id).identity());
    return Json{{"doc", id}};
  }
  if (method == "family.independent") {
    // Save As of a member: a copy of it under a new identity and name, an ordinary part that no family regenerates.
    if (!source.member().is_object()) {
      throw ProtocolError(source.name() + " is not a member of a family");
    }
    const std::string name = trimmed(params.at("name").get<std::string>());
    if (name.empty()) {
      throw ProtocolError("the independent part needs a name");
    }
    model::Document copy = model::Document::load(source.save());
    copy.setMember(Json());
    copy.setIdentity(model::Document::freshIdentity());
    copy.setName(name, false);
    const std::string identity = copy.identity();
    const std::uint32_t made = nextDocument_++;
    documents_.emplace(made, std::move(copy));
    revisions_[made] = ++clock_;
    refreshFacets({made});
    return Json{{"doc", made}, {"part", identity}};
  }
  if (method == "family.match") {
    if (!source.family().is_object()) {
      throw ProtocolError(source.name() + " has no family table: make one with Part Families");
    }
    const model::Document* assembly = params.contains("assembly") && !params["assembly"].is_null() ? &document(params["assembly"].get<std::uint32_t>()) : nullptr;
    return matchedMembers(source, params.value("criteria", Json::object()), assembly);
  }
  if (method == "family.set") {
    if (source.setFamily(params.at("family"))) {
      touched(id);
    }
    return Json::object();
  }
  const Json family = source.family();
  if (!family.is_object()) {
    throw ProtocolError(source.name() + " has no family table: make one with Part Families");
  }
  // The rows named by `rows`, else every row that names a member.
  std::vector<Json> chosen;
  if (params.contains("rows")) {
    if (!params["rows"].is_array()) {
      throw ProtocolError("rows lists the names of members");
    }
    for (const Json& name : params["rows"]) {
      const Json* row = name.is_string() ? rowNamed(family, name.get<std::string>()) : nullptr;
      if (row == nullptr) {
        throw ProtocolError("the family has no member named " + (name.is_string() ? name.get<std::string>() : name.dump()));
      }
      chosen.push_back(*row);
    }
  } else {
    for (const Json& row : family["rows"]) {
      if (!row.value("name", std::string()).empty()) {
        chosen.push_back(row);
      }
    }
  }
  if (method == "family.members") {
    Json rows = Json::array();
    for (const Json& row : chosen) {
      Json entry = row;
      entry["part"] = memberIdentity(source.identity(), row["name"].get<std::string>());
      entry["doc"] = nullptr;
      for (const auto& [open, document] : documents_) {
        if (document.identity() == entry["part"].get<std::string>()) {
          entry["doc"] = open;
          entry["current"] = document.member().is_object() && document.member().value("stamp", std::string()) == stampOf(source, row);
        }
      }
      rows.push_back(std::move(entry));
    }
    return Json{{"columns", family["columns"]}, {"features", family.value("features", Json::array())}, {"rows", std::move(rows)}};
  }
  if (method == "family.verify") {
    Json rows = Json::array();
    for (const Json& row : chosen) {
      Built made = build(source, row);
      rows.push_back({{"name", row["name"]}, {"valid", made.document.has_value()}, {"message", made.message}, {"feature", made.feature}});
    }
    return Json{{"rows", std::move(rows)}};
  }
  // What Create Parts and Update give: each member made, with the file to write.
  Json members = Json::array();
  std::vector<std::uint32_t> made;
  const auto makeRow = [&](const Json& row) {
    std::string failure;
    const std::optional<std::uint32_t> member = makeMember(id, row, failure);
    if (!member) {
      members.push_back({{"name", row["name"]}, {"valid", false}, {"message", failure}});
      return;
    }
    made.push_back(*member);
    members.push_back({{"name", row["name"]}, {"valid", true}, {"doc", *member}, {"part", documents_.at(*member).identity()},
                       {"file", locations_[documents_.at(*member).identity()].path}});
  };
  const auto files = [&] {
    refreshFacets(made);
    Json written = Json::array();
    for (const std::uint32_t member : made) {
      const model::Document& document = documents_.at(member);
      written.push_back({{"part", document.identity()}, {"doc", member}, {"name", document.name()}, {"file", locations_[document.identity()].path},
                         {"content", savedContent(document, false)}});
    }
    return written;
  };
  if (method == "family.create") {
    for (const Json& row : chosen) {
      makeRow(row);
    }
    return Json{{"members", std::move(members)}, {"files", files()}};
  }
  if (method == "family.update") {
    // The open members of this template; with `rows`, those rows whatever their state, made when not open.
    const bool forced = params.contains("rows");
    std::set<std::string> forcedNames;
    for (const Json& row : chosen) {
      forcedNames.insert(row["name"].get<std::string>());
    }
    std::vector<std::pair<std::uint32_t, std::string>> open;
    for (const auto& [member, document] : documents_) {
      if (document.member().is_object() && document.member().value("template", std::string()) == source.identity()) {
        open.emplace_back(member, document.member().value("row", std::string()));
      }
    }
    Json current = Json::array();
    Json orphans = Json::array();
    std::set<std::string> seen;
    for (const auto& [member, name] : open) {
      seen.insert(name);
      const Json* row = rowNamed(family, name);
      if (row == nullptr) {
        orphans.push_back(name);
        continue;
      }
      const bool stale = documents_.at(member).member().value("stamp", std::string()) != stampOf(source, *row);
      if ((forced && forcedNames.contains(name)) || (!forced && stale)) {
        makeRow(*row);
      } else {
        current.push_back(name);
      }
    }
    for (const Json& row : forced ? chosen : std::vector<Json>{}) {
      if (!seen.contains(row["name"].get<std::string>())) {
        makeRow(row);
      }
    }
    return Json{{"members", std::move(members)}, {"current", std::move(current)}, {"orphans", std::move(orphans)}, {"files", files()}};
  }
  throw ProtocolError("unknown method " + method);
}

}  // namespace protocol
