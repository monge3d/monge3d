// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <array>
#include <optional>
#include <string>

#include "kernel/mesh.hpp"
#include "model/document.hpp"

// The faceted representation of a part saved with it: what an assembly draws of the part, its edges and the
// persistent names of its faces, edges and vertices, read when a file opens before any exact body is built.
namespace model::facets {

// The tolerance components are meshed to (decision 131); the page asks the same.
inline constexpr kernel::MeshTolerance componentTolerance{0.08, 0.0005, 0.5};

// The key of the geometry a part file describes: its content without what is saved beside it (imported
// texts, measures, facets, the picture of an assembly, kept drawing views, the stored forms features
// name). Facets are current only for the content of this key; any other change of the content,
// geometric or not, makes them stale.
std::string modelKey(Json file);

// The text of a part's facets:
//   monge3d-facets <format>\n{"model": <modelKey>, "engine": <engine()>, "tolerance": [linear, relative, angular], "box": [[x, y, z], [x, y, z]]}\n<fingerprint>\n<base64>
// `box`, optional, is the exact box of the bodies: the vertices of a mesh of a curved face fall short of it.
// The binary is the mesh as `Tessellate` sends it, then the names as `doc.names` gives them, as one string.
// The fingerprint, the FNV-1a hash of the base64, catches a text altered or cut, not one made to deceive.
using Box = std::optional<std::array<std::array<double, 3>, 2>>;
std::string write(const kernel::Mesh& mesh, const Json& names, const std::string& model, const kernel::MeshTolerance& tolerance, const Box& box = std::nullopt);

// The geometry library and the version of the mesh and names: facets of another engine are not read,
// since its booleans or naming may give other faces for the same content.
std::string engine();

struct Read {
  std::string model;
  kernel::MeshTolerance tolerance;
  kernel::Mesh mesh;
  Json names;
  Box box;
};
// None when the text is of another format, altered, cut, or its mesh does not hold together.
std::optional<Read> read(const std::string& text);

// The same text made for another model key (the fingerprint covers the binary alone), none when it is not facets.
std::optional<std::string> withModel(const std::string& text, const std::string& model);

bool sameTolerance(const kernel::MeshTolerance& a, const kernel::MeshTolerance& b);

}  // namespace model::facets
