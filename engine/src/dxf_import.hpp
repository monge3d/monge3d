// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once
// The curves of an ASCII DXF file as entities of a sketch. Private to the engine.
#include <string_view>

#include "model/document.hpp"

namespace model::dxf {

// `options` and the result are those of `sketch.readDxf` (protocol/README.md): sketch entities in millimetres,
// ids from 1, ends within 1e-4 mm sharing one point; the layers that hold curves; the closed loops and open
// ends; by entity type, what is not a curve of the plane (texts, hatches, curves out of the plane or under a
// non-uniform scale). Blocks are exploded. Throws when the text is not a DXF file.
Json readSketch(std::string_view content, const Json& options);

}  // namespace model::dxf
