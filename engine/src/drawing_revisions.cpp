// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The revision table of a drawing: a row per revision, its letter given by the
// engine, stacked above the title block, whose Revision field follows it.

#include <algorithm>
#include <array>
#include <optional>
#include <set>
#include <utility>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <vector>

#include "drawing_holes.hpp"
#include "drawing_lists.hpp"

namespace model::drawing {

namespace {

using Point = std::array<double, 2>;

constexpr std::size_t mostRevisions = 100;
// ISO 128-40 leaves out I, O and Q of labels, which read as figures.
const std::string revisionLetters = "ABCDEFGHJKLMNPRSTUVWXYZ";

std::size_t codePoints(const std::string& utf8) {
  return static_cast<std::size_t>(std::count_if(utf8.begin(), utf8.end(), [](char c) { return (static_cast<unsigned char>(c) & 0xc0U) != 0x80U; }));
}

std::string cellFrom(const Json& value, const char* what, std::size_t longest) {
  if (!value.is_string() || codePoints(value.get<std::string>()) > longest) {
    throw std::invalid_argument(std::string(what) + " of a revision is a text of at most " + std::to_string(longest) + " characters");
  }
  const auto& text = value.get_ref<const std::string&>();
  if (std::any_of(text.begin(), text.end(), [](char c) { return static_cast<unsigned char>(c) < 0x20 || c == 0x7f; })) {
    throw std::invalid_argument(std::string(what) + " of a revision is one line without control characters");
  }
  return text;
}

Json revisionFrom(const Json& value) {
  if (!value.is_object()) {
    throw std::invalid_argument("a revision is {rev, description, date, approved}");
  }
  for (const auto& [key, field] : value.items()) {
    if (key != "rev" && key != "description" && key != "date" && key != "approved") {
      throw std::invalid_argument("a revision has no " + key);
    }
  }
  Json out = {{"rev", cellFrom(value.value("rev", Json("")), "the letter", 8)},
              {"description", cellFrom(value.value("description", Json("")), "the description", 128)},
              {"date", cellFrom(value.value("date", Json("")), "the date", 16)},
              {"approved", cellFrom(value.value("approved", Json("")), "who approved", 32)}};
  if (out["rev"].get<std::string>().empty()) {
    throw std::invalid_argument("a revision has its letter");
  }
  return out;
}

Json revisionsFrom(const Json& value) {
  if (!value.is_array() || value.size() > mostRevisions) {
    throw std::invalid_argument("the revisions of a table are a list of up to 100");
  }
  Json out = Json::array();
  std::set<std::string> letters;
  for (const Json& one : value) {
    out.push_back(revisionFrom(one));
    if (!letters.insert(out.back()["rev"].get<std::string>()).second) {
      throw std::invalid_argument("the revision " + out.back()["rev"].get<std::string>() + " is in the table twice");
    }
  }
  return out;
}

// Where a revision stands in the sequence nextRevision counts, letters after numbers; none for a letter outside it.
std::optional<std::pair<std::size_t, std::string>> rankOf(const std::string& rev) {
  if (!rev.empty() && rev.size() < 9 && std::all_of(rev.begin(), rev.end(), [](char c) { return c >= '0' && c <= '9'; })) {
    return std::pair<std::size_t, std::string>{0, std::string(9 - rev.size(), '0') + rev};
  }
  if (!rev.empty() && std::all_of(rev.begin(), rev.end(), [](char c) { return revisionLetters.find(c) != std::string::npos; })) {
    std::string key;
    for (const char c : rev) {
      key.push_back(static_cast<char>('a' + revisionLetters.find(c)));
    }
    return std::pair<std::size_t, std::string>{rev.size(), key};
  }
  return std::nullopt;
}

// The revision Add Revision counts on from: the highest of the table in that sequence.
std::string highestRevision(const Json& rows) {
  std::optional<std::pair<std::size_t, std::string>> best;
  std::string out;
  for (const Json& row : rows) {
    const std::string rev = row.at("rev").get<std::string>();
    const auto rank = rankOf(rev);
    if (rank && (!best || *rank > *best)) {
      best = rank;
      out = rev;
    }
  }
  return out;
}

const char* revisionHeader(int column, const std::string& language) {
  static const std::array<const char*, 4> english{"REV", "DESCRIPTION", "DATE", "APPROVED"};
  static const std::array<const char*, 4> french{"IND.", "MODIFICATION", "DATE", "APPROUVÉ"};
  return language == "fr" ? french.at(column) : english.at(column);
}

const Json* tableOf(const Json& drawing, const char* kind) {
  if (drawing.contains("annotations")) {
    for (const Json& one : drawing["annotations"]) {
      if (one.at("kind") == kind) {
        return &one;
      }
    }
  }
  return nullptr;
}

}  // namespace

std::string nextRevision(const std::string& last) {
  if (last.empty()) {
    return "A";
  }
  if (std::all_of(last.begin(), last.end(), [](char c) { return c >= '0' && c <= '9'; }) && last.size() < 9) {
    return std::to_string(std::stoul(last) + 1);
  }
  if (!std::all_of(last.begin(), last.end(), [](char c) { return revisionLetters.find(c) != std::string::npos; })) {
    return "A";
  }
  // Counted as a spreadsheet counts its columns, in the letters kept: Z, AA, AB...
  std::string next = last;
  for (std::size_t i = next.size(); i-- > 0;) {
    const std::size_t at = revisionLetters.find(next[i]);
    if (at + 1 < revisionLetters.size()) {
      next[i] = revisionLetters[at + 1];
      return next;
    }
    next[i] = revisionLetters.front();
  }
  return std::string(1, revisionLetters.front()) + next;
}

std::optional<std::string> latestRevision(const Json& drawing) {
  const Json* table = tableOf(drawing, "revisionTable");
  if (table == nullptr) {
    return std::nullopt;
  }
  const Json& rows = (*table).contains("revisions") ? (*table)["revisions"] : Json::array();
  return rows.empty() ? std::string() : rows.back().at("rev").get<std::string>();
}

Json madeRevisionTable(const Json& drawing, const Json& params, const Json* before) {
  for (const auto& [key, value] : params.items()) {
    const bool known = key == "doc" || key == "origin" || key == "revisions" || key == "addRevision" || (before == nullptr && (key == "kind" || key == "sheet")) ||
                       (before != nullptr && key == "id");
    if (!known) {
      throw std::invalid_argument(std::string("a revisionTable ").append(before != nullptr && (key == "sheet" || key == "kind") ? "keeps its " : "has no ").append(key));
    }
  }
  Json a = before != nullptr ? *before : Json{{"kind", "revisionTable"}, {"revisions", Json::array()}};
  if (before == nullptr) {
    if (tableOf(drawing, "revisionTable") != nullptr) {
      throw std::invalid_argument("the drawing has a revision table already");
    }
    a["sheet"] = holes::idOf(params.contains("sheet") ? params["sheet"] : Json(), "the sheet of a revision table");
    holes::sheetOf(drawing, a["sheet"].get<std::uint32_t>());
  }
  if (params.contains("origin")) {
    if (params["origin"].is_null()) {
      a.erase("origin");
    } else {
      a["origin"] = holes::pointOf(params["origin"], "the origin of a revision table, its lower right corner on the sheet,");
    }
  }
  if (params.contains("revisions")) {
    a["revisions"] = revisionsFrom(params["revisions"]);
  }
  if (params.contains("addRevision")) {
    const Json& given = params["addRevision"];
    if (!given.is_object()) {
      throw std::invalid_argument("addRevision is {description?, approved?}: the letter and date are given by the engine");
    }
    for (const auto& [key, value] : given.items()) {
      if (key != "description" && key != "approved") {
        throw std::invalid_argument("addRevision has no " + key + ": the letter and date are given by the engine");
      }
    }
    Json& rows = a["revisions"];
    if (rows.size() >= mostRevisions) {
      throw std::invalid_argument("a revision table holds up to 100 revisions");
    }
    Json row = given;
    row["rev"] = nextRevision(highestRevision(rows));
    row["date"] = today();
    rows.push_back(revisionFrom(row));
  }
  return a;
}

Json laidRevisionTable(const Json& drawing, const Json& annotation, const Structure* structure) {
  const std::uint32_t sheetId = annotation.at("sheet").get<std::uint32_t>();
  const Json sheet = holes::sheetOf(drawing, sheetId);
  const auto weights = display::weightsOf(sheet.at("width").get<double>(), sheet.at("height").get<double>());
  const std::string language = languageOf(drawing);
  Point corner{};
  if (annotation.contains("origin")) {
    corner = holes::pointOf(annotation["origin"], "the origin of a revision table");
  } else {
    corner = stackedCorner(drawing, sheetId, "revisionTable", structure);
  }
  Grid grid;
  for (int c = 0; c < 4; ++c) {
    grid.header.emplace_back(revisionHeader(c, language));
  }
  grid.least = {15.0, 95.0, 35.0, 35.0};
  grid.left = {false, true, false, false};
  const Json& rows = annotation.contains("revisions") ? annotation["revisions"] : Json::array();
  for (const Json& row : rows) {
    grid.rows.push_back({row.at("rev").get<std::string>(), row.at("description").get<std::string>(), row.at("date").get<std::string>(),
                         row.at("approved").get<std::string>()});
  }
  std::vector<display::Item> items;
  gridItems(items, grid, corner, weights);
  Json laid = {{"kind", "revisionTable"},
               {"sheet", sheetId},
               {"state", "upToDate"},
               {"origin", corner},
               {"placed", annotation.contains("origin")},
               {"columns", grid.header},
               {"revisions", rows}};
  if (annotation.contains("id")) {
    laid["id"] = annotation["id"];
  }
  display::List list;
  list.items = items;
  laid["items"] = display::toJson(list)["items"];
  laid["box"] = holes::boxOf(items);
  return laid;
}

void checkRevisionTable(const Json& drawing, const Json& annotation) {
  for (const auto& [key, value] : annotation.items()) {
    if (key != "id" && key != "kind" && key != "sheet" && key != "origin" && key != "revisions") {
      throw std::invalid_argument("a revision table has no " + key);
    }
  }
  holes::sheetOf(drawing, holes::idOf(annotation.at("sheet"), "the sheet of a revision table"));
  if (annotation.contains("origin")) {
    holes::pointOf(annotation["origin"], "an origin");
  }
  if (revisionsFrom(annotation.at("revisions")) != annotation["revisions"]) {
    throw std::invalid_argument("the revisions of a table are not in their form");
  }
}

}  // namespace model::drawing
