// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The references in the text of a note, in control strings (2506 help, "Referencing
// expressions and attributes in text"): `<W@title>` and `<W&@title>` a part attribute, `<W@$SH_...>`
// a drawing system attribute, `<Xm.n@name>` and `<XA@name>` an expression. Object attributes
// (`<W!id@...>`, `<WRefN*0@...>`), component prefixes and interpart expressions (`part::name`) are
// not available and read as unknown.

#include <algorithm>
#include <array>
#include <cstddef>
#include <cmath>
#include <cstdio>
#include <string>
#include <utility>
#include <vector>

#include "drawing_annotations.hpp"

namespace model::drawing {

namespace {

// Drawing Attribute dialog, in its order; the projection angle, a symbol, is left out.
constexpr std::array<std::pair<const char*, const char*>, 9> drawingAttributes{{
    {"$SH_SHEET_NUMBER", "Sheet number"},
    {"$SH_NUMBER_OF_SHEETS", "Number of sheets"},
    {"$SH_SHEET_REVISION", "Drawing sheet revision letter"},
    {"$SH_SHEET_SCALE_NUMERATOR", "Numerator of the sheet scale"},
    {"$SH_SHEET_SCALE_DENOMINATOR", "Denominator of the sheet scale"},
    {"$SH_SHEET_SIZE", "Drawing sheet size"},
    {"$SH_SHEET_UNITS", "Drawing sheet unit"},
    {"$SH_PART_NAME", "Part name of drawing sheet"},
    {"$SH_MASTER_PART_NAME", "Part name of master model"},
}};

// No limit is documented on the decimals of `m.n`; beyond 6 a value of the part means nothing more.
constexpr int mostDecimals = 6;

// `value` with `decimals` after the point, of any size: `display::number` refuses coordinates beyond 1e9,
// which a value of the part may well be.
std::string fixed(double value, int decimals) {
  if (!std::isfinite(value)) {
    return "";
  }
  const int size = std::snprintf(nullptr, 0, "%.*f", decimals, value);
  if (size <= 0) {
    return "";
  }
  std::string out(static_cast<std::size_t>(size) + 1, '\0');
  std::snprintf(out.data(), out.size(), "%.*f", decimals, value);
  out.resize(static_cast<std::size_t>(size));
  // A value that rounds to zero is written without its sign.
  if (out.front() == '-' && out.find_first_of("123456789") == std::string::npos) {
    out.erase(0, 1);
  }
  return out;
}

// Up to 6 decimals, the zeros at the end dropped.
std::string plain(double value) {
  std::string out = fixed(value, mostDecimals);
  if (out.find('.') != std::string::npos) {
    out.erase(out.find_last_not_of('0') + 1);
    if (out.back() == '.') {
      out.pop_back();
    }
  }
  return out;
}

std::string valueText(const Json& value) {
  if (value.is_string()) {
    return value.get<std::string>();
  }
  return value.is_number() ? plain(value.get<double>()) : "";
}

std::string titleValue(const Json& sheet, const char* key) {
  const Json values = sheet.value("titleBlock", Json::object()).value("values", Json::object());
  return values.contains(key) ? valueText(values[key]) : "";
}

// `m.n`: at least `m` characters, blanks on the left, `n` decimals; `m` 0 drops the zero before the point.
std::string formatted(double value, int width, int decimals, char point) {
  std::string out = fixed(value, std::min(decimals, mostDecimals));
  if (width == 0) {
    const std::size_t zero = out.find("0.");
    if (zero != std::string::npos && (zero == 0 || out[zero - 1] == '-')) {
      out.erase(zero, 1);
    }
  }
  std::replace(out.begin(), out.end(), '.', point);
  if (static_cast<int>(out.size()) < width) {
    out.insert(0, static_cast<std::size_t>(width) - out.size(), ' ');
  }
  return out;
}

bool digits(const std::string& text) { return !text.empty() && text.size() <= 2 && std::all_of(text.begin(), text.end(), [](char c) { return c >= '0' && c <= '9'; }); }

// What one reference, the text between its angle brackets, reads; nullopt when it is unknown.
std::optional<std::string> readReference(const std::string& inner, std::uint32_t sheet, const TextReferences* references) {
  const std::size_t at = inner.find('@');
  const std::string format = inner.substr(1, at - 1);
  const std::string name = inner.substr(at + 1);
  if (references == nullptr || name.empty()) {
    return std::nullopt;
  }
  if (inner[0] == 'W') {
    if ((!format.empty() && format != "&") || !references->attribute) {
      return std::nullopt;
    }
    return references->attribute(sheet, name);
  }
  if (name.find("::") != std::string::npos || !references->expression) {
    return std::nullopt;
  }
  const std::optional<ExpressionValue> expression = references->expression(name);
  if (!expression) {
    return std::nullopt;
  }
  if (!std::isfinite(expression->value)) {
    return std::nullopt;
  }
  double shown = expression->value;
  if (expression->length == 1 && references->attribute) {
    const std::optional<std::string> units = references->attribute(sheet, "$SH_SHEET_UNITS");
    if (units && *units == "in") {
      shown /= 25.4;
    }
  }
  if (format.empty()) {
    return plain(shown);
  }
  if (format == "A") {
    return name + " = " + expression->formula;
  }
  const std::size_t point = format.find_first_of(".,");
  const std::string width = format.substr(0, point);
  const std::string decimals = point == std::string::npos ? "0" : format.substr(point + 1);
  if (!digits(width) || !digits(decimals)) {
    return std::nullopt;
  }
  return formatted(shown, std::stoi(width), std::stoi(decimals), point == std::string::npos ? '.' : format[point]);
}

}  // namespace

std::string resolvedText(const std::string& text, std::uint32_t sheet, const TextReferences* references, std::vector<std::string>& unknown) {
  std::string out;
  std::size_t from = 0;
  while (from < text.size()) {
    const std::size_t open = text.find('<', from);
    if (open == std::string::npos || open + 1 >= text.size()) {
      break;
    }
    std::size_t close = text.find_first_of("<>\n", open + 1);
    const char kind = text[open + 1];
    if (close != std::string::npos && text[close] == '<' && (kind == 'W' || kind == 'X') && text.find('@', open) < close) {
      // A reference inside a reference, which is not supported either: the whole is unknown.
      int depth = 0;
      std::size_t end = open;
      for (; end < text.size() && text[end] != '\n'; ++end) {
        depth += text[end] == '<' ? 1 : text[end] == '>' ? -1 : 0;
        if (depth == 0) {
          break;
        }
      }
      if (end < text.size() && text[end] == '>') {
        const std::string inner = text.substr(open + 1, end - open - 1);
        out += text.substr(from, open - from) + "[?" + inner + "]";
        unknown.push_back(inner);
        from = end + 1;
        continue;
      }
    }
    const bool reference = close != std::string::npos && text[close] == '>' && (kind == 'W' || kind == 'X') && text.find('@', open) < close;
    if (!reference) {
      // Any other angle bracket is text.
      out += text.substr(from, open + 1 - from);
      from = open + 1;
      continue;
    }
    out += text.substr(from, open - from);
    const std::string inner = text.substr(open + 1, close - open - 1);
    if (const std::optional<std::string> value = readReference(inner, sheet, references)) {
      out += *value;
    } else {
      out += "[?" + inner + "]";
      unknown.push_back(inner);
    }
    from = close + 1;
  }
  if (from < text.size()) {
    out += text.substr(from);
  }
  return out;
}

std::optional<std::string> sheetAttribute(const Json& sheet, const std::string& title) {
  if (title.empty()) {
    return std::nullopt;
  }
  if (title[0] != '$') {
    const Json values = sheet.value("titleBlock", Json::object()).value("values", Json::object());
    if (!values.contains(title)) {
      return std::nullopt;
    }
    return valueText(values[title]);
  }
  if (title == "$SH_SHEET_NUMBER") {
    return std::to_string(sheet.value("index", 1));
  }
  if (title == "$SH_NUMBER_OF_SHEETS" || title == "$SH_NUMBER_OF_PRIMARY_SHEETS") {
    return std::to_string(sheet.value("count", 1));
  }
  if (title == "$SH_SHEET_SCALE_NUMERATOR" || title == "$SH_SHEET_SCALE_DENOMINATOR") {
    std::string scale = titleValue(sheet, "scale");
    std::erase(scale, ' ');
    const std::size_t colon = scale.find(':');
    if (scale.empty()) {
      return std::nullopt;
    }
    // A scale written as one number is that number to 1.
    if (colon == std::string::npos) {
      return title == "$SH_SHEET_SCALE_NUMERATOR" ? scale : "1";
    }
    return title == "$SH_SHEET_SCALE_NUMERATOR" ? scale.substr(0, colon) : scale.substr(colon + 1);
  }
  if (title == "$SH_SHEET_SIZE") {
    return titleValue(sheet, "size");
  }
  if (title == "$SH_SHEET_UNITS") {
    return sheet.value("units", "mm");
  }
  if (title == "$SH_SHEET_REVISION") {
    return titleValue(sheet, "revision");
  }
  if (title == "$SH_SHEET_NAME") {
    return sheet.value("name", "");
  }
  if (title == "$SH_PART_NAME" || title == "$SH_MASTER_PART_NAME") {
    // The name of the master part, whatever title was typed in the title block.
    return sheet.value("partName", titleValue(sheet, "title"));
  }
  return std::nullopt;
}

Json referenceList(const Json& sheet, const std::vector<std::pair<std::string, ExpressionValue>>& expressions) {
  Json attributes = Json::array();
  for (const auto& [title, label] : drawingAttributes) {
    attributes.push_back({{"reference", std::string("<W@") + title + ">"}, {"title", title}, {"label", label}, {"value", sheetAttribute(sheet, title).value_or("")}});
  }
  for (const Json& field : sheet.value("titleBlockFields", Json::object()).value("fields", Json::array())) {
    const std::string key = field.at("key").get<std::string>();
    attributes.push_back({{"reference", "<W@" + key + ">"}, {"title", key}, {"label", field.value("label", key)}, {"value", valueText(field.value("value", Json()))}});
  }
  Json listed = Json::array();
  for (const auto& [name, expression] : expressions) {
    listed.push_back({{"reference", "<X@" + name + ">"}, {"name", name}, {"value", expression.value}, {"formula", expression.formula}});
  }
  return {{"attributes", attributes}, {"expressions", listed}};
}

}  // namespace model::drawing
