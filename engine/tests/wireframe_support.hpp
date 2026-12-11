// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// What the tests of points, curves and datums share.

#include "modeling_support.hpp"

namespace support {

using Triple = std::array<double, 3>;

inline Triple triple(const Json& value) { return value.get<Triple>(); }
inline Json at(double x, double y, double z) { return Json::array({x, y, z}); }
inline Json edgeRef(const std::string& name) { return {{"type", "edge"}, {"name", name}}; }
inline Json vertexRef(const std::string& name) { return {{"type", "vertex"}, {"name", name}}; }
inline Json curveRef(std::uint32_t id) { return {{"type", "curve"}, {"id", id}}; }
inline Json curveEdge(std::uint32_t id, const std::string& name) { return {{"type", "edge"}, {"curve", id}, {"name", name}}; }
inline Json curveVertex(std::uint32_t id, const std::string& name) { return {{"type", "vertex"}, {"curve", id}, {"name", name}}; }
inline Json axisDatum(const char* name) { return {{"type", "datum"}, {"name", name}}; }

inline Triple pointOf(const Document& document, std::uint32_t id) { return triple(infoOf(document, id)["point"]); }
inline double lengthOf(const Document& document, std::uint32_t id) { return infoOf(document, id)["length"].get<double>(); }

inline const kernel::Curve& curveOf(const Document& document, std::uint32_t id) {
  const auto found = document.reference().curves.find(id);
  REQUIRE(found != document.reference().curves.end());
  return found->second;
}

inline void checkFrame(const Json& frame, const Triple& origin, const Triple& x, const Triple& y, const Triple& normal) {
  INFO(frame.dump());
  checkPoint(triple(frame["origin"]), origin);
  checkPoint(triple(frame["x"]), x);
  checkPoint(triple(frame["y"]), y);
  checkPoint(triple(frame["normal"]), normal);
}

inline std::vector<std::uint32_t> dependsOn(const Document& document, std::uint32_t id) {
  const Json state = document.state();
  for (const auto& feature : state["features"]) {
    if (feature["id"] == id) {
      return feature["dependsOn"].get<std::vector<std::uint32_t>>();
    }
  }
  return {};
}

// The far top corner of the block of `block()`, above (40, 0), and the top edge along y = 0.
inline const char* const cornerName = "vertex(extrude:2:end|extrude:2:side:11|extrude:2:side:12)";
inline const char* const frontTopEdge = "edge(extrude:2:end|extrude:2:side:11)";

}  // namespace support
