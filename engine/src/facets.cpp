// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "facets.hpp"

#include <array>
#include <span>
#include <string_view>
#include <vector>

#include "kernel/solid.hpp"
#include "markers.hpp"
#include "protocol/wire.hpp"

namespace model::facets {

namespace {

// Raised when what `write` writes changes: facets of another format are regenerated, never read.
constexpr const char* magic = "monge3d-facets 1";

// Raised when the mesh `meshesOf` makes or the names `namesOf` gives change for the same bodies.
constexpr int meshingFormat = 4;

bool holdsTogether(const kernel::Mesh& mesh) {
  const std::size_t vertices = mesh.positions.size() / 3;
  if (mesh.positions.size() % 3 != 0 || mesh.normals.size() != mesh.positions.size() || mesh.indices.size() % 3 != 0 ||
      mesh.faceRanges.size() % 3 != 0 || mesh.edgeRanges.size() % 3 != 0 || mesh.edgePositions.size() % 3 != 0 ||
      mesh.bodyRanges.size() % 4 != 0) {
    return false;
  }
  for (const std::uint32_t index : mesh.indices) {
    if (index >= vertices) {
      return false;
    }
  }
  for (std::size_t k = 0; k < mesh.faceRanges.size(); k += 3) {
    if (std::size_t{mesh.faceRanges[k + 1]} + mesh.faceRanges[k + 2] > mesh.indices.size()) {
      return false;
    }
  }
  for (std::size_t k = 0; k < mesh.edgeRanges.size(); k += 3) {
    if (std::size_t{mesh.edgeRanges[k + 1]} + mesh.edgeRanges[k + 2] > mesh.edgePositions.size() / 3) {
      return false;
    }
  }
  return true;
}

}  // namespace

std::string modelKey(Json file) {
  if (file.is_object()) {
    for (const char* member : {"contents", "measures", "facets", "picture", "keptViews", "links", "importsSplit"}) {
      file.erase(member);
    }
    // A stored form is a cache of the text its feature names: written or refused, the bodies are the same.
    if (file.contains("features") && file["features"].is_array()) {
      for (Json& feature : file["features"]) {
        if (feature.is_object()) {
          feature.erase("pooledShapes");
        }
      }
    }
  }
  return kernel::textKey(file.dump());
}

std::string engine() { return kernel::geometryLibraryVersion() + ", facets " + std::to_string(meshingFormat); }

bool sameTolerance(const kernel::MeshTolerance& a, const kernel::MeshTolerance& b) {
  return a.linear == b.linear && a.relative == b.relative && a.angular == b.angular;
}

std::string write(const kernel::Mesh& mesh, const Json& names, const std::string& model, const kernel::MeshTolerance& tolerance, const Box& box) {
  protocol::Writer out;
  out.array<std::uint32_t>(mesh.faceRanges);
  out.array<std::uint32_t>(mesh.edgeRanges);
  out.array<float>(mesh.positions);
  out.array<float>(mesh.normals);
  out.array<std::uint32_t>(mesh.indices);
  out.array<float>(mesh.edgePositions);
  out.array<std::uint32_t>(mesh.bodyRanges);
  out.string(names.dump());
  const std::vector<std::byte> bytes = out.take();
  const std::string body = kernel::base64Of(std::string_view(reinterpret_cast<const char*>(bytes.data()), bytes.size()));
  Json header = {{"model", model}, {"engine", engine()}, {"tolerance", {tolerance.linear, tolerance.relative, tolerance.angular}}};
  if (box) {
    header["box"] = *box;
  }
  return std::string(magic) + "\n" + header.dump() + "\n" + kernel::hashOf(body) + "\n" + body;
}

std::optional<Read> read(const std::string& text) {
  const std::string_view all(text);
  std::size_t at = 0;
  std::array<std::string_view, 3> lines;
  for (std::string_view& line : lines) {
    const std::size_t end = all.find('\n', at);
    if (end == std::string_view::npos) {
      return std::nullopt;
    }
    line = all.substr(at, end - at);
    at = end + 1;
  }
  const std::string_view body = all.substr(at);
  if (!markers::is(lines[0], "facets 1") || lines[2] != kernel::hashOf(body)) {
    return std::nullopt;
  }
  const std::optional<std::string> bytes = kernel::bytesOfBase64(body);
  if (!bytes.has_value()) {
    return std::nullopt;
  }
  try {
    const Json header = Json::parse(lines[1]);
    Read made;
    made.model = header.at("model").get<std::string>();
    if (header.value("engine", "") != engine()) {
      return std::nullopt;
    }
    const auto tolerance = header.at("tolerance").get<std::vector<double>>();
    if (tolerance.size() != 3) {
      return std::nullopt;
    }
    made.tolerance = {tolerance[0], tolerance[1], tolerance[2]};
    if (header.contains("box")) {
      made.box = header["box"].get<std::array<std::array<double, 3>, 2>>();
    }
    protocol::Reader in(std::span(reinterpret_cast<const std::byte*>(bytes->data()), bytes->size()));
    made.mesh.faceRanges = in.array<std::uint32_t>();
    made.mesh.edgeRanges = in.array<std::uint32_t>();
    made.mesh.positions = in.array<float>();
    made.mesh.normals = in.array<float>();
    made.mesh.indices = in.array<std::uint32_t>();
    made.mesh.edgePositions = in.array<float>();
    made.mesh.bodyRanges = in.array<std::uint32_t>();
    made.names = Json::parse(in.string());
    if (!holdsTogether(made.mesh) || !made.names.is_object()) {
      return std::nullopt;
    }
    return made;
  } catch (const std::exception&) {
    return std::nullopt;
  }
}

std::optional<std::string> withModel(const std::string& text, const std::string& model) {
  const std::size_t first = text.find('\n');
  const std::size_t second = first == std::string::npos ? first : text.find('\n', first + 1);
  if (second == std::string::npos) {
    return std::nullopt;
  }
  try {
    Json header = Json::parse(text.substr(first + 1, second - first - 1));
    header["model"] = model;
    return text.substr(0, first + 1) + header.dump() + text.substr(second);
  } catch (const std::exception&) {
    return std::nullopt;
  }
}

}  // namespace model::facets
