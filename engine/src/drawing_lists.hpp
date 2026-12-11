// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// Parts lists, balloons and revision tables, kept as annotations of the kinds
// `partsList`, `balloon` and `revisionTable`: see "Parts lists, balloons and
// revision tables" in protocol/README.md. Private to the engine.

#include <array>
#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <string>
#include <vector>

#include "assembly.hpp"
#include "drawing_export.hpp"
#include "drawing_model.hpp"

namespace model::drawing {

// What the session knows of the assembly a drawing shows, worked out once a request.
struct Structure {
  // As `structureOf` gives it; may throw when the master is not loaded.
  std::function<Json()> walk;
  // The structure, walked on the first call and kept.
  const Json& occurrences() const;
  // The rows of `partRows` for a scope, kept for as long as the structure.
  const Json& rows(const std::string& scope) const;

 private:
  mutable std::optional<Json> walked_;
  mutable std::map<std::string, Json> rows_;
};

// The master of a drawing (its first component) and what lies under it, depth first as the Assembly
// Navigator lists it: {master: {path, part, name, assembly}, occurrences: [{path, part, name, assembly,
// material, loaded}]}, paths from the drawing. Suppressed components are left out, as parts list
// leaves them; a component whose part is not loaded is counted by the part name it keeps, nothing under
// it known; one a reference set hides is counted all the same. Throws when the drawing has no component
// or its master is not loaded.
Json structureOf(const Document& drawing, const assembly::Parts& parts);

// The rows of a parts list of `structure`: one per distinct part in the order it first comes, numbered
// from 1, {item, part, name, quantity, material, assembly, paths}. `scope`: `allLevels` (every
// component and subassembly), `topLevelOnly` (the children of the master) or `leavesOnly` (no subassembly).
Json partRows(const Json& structure, const std::string& scope);
// The row of `rows` an occurrence is counted in: the one with the longest path leading to it.
const Json* rowOf(const Json& rows, const Json& occurrence);

// A table read upwards from its header row, as ISO 7573 lays a parts list on the title block: columns
// at least `least` wide, widened to their texts; `left` columns are left aligned, the others centred.
struct Grid {
  std::vector<std::string> header;
  std::vector<double> least;
  std::vector<bool> left;
  std::vector<std::vector<std::string>> rows;
};
// Draws `grid` with its lower right corner at `corner`, its outline and header line thick.
void gridItems(std::vector<display::Item>& items, const Grid& grid, const std::array<double, 2>& corner, const std::array<double, 2>& weights);
// Where a table left where it is put by default stands: its lower right corner against the right of the
// frame, the parts list on the title block, the revision table on it, then the hole table, each on those
// of the same sheet that come before it in that order (ISO 7573 puts the parts list against the title block).
std::array<double, 2> stackedCorner(const Json& drawing, std::uint32_t sheet, const std::string& kind, const Structure* structure);

bool listKind(const std::string& kind);
// As the annotations do with theirs: a table made from `params`, or `before` changed by them.
Json madeList(const Json& drawing, const Json& params, const Structure* structure, const Json* before);
// Laid on its sheet, with the items that draw it and its `box`.
Json laidList(const Json& drawing, const Json& annotation, const Structure* structure);
void checkList(const Json& drawing, const Json& annotation);

// What a balloon keeps beside the fields of every annotation.
bool balloonKey(const std::string& key);
// Writes into a balloon, whose one leader ends on a component, that occurrence and the item of the parts
// list it is counted in; throws when the drawing has no parts list or the component is not in it.
void numberBalloon(const Json& drawing, Json& balloon, const Structure* structure);
// The item a balloon shows now; none when the drawing has no parts list or its component left it.
std::optional<std::string> balloonItem(const Json& drawing, const Json& balloon, const Structure* structure);
void checkBalloon(const Json& balloon);
// Makes the `stack` of a balloon, the components shown in shapes beside its own, into occurrence paths
// from paths or {reference} as a leader takes them; each must be in the parts list; an empty stack goes.
void stackBalloon(const Json& drawing, Json& balloon, const Structure* structure);
// The items the stack of a balloon shows now, `?` for a component that left the list.
Json stackedItems(const Json& drawing, const Json& balloon, const Structure* structure);
// The quantity of the row a balloon shows, written in the lower half of a divided circle.
std::optional<std::string> balloonQuantity(const Json& drawing, const Json& balloon, const Structure* structure);
// What `drawingAnnotation.add` is given for each balloon Auto Balloon adds to a view: one per item of the
// parts list the view shows (its visible edges), none for an item ballooned already, placed round the
// view on rings growing outwards, each centre at least a diameter and a gap from every other balloon,
// clear of `laid` (the annotations of the sheet laid out) and of the title block, within the frame.
// `curves` is the view as `drawingView.curves` gives it. Throws when there is nothing to add or no room.
std::vector<Json> autoBalloons(const Json& drawing, std::uint32_t view, const Json& curves, const Json& laid, const Structure* structure);

// The revision table, as `madeList`, `laidList` and `checkList` take it.
Json madeRevisionTable(const Json& drawing, const Json& params, const Json* before);
Json laidRevisionTable(const Json& drawing, const Json& annotation, const Structure* structure);
void checkRevisionTable(const Json& drawing, const Json& annotation);

// The revision letter after `last`: A, B... skipping I, O and Q, then AA, AB...; A after none.
std::string nextRevision(const std::string& last);
// The revision of the last row of the revision table of the drawing; none without a table.
std::optional<std::string> latestRevision(const Json& drawing);

namespace display {
// A balloon laid out: its circle, its item number and its leader, radial to the circle.
void balloonItems(std::vector<Item>& items, const Json& laid, double thin);
}  // namespace display

}  // namespace model::drawing
