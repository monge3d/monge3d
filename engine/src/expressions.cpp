// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "model/expressions.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <functional>
#include <numbers>
#include <optional>
#include <set>
#include <stdexcept>
#include <utility>

namespace model {

namespace {

constexpr double degree = std::numbers::pi / 180.0;

struct Function {
  const char* name;
  // -1: one argument or more.
  int arity;
  double (*apply)(const std::vector<double>&);
};

double checked(double value, const char* what) {
  if (!std::isfinite(value)) {
    throw std::runtime_error(std::string(what) + " has no value for the number given");
  }
  return value;
}

const std::vector<Function>& functions() {
  static const std::vector<Function> all = {
      {"sin", 1, [](const std::vector<double>& a) { return std::sin(a[0] * degree); }},
      {"cos", 1, [](const std::vector<double>& a) { return std::cos(a[0] * degree); }},
      {"tan", 1, [](const std::vector<double>& a) { return std::tan(a[0] * degree); }},
      {"asin", 1, [](const std::vector<double>& a) { return checked(std::asin(a[0]) / degree, "asin"); }},
      {"acos", 1, [](const std::vector<double>& a) { return checked(std::acos(a[0]) / degree, "acos"); }},
      {"atan", 1, [](const std::vector<double>& a) { return std::atan(a[0]) / degree; }},
      {"atan2", 2, [](const std::vector<double>& a) { return std::atan2(a[0], a[1]) / degree; }},
      {"sqrt", 1, [](const std::vector<double>& a) { return checked(std::sqrt(a[0]), "sqrt"); }},
      {"abs", 1, [](const std::vector<double>& a) { return std::abs(a[0]); }},
      {"min", -1, [](const std::vector<double>& a) { return *std::min_element(a.begin(), a.end()); }},
      {"max", -1, [](const std::vector<double>& a) { return *std::max_element(a.begin(), a.end()); }},
      {"hypot", 2, [](const std::vector<double>& a) { return std::hypot(a[0], a[1]); }},
      {"ceiling", 1, [](const std::vector<double>& a) { return std::ceil(a[0]); }},
      {"floor", 1, [](const std::vector<double>& a) { return std::floor(a[0]); }},
      {"round", 1, [](const std::vector<double>& a) { return std::round(a[0]); }},
      {"exp", 1, [](const std::vector<double>& a) { return checked(std::exp(a[0]), "exp"); }},
      {"log", 1, [](const std::vector<double>& a) { return checked(std::log(a[0]), "log"); }},
      {"log10", 1, [](const std::vector<double>& a) { return checked(std::log10(a[0]), "log10"); }},
      {"pi", 0, [](const std::vector<double>&) { return std::numbers::pi; }},
  };
  return all;
}

const Function* functionNamed(const std::string& name) {
  for (const Function& function : functions()) {
    if (name == function.name) {
      return &function;
    }
  }
  return nullptr;
}

bool startsName(char c) { return std::isalpha(static_cast<unsigned char>(c)) != 0; }
bool continuesName(char c) { return std::isalnum(static_cast<unsigned char>(c)) != 0 || c == '_'; }
bool isKeyword(const std::string& name) { return name == "if" || name == "else"; }

struct Token {
  enum class Kind { Number, Name, Symbol, Unit, End };
  Kind kind = Kind::End;
  std::string text;
  double number = 0.0;
  std::size_t at = 0;
};

std::vector<Token> tokens(const std::string& formula) {
  std::vector<Token> result;
  std::size_t at = 0;
  while (at < formula.size()) {
    const char c = formula[at];
    if (std::isspace(static_cast<unsigned char>(c)) != 0) {
      ++at;
    } else if (std::isdigit(static_cast<unsigned char>(c)) != 0 || c == '.') {
      std::size_t used = 0;
      double number = 0.0;
      try {
        number = std::stod(formula.substr(at), &used);
      } catch (const std::exception&) {
        throw std::runtime_error("\"" + formula + "\" is not a formula: a number is malformed");
      }
      result.push_back({Token::Kind::Number, formula.substr(at, used), number, at});
      at += used;
    } else if (startsName(c)) {
      std::size_t end = at;
      while (end < formula.size() && continuesName(formula[end])) {
        ++end;
      }
      result.push_back({Token::Kind::Name, formula.substr(at, end - at), 0.0, at});
      at = end;
    } else if (c == '"') {
      // `"part"::name` is one name token.
      const std::size_t close = formula.find('"', at + 1);
      if (close == std::string::npos || close == at + 1 || formula.compare(close + 1, 2, "::") != 0 ||
          close + 3 >= formula.size() || !startsName(formula[close + 3])) {
        throw std::runtime_error("\"" + formula + R"(" is not a formula: an expression of another part is written "part"::name)");
      }
      std::size_t end = close + 3;
      while (end < formula.size() && continuesName(formula[end])) {
        ++end;
      }
      result.push_back({Token::Kind::Name, formula.substr(at, end - at), 0.0, at});
      at = end;
    } else if (c == '[') {
      const std::size_t close = formula.find(']', at + 1);
      const std::string unit = close == std::string::npos ? std::string() : formula.substr(at + 1, close - at - 1);
      if (Expressions::millimetresPer(unit) == 0.0) {
        throw std::runtime_error("\"" + formula + "\" is not a formula: a unit is written [mm], [cm], [m], [in] or [ft]");
      }
      result.push_back({Token::Kind::Unit, unit, Expressions::millimetresPer(unit), at});
      at = close + 1;
    } else if (const std::string two = formula.substr(at, 2); two == "==" || two == "!=" || two == "<=" || two == ">=") {
      result.push_back({Token::Kind::Symbol, two, 0.0, at});
      at += 2;
    } else if (std::string("+-*/^(),<>").find(c) != std::string::npos) {
      result.push_back({Token::Kind::Symbol, std::string(1, c), 0.0, at});
      ++at;
    } else {
      throw std::runtime_error("\"" + formula + "\" is not a formula: unexpected character '" + std::string(1, c) + "'");
    }
  }
  result.push_back({Token::Kind::End, "", 0.0, formula.size()});
  return result;
}

bool isCall(const std::vector<Token>& all, std::size_t k) {
  return all[k].kind == Token::Kind::Name && all[k + 1].kind == Token::Kind::Symbol && all[k + 1].text == "(";
}

// A value and the power of length it carries: 1 for a length, 2 for an area, 0 for a plain number.
// Lengths are in millimetres. Where a plain number meets a quantity of power p, by + - min max hypot
// atan2, it is read as that power of `scale_`, the millimetres of the unit a `(...)[unit]` around it
// names, else 1: a formula without units reads as it always did.
// `kind` 1 is a point, its `xyz` in millimetres, and 2 a vector; neither takes part in arithmetic.
struct Quantity {
  double value = 0.0;
  int length = 0;
  int kind = 0;
  std::array<double, 3> xyz{};
};

const char* kindName(int kind) { return kind == 1 ? "point" : kind == 2 ? "vector" : "number"; }

class Parser {
 public:
  Parser(const std::string& formula, std::function<Quantity(const std::string&)> lookup)
      : formula_(formula), tokens_(tokens(formula)), lookup_(std::move(lookup)) {}

