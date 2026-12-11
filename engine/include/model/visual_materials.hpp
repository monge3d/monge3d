// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <string>

#include <nlohmann/json.hpp>

namespace model {

// Visual materials: how a body or a face looks, apart from what it is made of.
// A record is {name, category, color ([r, g, b] from 0 to 1), metalness, roughness,
// transmission (0 opaque to 1 clear), ior (1 to 3), clearcoat, clearcoatRoughness},
// every number but `ior` from 0 to 1, and an optional `texture`: brushed, spun, turned,
// milled, blasted, cast or knurled.

const nlohmann::json& visualMaterialLibrary();

const nlohmann::json* libraryVisualMaterial(const std::string& name);

// A record checked, missing finish values defaulted, unknown fields dropped; throws std::invalid_argument.
nlohmann::json checkedVisualMaterial(const nlohmann::json& record);

// The name of the library aspect a physical material record looks like by default, or empty.
std::string defaultVisualMaterial(const nlohmann::json& physical);

}  // namespace model
