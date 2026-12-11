// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// What the tests of assemblies share: calls through the protocol, small parts
// and the forms references take.

#include <array>
#include <cmath>
#include <cstdint>
#include <string>
#include <vector>

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include "protocol/session.hpp"
#include "protocol/wire.hpp"

namespace assembled {

using Catch::Matchers::WithinAbs;
using model::Json;
using protocol::Session;

// How many texts of a `contents` section are not faceted representations or the picture of an assembly,
// which every save adds beside the imported texts.
inline std::size_t withoutFacets(const Json& contents) {
  std::size_t count = 0;
  for (const auto& [key, text] : contents.items()) {
    const auto& value = text.get_ref<const std::string&>();
    count += value.starts_with("monge3d-facets ") || value.starts_with("monge3d-picture ") ? 0 : 1;
  }
  return count;
}

inline std::vector<std::byte> exchange(Session& session, protocol::Writer body, protocol::Opcode opcode, std::uint16_t& status) {
  protocol::Writer out;
  out.u32(1);
  out.u16(static_cast<std::uint16_t>(opcode));
  out.u16(0);
  auto bytes = out.take();
  const auto payload = body.take();
  bytes.insert(bytes.end(), payload.begin(), payload.end());
  auto response = session.handle(bytes);
  protocol::Reader header(response);
  header.u32();
  status = header.u16();
  return response;
}

// The result of a call, or {"error": message} when it is refused.
inline Json call(Session& session, const std::string& method, Json params = Json::object()) {
  protocol::Writer body;
  body.string(Json{{"method", method}, {"params", std::move(params)}}.dump());
  std::uint16_t status = 0;
  const auto response = exchange(session, std::move(body), protocol::Opcode::Call, status);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  const auto text = reader.string();
  return status == 0 ? Json::parse(text) : Json{{"error", text}};
}

inline std::string errorOf(const Json& result) { return result.value("error", ""); }

// How many faces the mesh of a target has, or -1 when it is refused.
inline int meshFaces(Session& session, std::uint32_t doc, protocol::Target target) {
  protocol::Writer body;
  body.u32(doc);
  body.u32(static_cast<std::uint32_t>(target));
  body.f64(0.5);
  std::uint16_t status = 0;
  const auto response = exchange(session, std::move(body), protocol::Opcode::Tessellate, status);
  if (status != 0) {
    return -1;
  }
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  return static_cast<int>(reader.array<std::uint32_t>().size() / 3);
}

inline std::uint32_t newPart(Session& session, const std::string& name) {
  return call(session, "doc.create", {{"name", name}})["doc"].get<std::uint32_t>();
}

// A dx x dy x dz block with a corner on the origin; its faces are box:1:xmin to box:1:zmax.
inline std::uint32_t blockPart(Session& session, const std::string& name, double dx, double dy, double dz) {
  const auto doc = newPart(session, name);
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", dx}, {"dy", dy}, {"dz", dz}}}})["id"] == 1);
  return doc;
}

// A cylinder standing on the origin along Z; its faces are cylinder:1:wall, :start and :end.
inline std::uint32_t cylinderPart(Session& session, const std::string& name, double diameter, double height) {
  const auto doc = newPart(session, name);
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "cylinder"}, {"params", {{"diameter", diameter}, {"height", height}}}})["id"] == 1);
  return doc;
}

// A list of ids, always an array: a braced list of one number is not one for every compiler.
inline Json ids(std::initializer_list<std::uint32_t> list) {
  Json array = Json::array();
  for (const std::uint32_t id : list) {
    array.push_back(id);
  }
  return array;
}

inline Json at(double x, double y, double z) { return {{"origin", {x, y, z}}}; }
inline Json face(const std::string& name) { return {{"type", "face"}, {"name", name}}; }
inline Json on(std::uint32_t component, Json ref) { return {{"occurrence", ids({component})}, {"ref", std::move(ref)}}; }
inline Json whole(std::uint32_t component) { return {{"occurrence", ids({component})}}; }

inline std::uint32_t addComponent(Session& session, std::uint32_t assembly, std::uint32_t part, Json transform = Json()) {
  Json params = {{"doc", assembly}, {"part", part}};
  if (!transform.is_null()) {
    params["transform"] = std::move(transform);
  }
  const Json added = call(session, "component.add", params);
  INFO(added.dump());
  REQUIRE(added.contains("id"));
  return added["id"].get<std::uint32_t>();
}

inline Json stateOf(Session& session, std::uint32_t assembly) { return call(session, "assembly.state", {{"doc", assembly}}); }

inline Json componentOf(const Json& state, std::uint32_t id) {
  for (const Json& component : state["components"]) {
    if (component["id"] == id) {
      return component;
    }
  }
  return {};
}

inline Json constraintOf(const Json& state, std::uint32_t id) {
  for (const Json& constraint : state["constraints"]) {
    if (constraint["id"] == id) {
      return constraint;
    }
  }
  return {};
}

inline void checkVector(const Json& actual, const std::array<double, 3>& expected, double tolerance = 1e-7) {
  INFO(actual.dump());
  REQUIRE(actual.is_array());
  REQUIRE(actual.size() == 3);
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK_THAT(actual[k].get<double>(), WithinAbs(expected[k], tolerance));
  }
}

// The name of the one edge between two faces of a part, as doc.names gives it.
inline std::string edgeBetween(Session& session, std::uint32_t doc, const std::string& first, const std::string& second) {
  const Json names = call(session, "doc.names", {{"doc", doc}});
  for (const Json& name : names["edges"]) {
    const auto text = name.get<std::string>();
    if (text.find(first) != std::string::npos && text.find(second) != std::string::npos) {
      return text;
    }
  }
  FAIL("no edge between " << first << " and " << second);
  return "";
}

}  // namespace assembled