  Quantity run() {
    if (tokens_.size() == 1) {
      throw std::runtime_error("the formula is empty");
    }
    const Quantity value = whole();
    if (peek().kind != Token::Kind::End) {
      static const std::set<std::string> units = {"mm", "cm", "m", "in", "ft"};
      const Token& before = tokens_[next_ - 1];
      if (peek().kind == Token::Kind::Name && before.kind == Token::Kind::Number && units.contains(peek().text)) {
        fail("unexpected \"" + peek().text + "\": a unit is written in brackets after the number, " + before.text + "[" + peek().text + "]");
      }
      fail("unexpected \"" + peek().text + "\"");
    }
    return value;
  }

 private:
  const Token& peek() const { return tokens_[next_]; }
  bool takeName(const char* name) {
    if (peek().kind == Token::Kind::Name && peek().text == name) {
      ++next_;
      return true;
    }
    return false;
  }

  // A whole formula, or what a parenthesis or an argument holds: `if (a > b) x else y`, or a sum.
  Quantity whole() {
    if (!takeName("if")) {
      return sum();
    }
    if (!take("(")) {
      fail("the condition of an if is written in parentheses");
    }
    const bool holds = comparison();
    if (!take(")")) {
      fail("a parenthesis is not closed");
    }
    const Quantity first = branch(holds, &Parser::sum);
    if (!takeName("else")) {
      fail("an if needs an else");
    }
    const Quantity second = branch(!holds, &Parser::whole);
    return holds ? first : second;
  }

