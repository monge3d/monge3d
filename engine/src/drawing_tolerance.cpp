// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <numbers>
#include <cstdio>
#include <stdexcept>
#include <string>

#include "drawing_annotations.hpp"

namespace model::drawing {

namespace {

using Point = std::array<double, 2>;

// Checked against roymech.org/Useful_Tables/ISO_Tolerances (ISO_Tol_T, ISO_SHAFT_LIM_1) on 2026-11-09.
// ISO 286-1, in micrometres. The size ranges are "above the previous bound, up to and including this one".
constexpr std::array<double, 13> ranges{3, 6, 10, 18, 30, 50, 80, 120, 180, 250, 315, 400, 500};
// The finer ranges the deviations a, b, c, r and s change on.
constexpr std::array<double, 23> fine{3, 6, 10, 18, 30, 40, 50, 65, 80, 100, 120, 140, 160, 180, 200, 225, 250, 280, 315, 355, 400, 450, 500};

// Standard tolerance grades IT1 to IT16.
constexpr std::array<std::array<double, 16>, 13> grades{{
    {0.8, 1.2, 2, 3, 4, 6, 10, 14, 25, 40, 60, 100, 140, 250, 400, 600},
    {1, 1.5, 2.5, 4, 5, 8, 12, 18, 30, 48, 75, 120, 180, 300, 480, 750},
    {1, 1.5, 2.5, 4, 6, 9, 15, 22, 36, 58, 90, 150, 220, 360, 580, 900},
    {1.2, 2, 3, 5, 8, 11, 18, 27, 43, 70, 110, 180, 270, 430, 700, 1100},
    {1.5, 2.5, 4, 6, 9, 13, 21, 33, 52, 84, 130, 210, 330, 520, 840, 1300},
    {1.5, 2.5, 4, 7, 11, 16, 25, 39, 62, 100, 160, 250, 390, 620, 1000, 1600},
    {2, 3, 5, 8, 13, 19, 30, 46, 74, 120, 190, 300, 460, 740, 1200, 1900},
    {2.5, 4, 6, 10, 15, 22, 35, 54, 87, 140, 220, 350, 540, 870, 1400, 2200},
    {3.5, 5, 8, 12, 18, 25, 40, 63, 100, 160, 250, 400, 630, 1000, 1600, 2500},
    {4.5, 7, 10, 14, 20, 29, 46, 72, 115, 185, 290, 460, 720, 1150, 1850, 2900},
    {6, 8, 12, 16, 23, 32, 52, 81, 130, 210, 320, 520, 810, 1300, 2100, 3200},
    {7, 9, 13, 18, 25, 36, 57, 89, 140, 230, 360, 570, 890, 1400, 2300, 3600},
    {8, 10, 15, 20, 27, 40, 63, 97, 155, 250, 400, 630, 970, 1550, 2500, 4000},
}};

// Fundamental deviations of shafts: the upper deviation, negated, of a to g; the lower one of k (grades 4 to 7) to s.
constexpr std::array<double, 23> shaftA{270, 270, 280, 290, 300, 310, 320, 340, 360, 380, 410, 460, 520, 580, 660, 740, 820, 920, 1050, 1200, 1350, 1500, 1650};
constexpr std::array<double, 23> shaftB{140, 140, 150, 150, 160, 170, 180, 190, 200, 220, 240, 260, 280, 310, 340, 380, 420, 480, 540, 600, 680, 760, 840};
constexpr std::array<double, 23> shaftC{60, 70, 80, 95, 110, 120, 130, 140, 150, 170, 180, 200, 210, 230, 240, 260, 280, 300, 330, 360, 400, 440, 480};
constexpr std::array<double, 13> shaftD{20, 30, 40, 50, 65, 80, 100, 120, 145, 170, 190, 210, 230};
constexpr std::array<double, 13> shaftE{14, 20, 25, 32, 40, 50, 60, 72, 85, 100, 110, 125, 135};
constexpr std::array<double, 13> shaftF{6, 10, 13, 16, 20, 25, 30, 36, 43, 50, 56, 62, 68};
constexpr std::array<double, 13> shaftG{2, 4, 5, 6, 7, 9, 10, 12, 14, 15, 17, 18, 20};
constexpr std::array<double, 13> shaftK{0, 1, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4, 5};
constexpr std::array<double, 13> shaftM{2, 4, 6, 7, 8, 9, 11, 13, 15, 17, 20, 21, 23};
constexpr std::array<double, 13> shaftN{4, 8, 10, 12, 15, 17, 20, 23, 27, 31, 34, 37, 40};
constexpr std::array<double, 13> shaftP{6, 12, 15, 18, 22, 26, 32, 37, 43, 50, 56, 62, 68};
constexpr std::array<double, 23> shaftR{10, 15, 19, 23, 28, 34, 34, 41, 43, 51, 54, 63, 65, 68, 77, 80, 84, 94, 98, 108, 114, 126, 132};
constexpr std::array<double, 23> shaftS{14, 19, 23, 28, 35, 43, 43, 53, 59, 71, 79, 92, 100, 108, 122, 130, 140, 158, 170, 190, 208, 232, 252};
// The Δ added to the deviation of a hole K to S from the shaft of the same letter, for grades IT3 to IT8.
constexpr std::array<std::array<double, 6>, 13> deltas{{
    {0, 0, 0, 0, 0, 0},
    {1, 1.5, 1, 3, 4, 6},
    {1, 1.5, 2, 3, 6, 7},
    {1, 2, 3, 3, 7, 9},
    {1.5, 2, 3, 4, 8, 12},
    {1.5, 3, 4, 5, 9, 14},
    {2, 3, 5, 6, 11, 16},
    {2, 4, 5, 7, 13, 19},
    {3, 4, 6, 7, 15, 23},
    {3, 4, 6, 9, 17, 26},
    {4, 4, 7, 9, 20, 29},
    {4, 5, 7, 11, 21, 32},
    {5, 5, 7, 13, 23, 34},
}};

// A size measured from a projection carries noise far above 1e-9: a hole of 30 measured 30.0000002 is in
// the range up to 30, not the next one.
constexpr double sizeNoise = 1e-6;

template <std::size_t N>
std::size_t rangeOf(const std::array<double, N>& bounds, double size) {
  for (std::size_t index = 0; index < N; ++index) {
    if (size <= bounds[index] + sizeNoise) {
      return index;
    }
  }
  return N - 1;
}

constexpr int largestPrecision = 6;
constexpr int defaultTolerancePrecision = 3;
constexpr int fitPrecision = 4;
constexpr std::size_t longestAppended = 64;
constexpr double largestDeviation = 1000.0;

// Capital heights of ISO 3098: the nominal, and a deviation stacked beside it.
constexpr double mainHeight = 3.5;
constexpr double stackedHeight = 2.5;
constexpr double stackGap = 0.6;
constexpr double partGap = 0.6;
constexpr double frameMargin = 0.75;
// The secondary unit of a dual dimension: inches to 3 decimals, millimetres to at most 2, a space or a line away.
constexpr int dualInchPrecision = 3;
constexpr int dualMillimetrePrecision = 2;
constexpr double dualGap = 1.0;

// Rounded half away from zero on the decimal value written: 0.0065, held in binary as 0.00649999..., gives 0.007 at 3 decimals.
std::string fixed(double value, int precision) {
  const double scale = std::pow(10.0, precision);
  const double scaled = value * scale;
  const double rounded = std::round(scaled + scaled * 1e-12);
  std::array<char, 64> buffer{};
  std::snprintf(buffer.data(), buffer.size(), "%.*f", precision, rounded / scale);
  std::string text = buffer.data();
  return text.starts_with('-') && text.find_first_not_of("-0.") == std::string::npos ? text.substr(1) : text;
}

int decimalsNeeded(double value, int precision) {
  std::string text = fixed(std::abs(value), precision);
  const auto dot = text.find('.');
  if (dot == std::string::npos) {
    return 0;
  }
  text.erase(text.find_last_not_of('0') + 1);
  return static_cast<int>(text.size() - dot - 1);
}

// A deviation with its sign; zero alone has none (ISO 129-1).
std::string deviation(double value, int decimals) {
  if (fixed(std::abs(value), decimals).find_first_not_of("0.") == std::string::npos) {
    return "0";
  }
  return (value > 0.0 ? "+" : "-") + fixed(std::abs(value), decimals);
}

// Upper and lower written with as many decimals as the one that needs most, within `precision`.
std::array<std::string, 2> deviations(double upper, double lower, int precision) {
  const int decimals = std::max(decimalsNeeded(upper, precision), decimalsNeeded(lower, precision));
  return {deviation(upper, decimals), deviation(lower, decimals)};
}

std::array<std::string, 2> limits(double high, double low, int precision) {
  const int decimals = std::max(decimalsNeeded(high, precision), decimalsNeeded(low, precision));
  return {fixed(high, decimals), fixed(low, decimals)};
}

double deviationFrom(const Json& value, const char* what) {
  if (!value.is_number() || !std::isfinite(value.get<double>()) || std::abs(value.get<double>()) > largestDeviation) {
    throw std::invalid_argument(std::string("the ") + what + " of a tolerance is a number of millimetres up to 1000");
  }
  return value.get<double>();
}

Point add(const Point& a, const Point& b) { return {a[0] + b[0], a[1] + b[1]}; }
Point scaled(const Point& a, double s) { return {a[0] * s, a[1] * s}; }

}  // namespace

Deviations iso286(const std::string& fit, double size) {
  if (!(size > 0.0) || size > 500.0 + sizeNoise) {
    throw std::invalid_argument("ISO 286 classes are tabled for sizes above 0 up to 500 mm");
  }
  std::size_t split = 0;
  while (split < fit.size() && std::isalpha(static_cast<unsigned char>(fit[split])) != 0) {
    ++split;
  }
  const std::string letter = fit.substr(0, split);
  const std::string digits = fit.substr(split);
  const bool hole = !letter.empty() && std::isupper(static_cast<unsigned char>(letter[0])) != 0;
  std::string lower = letter;
  std::transform(lower.begin(), lower.end(), lower.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  static const std::string known = "abcdefghkmnprs";
  const bool mixed = letter.size() == 2 && letter != "js" && letter != "JS";
  if (letter.empty() || mixed || (letter.size() == 1 && known.find(lower) == std::string::npos) || letter.size() > 2 || digits.empty() || digits.size() > 2 ||
      !std::all_of(digits.begin(), digits.end(), [](unsigned char c) { return std::isdigit(c) != 0; }) || std::stoi(digits) < 1 || std::stoi(digits) > 16) {
    throw std::invalid_argument("the ISO 286 class " + fit + " is not in the tables: a hole A to H, JS, K, M, N, P, R, S or a shaft a to h, js, k, m, n, p, r, s, grade 1 to 16");
  }
  if ((lower == "a" || lower == "b") && size <= 1.0) {
    throw std::invalid_argument("ISO 286 gives no deviation a or b for sizes up to 1 mm");
  }
  const int grade = std::stoi(digits);
  const std::size_t range = rangeOf(ranges, size);
  const std::size_t sub = rangeOf(fine, size);
  const double it = grades.at(range).at(static_cast<std::size_t>(grade - 1));
  const double delta = grade >= 3 && grade <= 8 ? deltas.at(range).at(static_cast<std::size_t>(grade - 3)) : 0.0;
  double es = 0.0;
  double ei = 0.0;
  const auto shaftUpper = [&](double value) {
    es = -value;
    ei = es - it;
  };
  const auto shaftLower = [&](double value) {
    ei = value;
    es = ei + it;
  };
  if (lower == "js") {
    // ISO 286-1: an odd IT7 to IT11 in micrometres is rounded down to the even value below before halving.
    const double half = grade >= 7 && grade <= 11 && std::fmod(it, 2.0) == 1.0 ? (it - 1.0) / 2.0 : it / 2.0;
    return {half / 1000.0, -half / 1000.0};
  }
  const char c = lower[0];
  if (!hole) {
    switch (c) {
      case 'a': shaftUpper(shaftA.at(sub)); break;
      case 'b': shaftUpper(shaftB.at(sub)); break;
      case 'c': shaftUpper(shaftC.at(sub)); break;
      case 'd': shaftUpper(shaftD.at(range)); break;
      case 'e': shaftUpper(shaftE.at(range)); break;
      case 'f': shaftUpper(shaftF.at(range)); break;
      case 'g': shaftUpper(shaftG.at(range)); break;
      case 'h': shaftUpper(0.0); break;
      case 'k': shaftLower(grade >= 4 && grade <= 7 ? shaftK.at(range) : 0.0); break;
      case 'm': shaftLower(shaftM.at(range)); break;
      case 'n': shaftLower(shaftN.at(range)); break;
      case 'p': shaftLower(shaftP.at(range)); break;
      case 'r': shaftLower(shaftR.at(sub)); break;
      default: shaftLower(shaftS.at(sub)); break;
    }
    return {es / 1000.0, ei / 1000.0};
  }
  double upper = 0.0;
  double lowerDeviation = 0.0;
  const auto holeLower = [&](double value) {
    lowerDeviation = value;
    upper = value + it;
  };
  const auto holeUpper = [&](double value) {
    upper = value;
    lowerDeviation = value - it;
  };
  const bool smallest = range == 0;
  switch (c) {
    case 'a': holeLower(shaftA.at(sub)); break;
    case 'b': holeLower(shaftB.at(sub)); break;
    case 'c': holeLower(shaftC.at(sub)); break;
    case 'd': holeLower(shaftD.at(range)); break;
    case 'e': holeLower(shaftE.at(range)); break;
    case 'f': holeLower(shaftF.at(range)); break;
    case 'g': holeLower(shaftG.at(range)); break;
    case 'h': holeLower(0.0); break;
    case 'k': holeUpper(smallest || grade > 8 ? 0.0 : -shaftK.at(range) + delta); break;
    // ISO 286-1 table 3, special case: M6 from 250 to 315 mm has ES = -9, not -20 + 9.
    case 'm': holeUpper(smallest ? -2.0 : grade > 8 ? -shaftM.at(range) : grade == 6 && range == 10 ? -9.0 : -shaftM.at(range) + delta); break;
    case 'n': holeUpper(smallest ? -4.0 : grade > 8 ? 0.0 : -shaftN.at(range) + delta); break;
    case 'p': holeUpper(-shaftP.at(range) + (grade <= 7 ? delta : 0.0)); break;
    case 'r': holeUpper(-shaftR.at(sub) + (grade <= 7 ? delta : 0.0)); break;
    default: holeUpper(-shaftS.at(sub) + (grade <= 7 ? delta : 0.0)); break;
  }
  return {upper / 1000.0, lowerDeviation / 1000.0};
}

Json toleranceFrom(const Json& value, double measured, const std::string& dimensionType, bool checkSize) {
  if (!value.is_object() || !value.contains("type") || !value["type"].is_string()) {
    throw std::invalid_argument("a tolerance is {type, upper?, lower?, fit?, fitDisplay?, precision?}");
  }
  const std::string type = value["type"].get<std::string>();
  static const std::array<const char*, 8> types{"equalBilateral", "bilateral", "unilateralPlus", "unilateralMinus", "limitsTwoLines", "fit", "basic", "reference"};
  if (std::none_of(types.begin(), types.end(), [&](const char* one) { return type == one; })) {
    throw std::invalid_argument("a tolerance is of type equalBilateral, bilateral, unilateralPlus, unilateralMinus, limitsTwoLines, fit, basic or reference");
  }
  const bool twoValues = type == "bilateral" || type == "limitsTwoLines";
  const bool upperOnly = type == "equalBilateral" || type == "unilateralPlus";
  for (const auto& [key, field] : value.items()) {
    const bool allowed = key == "type" || (key == "upper" && (twoValues || upperOnly)) || (key == "lower" && (twoValues || type == "unilateralMinus")) ||
                         ((key == "fit" || key == "fitDisplay") && type == "fit") || (key == "precision" && type != "basic" && type != "reference");
    if (!allowed) {
      std::string problem = "a tolerance of type " + type;
      problem.append(" has no ").append(key);
      throw std::invalid_argument(problem);
    }
  }
  Json out = {{"type", type}};
  if (twoValues || upperOnly) {
    out["upper"] = deviationFrom(value.value("upper", Json()), "upper deviation");
  }
  if (twoValues || type == "unilateralMinus") {
    out["lower"] = deviationFrom(value.value("lower", Json()), "lower deviation");
  }
  if (upperOnly && out["upper"].get<double>() <= 0.0) {
    throw std::invalid_argument("the deviation of an " + std::string(type == "equalBilateral" ? "equal bilateral" : "upper unilateral") + " tolerance is above 0");
  }
  if (type == "unilateralMinus" && out["lower"].get<double>() >= 0.0) {
    throw std::invalid_argument("the deviation of a lower unilateral tolerance is below 0");
  }
  if (twoValues && out["upper"].get<double>() <= out["lower"].get<double>()) {
    throw std::invalid_argument("the upper deviation of a tolerance is above the lower one");
  }
  if (type == "fit") {
    if (!value.contains("fit") || !value["fit"].is_string()) {
      throw std::invalid_argument("a fit tolerance names its ISO 286 class, such as H7 or g6");
    }
    if (dimensionType == "arcLength") {
      throw std::invalid_argument("an ISO 286 fit is on a size: a length or a diameter, not an arc length");
    }
    if (dimensionType == "radius" || dimensionType == "angular") {
      throw std::invalid_argument("an ISO 286 fit is on a size: a length or a diameter, not a radius or an angle");
    }
    out["fit"] = value["fit"];
    // A size that left the tables since the class was chosen keeps the class: only its form is checked then.
    iso286(value["fit"].get<std::string>(), checkSize ? measured : 25.0);
    if (value.contains("fitDisplay")) {
      if (value["fitDisplay"] != "class" && value["fitDisplay"] != "classDeviations" && value["fitDisplay"] != "deviations") {
        throw std::invalid_argument("a fit is displayed as class, classDeviations or deviations");
      }
      out["fitDisplay"] = value["fitDisplay"];
    }
  }
  if (value.contains("precision")) {
    const Json& p = value["precision"];
    if (!p.is_number_integer() || p.get<std::int64_t>() < 0 || p.get<std::int64_t>() > largestPrecision) {
      throw std::invalid_argument("the precision of a tolerance is a whole number of decimals from 0 to 6");
    }
    out["precision"] = p;
  }
  return out;
}

std::string appendedFrom(const Json& value) {
  if (!value.is_string() || value.get<std::string>().empty()) {
    throw std::invalid_argument("an appended text of a dimension is a text of 1 to 64 characters");
  }
  const std::string text = value.get<std::string>();
  std::size_t points = 0;
  for (const char c : text) {
    points += (static_cast<unsigned char>(c) & 0xC0) != 0x80 ? 1 : 0;
    if (static_cast<unsigned char>(c) < 0x20) {
      throw std::invalid_argument("an appended text of a dimension is one line without control characters");
    }
  }
  if (points > longestAppended) {
    throw std::invalid_argument("an appended text of a dimension is a text of 1 to 64 characters");
  }
  return text;
}

std::string dualFrom(const Json& value) {
  if (!value.is_string() || (value != "none" && value != "after" && value != "below" && value != "above")) {
    throw std::invalid_argument("the dual dimension of a dimension is none, after, below or above");
  }
  return value.get<std::string>();
}

void layDimensionText(Json& laid, const Json& dimension, const std::string& nominal, double lengthUnit, const std::string& dual) {
  const std::string before = dimension.value("before", "");
  const std::string after = dimension.value("after", "");
  const double value = laid.at("value").get<double>() / lengthUnit;
  std::string main = before + nominal;
  // Stacked: upper above lower, beside the main line, or in its place for limits.
  std::array<std::string, 2> stack;
  double stackHeight = stackedHeight;
  bool replaced = false;
  bool framed = false;
  if (dimension.contains("tolerance")) {
    const Json& tolerance = dimension["tolerance"];
    const std::string type = tolerance["type"].get<std::string>();
    // A fit is written with the decimals its deviations need, half micrometres included (js6 of 25 is ±0.0065).
    const int precision = tolerance.value("precision", type == "fit" ? fitPrecision : defaultTolerancePrecision);
    const double upper = tolerance.value("upper", 0.0);
    const double lower = tolerance.value("lower", 0.0);
    if (type == "equalBilateral") {
      main += " ±" + fixed(upper, decimalsNeeded(upper, precision));
    } else if (type == "bilateral" || type == "unilateralPlus" || type == "unilateralMinus") {
      stack = deviations(upper, lower, precision);
    } else if (type == "limitsTwoLines") {
      stack = limits(value + upper, value + lower, precision);
      stackHeight = mainHeight;
      replaced = true;
    } else if (type == "fit") {
      const std::string fit = tolerance["fit"].get<std::string>();
      const std::string display = tolerance.value("fitDisplay", "class");
      std::array<std::string, 2> stacked;
      try {
        const Deviations d = iso286(fit, value * lengthUnit);
        stacked = deviations(d.upper / lengthUnit, d.lower / lengthUnit, precision);
      } catch (const std::exception&) {
        // A size that left the tables since the class was chosen: the class alone.
        laid["toleranceProblem"] = "the size is outside the ISO 286 tables";
      }
      if (display != "deviations" || stacked[0].empty()) {
        main += fit;
      }
      if (display != "class") {
        stack = stacked;
      }
    } else if (type == "basic") {
      framed = true;
    }
    laid["tolerance"] = tolerance;
  }
  const bool reference = dimension.contains("tolerance") && dimension["tolerance"]["type"] == "reference";
  const bool stacked = !stack[0].empty();
  if (replaced) {
    main = before;
  }
  std::string tail = after;
  if (reference) {
    main = "(" + main + after + ")";
    tail.clear();
  }
  const double mainWidth = main.empty() ? 0.0 : display::advanceOf(main, mainHeight);
  const double stackWidth = stacked ? std::max(display::advanceOf(stack[0], stackHeight), display::advanceOf(stack[1], stackHeight)) : 0.0;
  const double tailWidth = tail.empty() ? 0.0 : display::advanceOf(tail, mainHeight);
  const double gapAfterMain = mainWidth > 0.0 && stacked ? partGap : 0.0;
  const double gapBeforeTail = tailWidth > 0.0 && (stacked || mainWidth > 0.0) ? (stacked ? partGap : 0.0) : 0.0;
  // An angle passes `none`: it has no second unit, whatever the dimension asks.
  const std::string placement = dual == "none" ? std::string() : dimension.value("dual", dual);
  std::string secondary;
  if (!placement.empty() && placement != "none") {
    const double millimetres = laid.at("value").get<double>();
    secondary = "[" +
                (lengthUnit == 1.0 ? fixed(millimetres / 25.4, dualInchPrecision) : fixed(millimetres, decimalsNeeded(millimetres, dualMillimetrePrecision))) +
                "]";
  }
  const double secondaryWidth = secondary.empty() ? 0.0 : display::advanceOf(secondary, mainHeight);
  const double afterSecondary = placement == "after" && !secondary.empty() ? dualGap + secondaryWidth : 0.0;
  const double total = mainWidth + gapAfterMain + stackWidth + gapBeforeTail + tailWidth + afterSecondary;
  const double angle = laid.at("textAngle").get<double>() * std::numbers::pi / 180.0;
  const Point along{std::cos(angle), std::sin(angle)};
  const Point up{-along[1], along[0]};
  const Point anchor = laid.at("textPosition").get<Point>();
  const Point left = add(anchor, scaled(along, -total / 2.0));
  laid["text"] = main;
  laid["textCentre"] = anchor;
  laid["textPosition"] = add(left, scaled(along, mainWidth / 2.0));
  Json parts = Json::array();
  if (stacked) {
    const Point foot = add(left, scaled(along, mainWidth + gapAfterMain));
    // The lower line on the foot of the main one, so that nothing reaches down to the dimension line.
    parts.push_back({{"text", stack[0]}, {"position", add(foot, scaled(up, stackHeight + stackGap))}, {"height", stackHeight}, {"anchor", "start"}});
    parts.push_back({{"text", stack[1]}, {"position", foot}, {"height", stackHeight}, {"anchor", "start"}});
  }
  if (!tail.empty()) {
    parts.push_back({{"text", tail}, {"position", add(left, scaled(along, total - afterSecondary - tailWidth))}, {"height", mainHeight}, {"anchor", "start"}});
  }
  if (!secondary.empty()) {
    // Below: across the dimension line from the primary, which stands on it.
    const double rise = (placement == "above" ? 1.0 : -1.0) * (mainHeight + 2.0 * dualGap);
    const Point at = placement == "after" ? add(left, scaled(along, total - secondaryWidth)) : add(add(anchor, scaled(along, -secondaryWidth / 2.0)), scaled(up, rise));
    parts.push_back({{"text", secondary}, {"position", at}, {"height", mainHeight}, {"anchor", "start"}});
    laid["dual"] = placement;
    laid["secondaryText"] = secondary;
  }
  laid["textParts"] = parts;
  if (framed) {
    const double low = -frameMargin;
    const double high = mainHeight + frameMargin;
    const Point a = add(left, scaled(along, -frameMargin));
    const Point b = add(left, scaled(along, total + frameMargin));
    laid["textFrame"] = Json::array({add(a, scaled(up, low)), add(b, scaled(up, low)), add(b, scaled(up, high)), add(a, scaled(up, high))});
  }
}

namespace display {

void dimensionTextItems(List& list, const Json& laid) {
  const double angle = laid.value("textAngle", 0.0);
  for (const Json& part : laid.value("textParts", Json::array())) {
    list.items.push_back(text(Layer::Dimensions, part.at("text").get<std::string>(), part.at("position").get<Point>(), part.at("height").get<double>(), angle,
                              Item::Anchor::Left));
  }
  if (laid.contains("textFrame")) {
    Item frame;
    frame.kind = Item::Kind::Polyline;
    frame.layer = Layer::Dimensions;
    frame.width = list.thin;
    frame.closed = true;
    for (const Json& corner : laid["textFrame"]) {
      frame.points.push_back(corner.get<Point>());
    }
    list.items.push_back(frame);
  }
}

}  // namespace display

}  // namespace model::drawing
