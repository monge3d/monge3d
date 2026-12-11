// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <array>
#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace model {

// A named value of the part: `name = formula`. The unit says what the value
// measures ("length", "angle" or "none"); it is carried, not checked.
// An expression of a sketch is a dimension of it that carries a name: `owner`
// is the sketch feature and `dimension` the constraint, and the formula is
// the value of that constraint, which is where it lives. An expression of a
// feature parameter has the feature as `owner` and the path of the parameter
// in its parameters as `parameter`; its formula is the parameter's value.
// An expression of the part has neither. `measure`, as JSON text, makes it
// an associative measurement: `{"terms": [{"what", "params", "key"}]}`, the
// sum over its terms of the result `key` (a JSON pointer) of the measure
// request `what`; every replay of the part measures it again.
struct Expression {
  std::string name;
  std::string formula;
  std::string unit = "none";
  std::uint32_t owner = 0;
  std::uint32_t dimension = 0;
  std::string parameter;
  std::string measure;
  // "number", "point" or "vector"; a measured point reads three numbers at its one term's key.
  std::string type = "number";
  bool operator==(const Expression&) const = default;
};

// What a formula's reference to an expression of another part, written
// `"part"::name`, holds: the part found again by its identity, whatever it is
// called later, and the value last read from it. `state` is "upToDate",
// "notLoaded", "missing" (no such expression) or "noValue"; the session sets
// it and `message` says it in plain words. Only the value and its power of
// length (1 for a length, 0 for a plain number) are saved.
struct InterpartReference {
  std::string part;
  std::string identity;
  std::string expression;
  double value = 0.0;
  std::string state = "upToDate";
  std::string message;
  int length = 0;
};

// A value read from another part, with its power of length.
struct ExternalValue {
  double value = 0.0;
  int length = 0;
  bool operator==(const ExternalValue&) const = default;
};

// The table of expressions of a part, evaluated. A formula is made of numbers,
// names of other expressions, + - * / ^, parentheses and the functions sin cos
// tan asin acos atan atan2 sqrt abs min max hypot ceiling floor round exp log
// log10 pi(); angles are in degrees. `if (a > b) x else y` is a whole formula,
// parenthesis or argument. A reference to an expression of another
// part takes its value from `external`, by the name `interpartName` gives it.
// A unit in brackets after a number, a name or a parenthesis, `25[mm]`,
// `(a + 1)[in]`, makes a plain number a length in that unit; inside such a
// parenthesis a plain number added to a length is read in that unit too.
// Lengths come out in millimetres, and a formula without units reads its
// numbers as millimetres. `point(x, y, z)` and `vector(x, y, z)`, components
// as formulas, are whole formulas; `point(1, 2, 3)[in]` is in inches.
class Expressions {
 public:
  Expressions() = default;
  explicit Expressions(std::vector<Expression> table, std::map<std::string, ExternalValue> external = {});

  const std::vector<Expression>& table() const { return table_; }
  // Throws std::runtime_error, in plain words, on a formula that cannot be
  // read or that uses an expression that is missing or has no value.
  double evaluate(const std::string& formula) const;
  // Why a named expression has no value; empty when it has one.
  std::string errorOf(const std::string& name) const;
  double valueOf(const std::string& name) const;
  // The coordinates of a point expression, or the components of a vector expression, by `type`;
  // throws std::runtime_error when the name holds no value of that type.
  std::array<double, 3> tripleOf(const std::string& name, const std::string& type) const;
  bool holdsTriple(const std::string& name) const { return triples_.contains(name); }
  // The power of length of a named value; 0 when it has none.
  int lengthOf(const std::string& name) const;
  bool contains(const std::string& name) const;

  // The names a formula refers to, each once.
  static std::vector<std::string> references(const std::string& formula);
  // The formula with every reference to one name replaced by another.
  static std::string renamed(const std::string& formula, const std::string& from, const std::string& to);
  // A letter followed by letters, digits and underscores, and not the name of a function.
  static bool validName(const std::string& name);
  // Names of expressions are told apart without regard to case.
  static bool sameName(const std::string& a, const std::string& b);
  // `"part"::name`, as a formula writes a reference to an expression of another part.
  static std::string interpartName(const std::string& part, const std::string& expression);
  static bool isInterpart(const std::string& name) { return !name.empty() && name.front() == '"'; }
  // The part and the expression of a name `interpartName` made.
  static std::pair<std::string, std::string> interpartOf(const std::string& name);
  // Millimetres in one mm, cm, m, in or ft; 0 for anything else.
  static double millimetresPer(const std::string& unit);

  // Values the part gives to the parameters a feature leaves out, by key: the sheet metal preferences,
  // "sheetMetal.thickness" and the like. Held here so that a replay compares them with the formulas.
  void setDefaults(std::map<std::string, double> defaults) { defaults_ = std::move(defaults); }
  std::optional<double> defaultOf(const std::string& key) const {
    const auto found = defaults_.find(key);
    return found == defaults_.end() ? std::nullopt : std::optional<double>(found->second);
  }

  bool operator==(const Expressions&) const = default;
  // Whether every expression of `earlier` is here as it was there, with what it came to.
  bool extends(const Expressions& earlier) const;

 private:
  std::vector<Expression> table_;
  std::map<std::string, ExternalValue> external_;
  std::map<std::string, double> values_;
  // The power of length of each value: 1 for a length, 0 for a plain number.
  std::map<std::string, int> lengths_;
  std::map<std::string, std::string> errors_;
  std::map<std::string, std::pair<std::string, std::array<double, 3>>> triples_;
  std::map<std::string, double> defaults_;
};

}  // namespace model