  // The branch not taken is read, its arithmetic left undone: a condition may guard a division by zero.
  Quantity branch(bool taken, Quantity (Parser::*read)()) {
    const bool outer = skipping_;
    skipping_ = outer || !taken;
    const Quantity value = (this->*read)();
    skipping_ = outer;
    return value;
  }

  bool comparison() {
    Quantity a = plain(sum());
    static constexpr std::array<const char*, 6> all = {"==", "!=", "<=", ">=", "<", ">"};
    const auto found = std::ranges::find_if(all, [&](const char* symbol) { return take(symbol); });
    if (found == all.end()) {
      fail("a condition compares two values with == != < <= > or >=");
    }
    Quantity b = plain(sum());
    alike(a, b);
    const std::string op = *found;
    if (op == "==") {
      return a.value == b.value;
    }
    if (op == "!=") {
      return a.value != b.value;
    }
    if (op == "<=") {
      return a.value <= b.value;
    }
    if (op == ">=") {
      return a.value >= b.value;
    }
    return op == "<" ? a.value < b.value : a.value > b.value;
  }

  bool take(const char* symbol) {
    if (peek().kind == Token::Kind::Symbol && peek().text == symbol) {
      ++next_;
      return true;
    }
    return false;
  }
  [[noreturn]] void fail(const std::string& why) const {
    throw std::runtime_error("\"" + formula_ + "\" is not a formula: " + why);
  }

  const Quantity& plain(const Quantity& value) const {
    if (value.kind != 0) {
      fail(std::string("a ") + kindName(value.kind) + " is not a number");
    }
    return value;
  }

  void alike(Quantity& a, Quantity& b) const {
    if (a.length == 0 && b.length != 0) {
      a = {a.value * std::pow(scale_, b.length), b.length};
    } else if (b.length == 0 && a.length != 0) {
      b = {b.value * std::pow(scale_, a.length), a.length};
    }
  }

  Quantity sum() {
    Quantity value = product();
    while (true) {
      const bool plus = take("+");
      if (!plus && !take("-")) {
        return value;
      }
      Quantity other = product();
      plain(value);
      plain(other);
      alike(value, other);
      value.value += plus ? other.value : -other.value;
    }
  }

  Quantity product() {
    Quantity value = signedValue();
    while (true) {
      if (take("*")) {
        const Quantity factor = plain(signedValue());
        plain(value);
        value = {value.value * factor.value, value.length + factor.length};
      } else if (take("/")) {
        const Quantity divisor = plain(signedValue());
        plain(value);
        if (divisor.value == 0.0 && !skipping_) {
          throw std::runtime_error("\"" + formula_ + "\" divides by zero");
        }
        value = {skipping_ ? 0.0 : value.value / divisor.value, value.length - divisor.length};
      } else {
        return value;
      }
    }
  }

  Quantity signedValue() {
    if (take("-")) {
      const Quantity value = plain(signedValue());
      return {-value.value, value.length};
    }
    if (take("+")) {
      return signedValue();
    }
    const Quantity base = primary();
    if (take("^")) {
      plain(base);
      const Quantity power = plain(signedValue());
      const bool whole = power.length == 0 && power.value == std::round(power.value);
      return {skipping_ ? 0.0 : checked(std::pow(base.value, power.value), "the power"), whole ? base.length * static_cast<int>(power.value) : 0};
    }
    return base;
  }

  // A plain number followed by a unit becomes a length in that unit; a length stays as it is.
  Quantity withUnit(Quantity value) {
    if (peek().kind != Token::Kind::Unit) {
      return value;
    }
    const double millimetres = peek().number;
    plain(value);
    ++next_;
    return value.length == 0 ? Quantity{value.value * millimetres, 1} : value;
  }

  // The unit after the parenthesis that closes the one just taken, or 0.
  double unitAfterParenthesis() const {
    int depth = 1;
    for (std::size_t k = next_; tokens_[k].kind != Token::Kind::End; ++k) {
      if (tokens_[k].kind == Token::Kind::Symbol && (tokens_[k].text == "(" || tokens_[k].text == ")")) {
        depth += tokens_[k].text == "(" ? 1 : -1;
        if (depth == 0) {
          return tokens_[k + 1].kind == Token::Kind::Unit ? tokens_[k + 1].number : 0.0;
        }
      }
    }
    return 0.0;
  }

