// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// Tolerances of dimensions and the annotations of a drawing (notes, feature
// control frames, datum feature symbols, surface finish and weld symbols,
// centre marks and centrelines), as the drawing stores them under
// `annotations`: see "Annotations" in protocol/README.md. Private to the engine.

#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "drawing_export.hpp"
#include "drawing_model.hpp"

namespace model::drawing {

struct HoleFinder;

// An expression of the master part as a note shows it.
struct ExpressionValue {
  double value = 0.0;
  std::string formula;
  // The power of length of the value: 1 for a length, which a sheet in inches writes in inches.
  int length = 0;
};
// What the references in the text of a note read, given by the session: `<W@title>` (a part or
// title block attribute), `<W@$SH_...>` (a drawing attribute) and `<X@name>` (an expression).
struct TextReferences {
  // An attribute as seen from `sheet`; nullopt when there is none of that title.
  std::function<std::optional<std::string>(std::uint32_t sheet, const std::string& title)> attribute;
  // An expression of the master part; nullopt when it has none of that name, or none with a value.
  std::function<std::optional<ExpressionValue>(const std::string& name)> expression;
};
// The text of a note with each reference replaced by what it reads now, an unknown one by `[?...]`,
// the reference without its angle brackets, which `unknown` also lists. No `references`: all unknown.
std::string resolvedText(const std::string& text, std::uint32_t sheet, const TextReferences* references, std::vector<std::string>& unknown);
// The attribute `title` read from a sheet as `Session::sheetInput` gives it: a title block field by its
// key, or one of drawing system attributes `$SH_...`.
std::optional<std::string> sheetAttribute(const Json& sheet, const std::string& title);
// What a note can reference from `sheet`: {attributes: [{reference, title, label, value}], expressions:
// [{reference, name, value}]}, for the Insert Attribute and Expression lists.
Json referenceList(const Json& sheet, const std::vector<std::pair<std::string, ExpressionValue>>& expressions);
struct Structure;
struct ViewCurves;

// The limit deviations of an ISO 286-1 tolerance class, in millimetres.
struct Deviations {
  double upper = 0.0;
  double lower = 0.0;
};
// `fit` is a hole (`H7`, `JS9`) or shaft (`g6`, `js6`) class, `size` the nominal size in millimetres,
// above 0 and at most 500. Throws for a class or size outside the tables.
Deviations iso286(const std::string& fit, double size);

// A tolerance of a dimension of `dimensionType` as a request gives it, checked; throws when it does not fit.
// With `checkSize`, a fit class needs `measured`, what the dimension measures now, within the tables; a file
// read is checked without, so that a size that left the tables never makes it unreadable.
Json toleranceFrom(const Json& value, double measured, const std::string& dimensionType, bool checkSize);
// An appended text of a dimension (before or after the value): at most 64 characters on one line.
std::string appendedFrom(const Json& value);
// Writes into a laid out dimension what its text shows: `text`, the main line (before, nominal or
// override, tolerance in line, after); `textParts`, the stacked deviations or limits and the text
// after them, each `{text, position, height, anchor}` turned by `textAngle`; `textFrame`, the box of
// a basic dimension. `textPosition` moves so that the whole stays centred on `textCentre`.
// `lengthUnit`: the millimetres of the sheet's unit, 1 for an angle; `upper` and `lower` are in it, ISO 286 deviations are converted.
// `dual`: where the sheet puts the secondary unit by default (`after`, `below`, `above`, empty or `none`), overridden by the dimension's own.
void layDimensionText(Json& laid, const Json& dimension, const std::string& nominal, double lengthUnit = 1.0, const std::string& dual = "");
// Where a request puts the secondary unit of a dual dimension: none, after, below or above.
std::string dualFrom(const Json& value);

// The fields of an annotation of `kind` (featureControlFrame, datumFeature...) read from `params`, checked
// and in the form a drawing keeps them; throws when one is missing or not in its form.
Json annotationFields(const std::string& kind, const Json& params);

// Each returns the drawing changed, or throws, the drawing given untouched.
// `holes`, which hole callouts and tables need, `structure`, which parts lists and balloons need, and `curves`,
// which crosshatches and area fills find their region in, are given by the session.
Json addAnnotation(Json drawing, const Json& params, const Resolver& resolve, std::uint32_t& id, const HoleFinder* holes = nullptr, const Structure* structure = nullptr,
                   const ViewCurves* curves = nullptr);
// Each request made as `addAnnotation` makes it, those it would refuse left out, then all appended at once:
// the ids given to those added, in order.
Json addAnnotations(Json drawing, const std::vector<Json>& requests, const Resolver& resolve, std::vector<std::uint32_t>& ids, const HoleFinder* holes = nullptr);
Json updateAnnotation(Json drawing, const Json& params, const Resolver& resolve, const HoleFinder* holes = nullptr, const Structure* structure = nullptr,
                      const ViewCurves* curves = nullptr);
// Reassociate of an annotation: `leaders`, or `references` of a centre line, as many as it has, each
// null (kept) or a new object; `boundary` for a crosshatch or an area fill. Everything else is kept.
Json reassociateAnnotation(Json drawing, const Json& params, const Resolver& resolve, const HoleFinder* holes = nullptr, const Structure* structure = nullptr,
                           const ViewCurves* curves = nullptr);
Json removeAnnotation(Json drawing, std::uint32_t id);
// Drops the annotations of sheets, views and dimensions that are gone.
Json dropOrphanAnnotations(Json drawing);
// The annotations of the drawing, or of one sheet, laid on their sheets, each with the display items
// that draw it. `dimensions` are the dimensions laid out, which a frame attached to one follows.
// `references` resolve the texts of notes.
Json layAnnotations(const Json& drawing, const Json& params, const Resolver& resolve, const Json& dimensions, const HoleFinder* holes = nullptr, const Structure* structure = nullptr,
                    const ViewCurves* curves = nullptr, const TextReferences* references = nullptr);
// The annotation `id` alone laid out as `layAnnotations` lays it; a hatch without the islands of the others.
Json layAnnotation(const Json& drawing, std::uint32_t id, const Resolver& resolve, const Json& dimensions, const HoleFinder* holes = nullptr, const Structure* structure = nullptr,
                   const ViewCurves* curves = nullptr, const TextReferences* references = nullptr);
// What `add` would make of `params`, laid out, stored nowhere.
Json previewAnnotation(const Json& drawing, const Json& params, const Resolver& resolve, const Json& dimensions, const HoleFinder* holes = nullptr, const Structure* structure = nullptr,
                       const ViewCurves* curves = nullptr, const TextReferences* references = nullptr);
void checkAnnotations(const Json& drawing);

namespace display {
// The items that draw an annotation laid out by `layAnnotations`, thin lines `thin` wide.
std::vector<Item> annotationItems(const Json& laid, double thin);
// The parts and frame of a dimension text that `layDimensionText` wrote.
void dimensionTextItems(List& list, const Json& laid);
}  // namespace display

}  // namespace model::drawing
