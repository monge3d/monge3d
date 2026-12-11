// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "features.hpp"

#include <algorithm>
#include <cmath>
#include <sstream>
#include <utility>

// The features that edit faces of the current body whatever made them, and
// Move Object, which moves whole bodies by the same motions.
namespace model::replay {

namespace {

struct Selection {
  Body& body;
  std::vector<std::uint32_t> ids;
};

Selection facesOf(Context& ctx, const char* lost) {
  const auto names = namesIn(ctx, ctx.feature.params.at("faces"), kernel::EntityKind::Face, "faces");
  if (names.empty()) {
    throw std::invalid_argument("at least one face is needed");
  }
  Body& body = bodyFor(ctx, ctx.feature.params, kernel::EntityKind::Face, names);
  ctx.feature.info["body"] = body.name;
  return {body, entityIds(body.solid, kernel::EntityKind::Face, names, lost)};
}

// A rigid motion as the map x -> R x + shift, R given by its columns.
struct Rigid {
  std::array<Vec, 3> columns{Vec{1.0, 0.0, 0.0}, Vec{0.0, 1.0, 0.0}, Vec{0.0, 0.0, 1.0}};
  Vec shift{};
  Vec turn(const Vec& v) const { return plus(plus(scaled(columns[0], v[0]), scaled(columns[1], v[1])), scaled(columns[2], v[2])); }
  Vec of(const Vec& x) const { return plus(turn(x), shift); }
};

Rigid rigidOf(const kernel::Motion& motion) {
  Rigid rigid;
  if (motion.axis && std::abs(motion.angle) > 1e-12) {
    const Vec along = unit(motion.axis->direction, "the axis of the motion");
    for (std::size_t k = 0; k < 3; ++k) {
      rigid.columns[k] = turned({k == 0 ? 1.0 : 0.0, k == 1 ? 1.0 : 0.0, k == 2 ? 1.0 : 0.0}, along, motion.angle);
    }
    rigid.shift = minus(motion.axis->point, rigid.turn(motion.axis->point));
  }
  rigid.shift = plus(rigid.shift, motion.translation);
  return rigid;
}

// `first`, then `second`.
Rigid followed(const Rigid& first, const Rigid& second) {
  Rigid both;
  for (std::size_t k = 0; k < 3; ++k) {
    both.columns[k] = second.turn(first.columns[k]);
  }
  both.shift = second.of(first.shift);
  return both;
}

// The turn of a rigid motion read back as an angle about an axis through the origin.
kernel::Motion motionFrom(const Rigid& rigid) {
  const auto at = [&](std::size_t row, std::size_t column) { return rigid.columns[column][row]; };
  kernel::Motion motion;
  motion.translation = rigid.shift;
  const double cosine = std::clamp((at(0, 0) + at(1, 1) + at(2, 2) - 1.0) / 2.0, -1.0, 1.0);
  const double angle = std::acos(cosine);
  if (angle < 1e-9) {
    return motion;
  }
  Vec about{at(2, 1) - at(1, 2), at(0, 2) - at(2, 0), at(1, 0) - at(0, 1)};
  if (angle > std::numbers::pi / 2.0 && std::sin(angle) < 1e-6) {
    // Half a turn: R + I = 2 u u^t, of which the column of the largest diagonal term is the steadiest.
    std::size_t k = 0;
    for (std::size_t j = 1; j < 3; ++j) {
      if (at(j, j) > at(k, k)) {
        k = j;
      }
    }
    about = rigid.columns[k];
    about[k] += 1.0;
  }
  motion.axis = kernel::Axis{{0.0, 0.0, 0.0}, unit(about, "the turn")};
  motion.angle = angle / degree;
  return motion;
}

// A coordinate system: a datum CSYS, one built in place, or the absolute one.
kernel::Frame systemOf(Context& ctx, const Json& ref, const char* what) {
  if (ref.value("type", "") == "absolute") {
    return {};
  }
  if (isEmbedded(ref)) {
    if (ref.value("kind", "") != "datumCsys") {
      throw std::invalid_argument(std::string(what) + " is an embedded object of another kind than datumCsys");
    }
    return withEmbedded(ctx, ref, "plane", what, [&](const Json& standIn) { return ctx.state.systems.at(standIn.at("id").get<std::uint32_t>()); });
  }
  const auto found = ctx.state.systems.find(ref.at("id").get<std::uint32_t>());
  if (found == ctx.state.systems.end()) {
    throw std::runtime_error(std::string(what) + " is missing or suppressed");
  }
  return found->second;
}

kernel::Motion motionOf(Context& ctx, const Json& motion) {
  const auto type = motion.value("type", "distance");
  kernel::Motion result;
  if (type == "distance") {
    const Vec along = unit(ctx.axis(motion.at("direction"), "the direction of the motion").direction, "the direction of the motion");
    result.translation = scaled(along, ctx.num(motion, "distance", "motion."));
  } else if (type == "angle") {
    result.axis = ctx.axis(motion.at("axis"), "the axis of the motion");
    result.angle = ctx.num(motion, "angle", "motion.");
  } else if (type == "distanceAngle") {
    // One axis for both, as the handle Monge3D draws: along it, then about it.
    result.axis = ctx.axis(motion.at("axis"), "the axis of the motion");
    result.angle = ctx.numOr(motion, "angle", 0.0, "motion.");
    result.translation = scaled(unit(result.axis->direction, "the axis of the motion"), ctx.numOr(motion, "distance", 0.0, "motion."));
  } else if (type == "deltaXyz") {
    result.translation = ctx.vec(motion.at("translation"), "motion.translation");
  } else if (type == "pointToPoint") {
    result.translation = minus(ctx.point(motion.at("point2"), "motion.point2"), ctx.point(motion.at("point"), "motion.point"));
  } else if (type == "distanceBetweenPoints") {
    const Vec along = unit(ctx.axis(motion.at("direction"), "the direction of the motion").direction, "the direction of the motion");
    const Vec gap = minus(ctx.point(motion.at("point2"), "motion.point2"), ctx.point(motion.at("point"), "motion.point"));
    result.translation = scaled(along, length(gap));
  } else if (type == "radialDistance") {
    // The origin point moves along its own radius, to the radius the measure point has about the axis.
    const kernel::Axis axis = ctx.axis(motion.at("axis"), "the axis of the motion");
    const Vec along = unit(axis.direction, "the axis of the motion");
    const auto radial = [&](const char* key) {
      const Vec off = minus(ctx.point(motion.at(key), std::string("motion.") + key), axis.point);
      return minus(off, scaled(along, dot(off, along)));
    };
    const Vec start = radial("point");
    if (length(start) < 1e-9) {
      throw std::invalid_argument("the origin point lies on the axis: it has no radial direction");
    }
    result.translation = scaled(unit(start, "the radial direction"), length(radial("point2")) - length(start));
  } else if (type == "rotateByThreePoints") {
    result.axis = ctx.axis(motion.at("axis"), "the axis of the motion");
    const Vec along = unit(result.axis->direction, "the axis of the motion");
    const auto across = [&](const char* key, const char* what) {
      const Vec off = minus(ctx.point(motion.at(key), std::string("motion.") + key), result.axis->point);
      const Vec square = minus(off, scaled(along, dot(off, along)));
      if (length(square) < 1e-9) {
        throw std::invalid_argument(std::string(what) + " lies on the axis: it gives no angle");
      }
      return square;
    };
    const Vec from = across("point", "the start point");
    const Vec to = across("point2", "the end point");
    result.angle = std::atan2(dot(cross(from, to), along), dot(from, to)) / degree;
  } else if (type == "alignAxisToVector") {
    const kernel::Axis from = ctx.axis(motion.at("axis"), "the axis it aligns");
    const Vec start = unit(from.direction, "the axis it aligns");
    const Vec end = unit(ctx.axis(motion.at("vector"), "the vector it aligns to").direction, "the vector it aligns to");
    const Vec pivot = motion.contains("pivot") ? ctx.point(motion["pivot"], "motion.pivot") : from.point;
    Vec about = cross(start, end);
    if (length(about) < 1e-12) {
      // Opposite directions turn half round about any line square to them.
      about = cross(start, std::abs(start[0]) < 0.9 ? Vec{1.0, 0.0, 0.0} : Vec{0.0, 1.0, 0.0});
    }
    result.axis = kernel::Axis{pivot, unit(about, "the turn")};
    result.angle = std::atan2(length(cross(start, end)), dot(start, end)) / degree;
  } else if (type == "csysToCsys") {
    const kernel::Frame from = systemOf(ctx, motion.at("from"), "the coordinate system it moves from");
    const kernel::Frame to = systemOf(ctx, motion.at("to"), "the coordinate system it moves to");
    // The map that takes each axis of `from` to the same axis of `to`: x -> T F^t (x - from) + to.
    Rigid rigid;
    for (std::size_t k = 0; k < 3; ++k) {
      const Vec unitAxis = {k == 0 ? 1.0 : 0.0, k == 1 ? 1.0 : 0.0, k == 2 ? 1.0 : 0.0};
      rigid.columns[k] = plus(plus(scaled(to.x, dot(from.x, unitAxis)), scaled(to.y, dot(from.y, unitAxis))), scaled(to.normal, dot(from.normal, unitAxis)));
    }
    rigid.shift = minus(to.origin, rigid.turn(from.origin));
    return motionFrom(rigid);
  } else {
    throw std::invalid_argument("unknown motion: " + type);
  }
  return result;
}

// The blends the move dropped with the edge they rounded, and the faces it swallowed, which the user is told of.
void noteDropped(Context& ctx, const kernel::Solid& moved) {
  if (const auto dropped = moved.blendsDropped(); !dropped.empty()) {
    ctx.feature.info["droppedBlends"] = dropped;
  }
  if (const auto absorbed = moved.facesAbsorbed(); !absorbed.empty()) {
    ctx.feature.info["absorbedFaces"] = absorbed;
  }
  if (const auto added = moved.facesAdded(); !added.empty()) {
    ctx.feature.info["addedFaces"] = added;
  }
}

}  // namespace

void applyDeleteFace(Context& ctx) {
  const Json& params = ctx.feature.params;
  // The cap is read first: it may be a face of the body about to change.
  const std::optional<kernel::Frame> cap = params.contains("cap") ? std::optional(ctx.plane(params.at("cap"), "the cap face")) : std::nullopt;
  Selection selection = facesOf(ctx, "a face it deletes");
  // Type Hole: the faces given only say the body; every round hole of it no wider than the size is deleted.
  if (params.contains("holeSize")) {
    const double size = ctx.num(params, "holeSize");
    if (!(size > 0.0)) {
      throw std::invalid_argument("the hole size of a delete face must be strictly positive");
    }
    selection.ids.clear();
    for (const kernel::HoleForm& hole : selection.body.solid.holes()) {
      if (hole.diameter <= size + 1e-9) {
        selection.ids.insert(selection.ids.end(), hole.faces.begin(), hole.faces.end());
      }
    }
    if (selection.ids.empty()) {
      throw std::invalid_argument("no round hole of the body is as narrow as the hole size");
    }
  }
  selection.body.solid = selection.body.solid.facesDeleted(selection.ids, cap);
}

void applyMoveFace(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Selection selection = facesOf(ctx, "a face it moves");
  const auto behavior = params.value("behavior", "moveAndAdapt");
  if (behavior != "moveAndAdapt" && behavior != "cutAndPaste") {
    throw std::invalid_argument("unknown move behavior: " + behavior);
  }
  kernel::Solid moved = selection.body.solid.facesMoved(selection.ids, motionOf(ctx, params.at("motion")), behavior == "cutAndPaste");
  noteDropped(ctx, moved);
  selection.body.solid = std::move(moved);
}

// Move Object, for bodies: the body moved, or copies of it, the k-th moved k times.
void applyMoveObject(Context& ctx) {
  const Json& params = ctx.feature.params;
  Body& body = bodyFor(ctx, params, kernel::EntityKind::Face, {});
  const std::string name = body.name;
  const kernel::Motion motion = motionOf(ctx, params.at("motion"));
  ctx.feature.info["body"] = name;
  if (!params.value("copy", false)) {
    if (params.contains("copies")) {
      throw std::invalid_argument("copies are counted only when the original is copied");
    }
    // Moved, the faces keep their names: what refers to them follows the body.
    body.solid = body.solid.transformed(motion, "");
    return;
  }
  const double count = params.contains("copies") ? ctx.num(params, "copies") : 1.0;
  if (count < 1.0 || count > 1000.0 || count != std::floor(count)) {
    throw std::invalid_argument("the number of copies is a whole number from 1 to 1000");
  }
  const kernel::Solid original = body.solid.copy();
  const Rigid step = rigidOf(motion);
  Rigid reached = step;
  Json created = Json::array();
  for (int k = 1; k <= static_cast<int>(count); ++k) {
    const std::string copy = ctx.tag() + ":" + std::to_string(k);
    ctx.state.bodies.push_back({copy, ctx.feature.id, original.transformed(motionFrom(reached), "move:" + copy + ":")});
    created.push_back(copy);
    reached = followed(reached, step);
  }
  ctx.feature.info["bodies"] = std::move(created);
}

// Extract Geometry, types Body and Face: the source as it stands at this place of the history, so a
// feature added later to the source leaves the copy as it was (Fix at Current Timestamp).
void applyExtractBody(Context& ctx) {
  const Json& params = ctx.feature.params;
  const std::string prefix = "extract:" + ctx.tag() + ":";
  const bool faces = params.contains("faces");
  if (faces && params.value("type", "face") != "face") {
    throw std::invalid_argument("faces are extracted by the type face");
  }
  kernel::Solid copy = [&] {
    if (faces) {
      const Selection selection = facesOf(ctx, "a face it extracts");
      return selection.body.solid.facesAsSheet(selection.ids).transformed(kernel::Motion{}, prefix);
    }
    const Body& body = bodyFor(ctx, params, kernel::EntityKind::Face, {});
    ctx.feature.info["body"] = body.name;
    return body.solid.transformed(kernel::Motion{}, prefix);
  }();
  ctx.state.bodies.push_back({ctx.tag(), ctx.feature.id, std::move(copy)});
  ctx.feature.info["bodies"] = Json::array({ctx.tag()});
}

void applyOffsetRegion(Context& ctx) {
  const Selection selection = facesOf(ctx, "a face it offsets");
  kernel::Solid moved = selection.body.solid.regionOffset(selection.ids, ctx.num(ctx.feature.params, "distance"));
  noteDropped(ctx, moved);
  selection.body.solid = std::move(moved);
}

void applyResizeBlend(Context& ctx) {
  const Selection selection = facesOf(ctx, "a blend it resizes");
  selection.body.solid = selection.body.solid.blendsResized(selection.ids, ctx.num(ctx.feature.params, "radius"));
}

void applyReplaceFace(Context& ctx) {
  const Json& params = ctx.feature.params;
  // The replacement is read first: it may be a face of the body about to change.
  kernel::Frame plane = ctx.plane(params.at("replacement"), "the replacement face");
  plane.origin = plus(plane.origin, scaled(plane.normal, ctx.numOr(params, "distance", 0.0)));
  const Selection selection = facesOf(ctx, "a face it replaces");
  kernel::Solid result = selection.body.solid.copy();
  // The faces as they are named now: a face given whole may be in pieces.
  std::vector<std::string> names;
  names.reserve(selection.ids.size());
  for (const std::uint32_t id : selection.ids) {
    names.push_back(selection.body.solid.faceNames()[id - 1]);
  }
  for (const std::string& name : names) {
    const auto id = result.faceByName(name);
    if (!id) {
      throw std::runtime_error("a face it replaces did not survive the replacement of another: " + name);
    }
    result = result.faceReplaced(*id, plane);
  }
  selection.body.solid = std::move(result);
}

namespace {

const char* kindName(kernel::HoleForm::Kind kind) {
  switch (kind) {
    case kernel::HoleForm::Kind::Counterbored:
      return "counterbored";
    case kernel::HoleForm::Kind::Countersunk:
      return "countersunk";
    default:
      return "simple";
  }
}

Json described(const kernel::HoleForm& form) {
  Json out{{"form", kindName(form.kind)}, {"diameter", form.diameter}, {"through", form.through}, {"entry", form.entry}, {"direction", form.direction}};
  if (!form.through) {
    out["depth"] = form.depth;
    out["tipAngle"] = form.tipAngle;
  }
  if (form.kind == kernel::HoleForm::Kind::Counterbored) {
    out["cboreDiameter"] = form.counterboreDiameter;
    out["cboreDepth"] = form.counterboreDepth;
  } else if (form.kind == kernel::HoleForm::Kind::Countersunk) {
    out["csinkDiameter"] = form.countersinkDiameter;
    out["csinkAngle"] = form.countersinkAngle;
  }
  return out;
}

}  // namespace

// Recognises the round hole a face belongs to and drills it again with the values given; a value
// left out keeps what was recognised. A depth makes a hole through blind; `through` makes it through.
void applyResizeHole(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Selection selection = facesOf(ctx, "a face of the hole it resizes");
  kernel::HoleForm form = selection.body.solid.holeOf(selection.ids);
  ctx.feature.info["recognised"] = described(form);
  const auto given = [&](const char* key, double& value) {
    if (params.contains(key)) {
      value = ctx.num(params, key);
    }
  };
  if (params.contains("form")) {
    const auto wanted = params["form"].get<std::string>();
    if (wanted != "simple" && wanted != "counterbored" && wanted != "countersunk") {
      throw std::invalid_argument("unknown form of hole: " + wanted);
    }
    const auto before = form.kind;
    form.kind = wanted == "counterbored" ? kernel::HoleForm::Kind::Counterbored
                : wanted == "countersunk" ? kernel::HoleForm::Kind::Countersunk
                                          : kernel::HoleForm::Kind::Simple;
    if (form.kind != before && form.kind != kernel::HoleForm::Kind::Simple) {
      const bool bored = form.kind == kernel::HoleForm::Kind::Counterbored;
      if (!params.contains(bored ? "cboreDiameter" : "csinkDiameter") || (bored && !params.contains("cboreDepth"))) {
        throw std::invalid_argument(bored ? "a counterbore added to a hole needs its diameter and depth" : "a countersink added to a hole needs its diameter");
      }
    }
  }
  given("diameter", form.diameter);
  if (params.contains("depth")) {
    given("depth", form.depth);
    if (form.through) {
      form.through = false;
      form.tipAngle = 0.0;
    }
  }
  if (params.contains("through")) {
    form.through = params["through"].get<bool>();
  }
  given("tipAngle", form.tipAngle);
  given("cboreDiameter", form.counterboreDiameter);
  given("cboreDepth", form.counterboreDepth);
  given("csinkDiameter", form.countersinkDiameter);
  if (form.kind == kernel::HoleForm::Kind::Countersunk && !(form.countersinkAngle > 0.0)) {
    form.countersinkAngle = 90.0;
  }
  given("csinkAngle", form.countersinkAngle);
  selection.body.solid = selection.body.solid.holeResized(selection.ids, form, "resizeHole:" + ctx.tag());
}

// Drives the distance between two parallel planes by moving faces along the normal of the first:
// the distance stays on the side it is measured on. The measurement object is a face among those
// moved, the origin object is not one of them: otherwise the move would not change the distance
// as asked. The distance is measured again on the result.
void applyLinearDimension(Context& ctx) {
  const Json& params = ctx.feature.params;
  // The planes are read first: either may be a face about to move.
  const kernel::Frame origin = ctx.plane(params.at("origin"), "the origin object");
  const kernel::Frame measured = ctx.plane(params.at("measurement"), "the measurement object");
  if (std::abs(std::abs(dot(origin.normal, measured.normal)) - 1.0) > 1e-9) {
    throw std::invalid_argument("a linear dimension measures between parallel planes: the measurement object is not parallel to the origin object");
  }
  const auto distanceBetween = [](const kernel::Frame& from, const kernel::Frame& to) { return dot(minus(to.origin, from.origin), from.normal); };
  const double current = distanceBetween(origin, measured);
  ctx.feature.info["measured"] = std::abs(current);
  const double wanted = ctx.num(params, "distance");
  if (wanted < 0.0) {
    throw std::invalid_argument("the distance of a linear dimension is not negative");
  }
  const double target = current < 0.0 ? -wanted : wanted;
  const double change = target - current;
  const Selection selection = facesOf(ctx, "a face it moves");
  const auto moves = [&](const Json& ref, const char* what) {
    if (ref.value("type", "") != "face") {
      return false;
    }
    const FacesOn on = ctx.faces(ref, what);
    return on.body == &selection.body &&
           std::any_of(on.ids.begin(), on.ids.end(), [&](std::uint32_t id) { return std::find(selection.ids.begin(), selection.ids.end(), id) != selection.ids.end(); });
  };
  if (!moves(params.at("measurement"), "the measurement object")) {
    throw std::invalid_argument("the measurement object must be one of the faces the dimension moves: moving the others leaves the distance as it is");
  }
  if (moves(params.at("origin"), "the origin object")) {
    throw std::invalid_argument("the origin object must not be one of the faces the dimension moves: it would move with the measured face");
  }
  if (std::abs(change) < 1e-9) {
    return;
  }
  kernel::Motion motion;
  motion.translation = scaled(origin.normal, change);
  kernel::Solid moved = selection.body.solid.facesMoved(selection.ids, motion, false);
  noteDropped(ctx, moved);
  kernel::Solid before = std::exchange(selection.body.solid, std::move(moved));
  // An origin face the move reshaped away stays where it was read.
  const auto originNow = [&]() -> std::optional<kernel::Frame> {
    try {
      return ctx.plane(params.at("origin"), "the origin object");
    } catch (const std::exception&) {
      return std::nullopt;
    }
  };
  const kernel::Frame from = originNow().value_or(origin);
  const double tolerance = 1e-6 * std::max(1.0, wanted);
  std::optional<double> reached;
  try {
    reached = distanceBetween(from, ctx.plane(params.at("measurement"), "the measurement object"));
  } catch (const std::exception&) {
    // The measured face merged into a face it was brought flush with: that face is where it went.
    const kernel::Solid& now = selection.body.solid;
    const std::size_t count = now.faceNames().size();
    for (std::uint32_t id = 1; id <= count; ++id) {
      const auto plane = now.planarFaceFrame(id);
      if (plane && std::abs(std::abs(dot(plane->normal, from.normal)) - 1.0) < 1e-9 && std::abs(distanceBetween(from, *plane) - target) <= tolerance) {
        reached = target;
        break;
      }
    }
  }
  if (!reached || std::abs(*reached - target) > tolerance) {
    selection.body.solid = std::move(before);
    std::ostringstream text;
    text << "the faces moved do not drive the distance to " << wanted;
    if (reached) {
      text << ": it comes to " << std::abs(*reached);
    } else {
      text << ": the measured face is no longer where the distance puts it";
    }
    throw std::runtime_error(text.str());
  }
}

}  // namespace model::replay