  Quantity primary() {
    const Token token = peek();
    if (token.kind == Token::Kind::Number) {
      ++next_;
      return withUnit({token.number, 0});
    }
    if (take("(")) {
      const double outer = scale_;
      if (const double unit = unitAfterParenthesis(); unit != 0.0) {
        scale_ = unit;
      }
      const Quantity value = whole();
      scale_ = outer;
      if (!take(")")) {
        fail("a parenthesis is not closed");
      }
      return withUnit(value);
    }
    if (token.kind != Token::Kind::Name) {
      fail(token.kind == Token::Kind::End ? "it ends too soon" : "unexpected \"" + token.text + "\"");
    }
    ++next_;
    if (isKeyword(token.text)) {
      fail("an if inside a larger formula is written in parentheses");
    }
    if (!take("(")) {
      return withUnit(lookup_(token.text));
    }
    if (token.text == "point" || token.text == "vector") {
      return triple(token.text == "point" ? 1 : 2);
    }
    const Function* function = functionNamed(token.text);
    if (function == nullptr) {
      fail("there is no function named " + token.text);
    }
    std::vector<Quantity> arguments;
    if (!take(")")) {
      do {
        arguments.push_back(plain(whole()));
      } while (take(","));
      if (!take(")")) {
        fail("a parenthesis is not closed");
      }
    }
    const bool fits = function->arity < 0 ? !arguments.empty() : arguments.size() == static_cast<std::size_t>(function->arity);
    if (!fits) {
      fail(token.text + " does not take " + std::to_string(arguments.size()) + " argument(s)");
    }
    const std::string& name = token.text;
    const bool keepsLength = name == "abs" || name == "min" || name == "max" || name == "hypot" || name == "ceiling" ||
                             name == "floor" || name == "round";
    if (keepsLength || name == "atan2") {
      const auto measured = std::ranges::find_if(arguments, [](const Quantity& argument) { return argument.length != 0; });
      for (Quantity& argument : arguments) {
        if (measured != arguments.end()) {
          alike(argument, *measured);
        }
      }
    }
    // A length is rounded in the unit around it: whole inches inside `(...)[in]`.
    const bool rounds = name == "ceiling" || name == "floor" || name == "round";
    const double unit = rounds ? std::pow(scale_, arguments.front().length) : 1.0;
    std::vector<double> values;
    values.reserve(arguments.size());
    for (const Quantity& argument : arguments) {
      values.push_back(argument.value / unit);
    }
    int length = 0;
    if (keepsLength) {
      length = arguments.front().length;
    } else if (name == "sqrt" && arguments.front().length % 2 == 0) {
      length = arguments.front().length / 2;
    }
    return withUnit({skipping_ ? 0.0 : function->apply(values) * unit, length});
  }

  // The opening parenthesis is taken. A plain coordinate of a point reads in the unit after the closing one, else in millimetres.
  Quantity triple(int kind) {
    const std::string name = kindName(kind);
    const double outer = scale_;
    const double unit = unitAfterParenthesis();
    if (unit != 0.0 && kind == 2) {
      fail("a vector takes no unit");
    }
    scale_ = unit != 0.0 ? unit : 1.0;
    Quantity made{0.0, 0, kind, {}};
    for (std::size_t k = 0; k < 3; ++k) {
      if (k > 0 && !take(",")) {
        fail(name + " takes three components, x, y and z");
      }
      Quantity component = plain(whole());
      if (kind == 1 && component.length == 0) {
        component.value *= scale_;
      } else if (kind == 1 && component.length != 1) {
        fail("a coordinate of a point is a length");
      }
      made.xyz.at(k) = component.value;
    }
    scale_ = outer;
    if (!take(")")) {
      fail(name + " takes three components, x, y and z");
    }
    if (peek().kind == Token::Kind::Unit) {
      ++next_;
    }
    return made;
  }

  const std::string& formula_;
  std::vector<Token> tokens_;
  std::function<Quantity(const std::string&)> lookup_;
  std::size_t next_ = 0;
  double scale_ = 1.0;
  bool skipping_ = false;
};

}  // namespace

namespace {

std::optional<Quantity> externalFound(const std::map<std::string, ExternalValue>& external, const std::string& name) {
  if (const auto found = external.find(name); found != external.end()) {
    return Quantity{found->second.value, found->second.length};
  }
  const auto [part, expression] = Expressions::interpartOf(name);
  for (const auto& [known, value] : external) {
    const auto [knownPart, knownExpression] = Expressions::interpartOf(known);
    if (knownPart == part && Expressions::sameName(knownExpression, expression)) {
      return Quantity{value.value, value.length};
    }
  }
  return std::nullopt;
}

Quantity externalValue(const std::map<std::string, ExternalValue>& external, const std::string& name) {
  if (const std::optional<Quantity> found = externalFound(external, name)) {
    return *found;
  }
  const auto [part, expression] = Expressions::interpartOf(name);
  throw std::runtime_error("expression " + expression + " of part " + part +
                           " is not linked to this part: an expression of another part is made with Create Interpart Expression");
}

}  // namespace

bool Expressions::extends(const Expressions& earlier) const {
  if (external_ != earlier.external_ || defaults_ != earlier.defaults_) {
    return false;
  }
  std::map<std::string, const Expression*> byName;
  for (const Expression& expression : table_) {
    byName[expression.name] = &expression;
  }
  const auto same = [](const auto& now, const auto& before, const std::string& name) {
    const auto a = now.find(name);
    const auto b = before.find(name);
    return a == now.end() ? b == before.end() : b != before.end() && a->second == b->second;
  };
  return std::all_of(earlier.table_.begin(), earlier.table_.end(), [&](const Expression& e) {
    const auto found = byName.find(e.name);
    return found != byName.end() && *found->second == e && same(values_, earlier.values_, e.name) &&
           same(lengths_, earlier.lengths_, e.name) && same(errors_, earlier.errors_, e.name) && same(triples_, earlier.triples_, e.name);
  });
}

Expressions::Expressions(std::vector<Expression> table, std::map<std::string, ExternalValue> external)
    : table_(std::move(table)), external_(std::move(external)) {
  std::map<std::string, const Expression*> byName;
  for (const Expression& expression : table_) {
    byName[expression.name] = &expression;
  }
  // Depth first, so that an expression is evaluated after those it uses; the
  // path being followed is what reveals a circle.
  std::vector<std::string> path;
  std::function<Quantity(const std::string&)> resolve = [&](const std::string& name) -> Quantity {
    if (const auto known = values_.find(name); known != values_.end()) {
      return {known->second, lengths_[name]};
    }
    if (const auto known = triples_.find(name); known != triples_.end()) {
      return {0.0, 0, known->second.first == "point" ? 1 : 2, known->second.second};
    }
    if (isInterpart(name)) {
      return externalValue(external_, name);
    }
    if (const auto failed = errors_.find(name); failed != errors_.end()) {
      throw std::runtime_error("expression " + name + " has no value");
    }
    const auto found = byName.find(name);
    if (found == byName.end()) {
      throw std::runtime_error("there is no expression named " + name);
    }
    if (const auto again = std::find(path.begin(), path.end(), name); again != path.end()) {
      std::string circle;
      for (auto step = again; step != path.end(); ++step) {
        circle += *step + " -> ";
      }
      throw std::runtime_error("expressions refer to one another in a circle: " + circle + name);
    }
    path.push_back(name);
    try {
      Quantity value = Parser(found->second->formula, resolve).run();
      const std::string& type = found->second->type;
      if (kindName(value.kind) != type) {
        throw std::runtime_error(type == "number" ? name + " is a number, and its formula gives a " + kindName(value.kind)
                                                  : name + " is a " + type + ": its formula is written " + type + "(x, y, z)");
      }
      if (found->second->unit == "length" && value.length == 0) {
        value.length = 1;
      }
      path.pop_back();
      if (value.kind != 0) {
        triples_[name] = {type, value.xyz};
        return value;
      }
      values_[name] = value.value;
      lengths_[name] = value.length;
      return value;
    } catch (const std::runtime_error& error) {
      path.pop_back();
      errors_[name] = error.what();
      throw;
    }
  };
  for (const Expression& expression : table_) {
    try {
      resolve(expression.name);
    } catch (const std::runtime_error& error) {
      errors_.try_emplace(expression.name, error.what());
    }
  }
}

double Expressions::evaluate(const std::string& formula) const {
  const Quantity result = Parser(formula, [&](const std::string& name) -> Quantity {
    if (const auto known = values_.find(name); known != values_.end()) {
      return {known->second, lengths_.at(name)};
    }
    if (const auto known = triples_.find(name); known != triples_.end()) {
      return {0.0, 0, known->second.first == "point" ? 1 : 2, known->second.second};
    }
    if (isInterpart(name)) {
      return externalValue(external_, name);
    }
    if (errors_.contains(name)) {
      throw std::runtime_error("expression " + name + " has no value: " + errors_.at(name));
    }
    throw std::runtime_error("there is no expression named " + name);
  }).run();
  if (result.kind != 0) {
    throw std::runtime_error("\"" + formula + "\" gives a " + kindName(result.kind) + ", not a number");
  }
  return result.value;
}

std::array<double, 3> Expressions::tripleOf(const std::string& name, const std::string& type) const {
  if (const auto found = triples_.find(name); found != triples_.end() && found->second.first == type) {
    return found->second.second;
  }
  if (const auto failed = errors_.find(name); failed != errors_.end()) {
    throw std::runtime_error("expression " + name + " has no value: " + failed->second);
  }
  if (!contains(name)) {
    throw std::runtime_error("there is no expression named " + name);
  }
  throw std::runtime_error("expression " + name + " is not a " + type);
}

double Expressions::millimetresPer(const std::string& unit) {
  static const std::map<std::string, double> units = {{"mm", 1.0}, {"cm", 10.0}, {"m", 1000.0}, {"in", 25.4}, {"ft", 304.8}};
  const auto found = units.find(unit);
  return found == units.end() ? 0.0 : found->second;
}

std::string Expressions::errorOf(const std::string& name) const {
  const auto found = errors_.find(name);
  return found == errors_.end() ? "" : found->second;
}

double Expressions::valueOf(const std::string& name) const {
  const auto found = values_.find(name);
  return found == values_.end() ? 0.0 : found->second;
}

int Expressions::lengthOf(const std::string& name) const {
  if (const auto found = lengths_.find(name); found != lengths_.end()) {
    return found->second;
  }
  if (isInterpart(name)) {
    return externalFound(external_, name).value_or(Quantity{}).length;
  }
  return 0;
}

bool Expressions::contains(const std::string& name) const {
  return std::any_of(table_.begin(), table_.end(), [&](const Expression& e) { return e.name == name; });
}

std::vector<std::string> Expressions::references(const std::string& formula) {
  std::vector<std::string> names;
  std::vector<Token> all;
  try {
    all = tokens(formula);
  } catch (const std::runtime_error&) {
    return names;
  }
  for (std::size_t k = 0; k + 1 < all.size(); ++k) {
    if (all[k].kind == Token::Kind::Name && !isCall(all, k) && !isKeyword(all[k].text) &&
        std::find(names.begin(), names.end(), all[k].text) == names.end()) {
      names.push_back(all[k].text);
    }
  }
  return names;
}

std::string Expressions::renamed(const std::string& formula, const std::string& from, const std::string& to) {
  std::vector<Token> all;
  try {
    all = tokens(formula);
  } catch (const std::runtime_error&) {
    return formula;
  }
  std::string result;
  std::size_t copied = 0;
  for (std::size_t k = 0; k + 1 < all.size(); ++k) {
    if (all[k].kind == Token::Kind::Name && all[k].text == from && !isCall(all, k)) {
      result += formula.substr(copied, all[k].at - copied) + to;
      copied = all[k].at + from.size();
    }
  }
  return result + formula.substr(copied);
}

bool Expressions::validName(const std::string& name) {
  return !name.empty() && startsName(name.front()) && std::all_of(name.begin(), name.end(), continuesName) &&
         functionNamed(name) == nullptr && !isKeyword(name) && name != "point" && name != "vector";
}

bool Expressions::sameName(const std::string& a, const std::string& b) {
  return a.size() == b.size() && std::equal(a.begin(), a.end(), b.begin(), [](char x, char y) {
           return std::tolower(static_cast<unsigned char>(x)) == std::tolower(static_cast<unsigned char>(y));
         });
}

std::string Expressions::interpartName(const std::string& part, const std::string& expression) {
  return "\"" + part + "\"::" + expression;
}

std::pair<std::string, std::string> Expressions::interpartOf(const std::string& name) {
  const std::size_t close = name.find("\"::", 1);
  if (!isInterpart(name) || close == std::string::npos) {
    return {"", name};
  }
  return {name.substr(1, close - 1), name.substr(close + 3)};
}

}  // namespace model
