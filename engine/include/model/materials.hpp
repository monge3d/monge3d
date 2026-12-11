// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <string>

#include <nlohmann/json.hpp>

namespace model {

// Physical materials, as Assign Materials and Manage Materials know them.
// A record is {name, category, density (kg/m3), youngsModulus (Pa),
// poissonRatio, thermalExpansion (1/K), color ([r, g, b] from 0 to 1)}, with
// yieldStrength and tensileStrength (Pa) where the material has a standard one,
// and thermalConductivity (W/(m K)) where it is known.

// The default library shipped with the engine: read-only, as Default Material Library.
const nlohmann::json& materialLibrary();

// The library record of that name, or null.
const nlohmann::json* libraryMaterial(const std::string& name);

// The library material a body without one takes in a simulation study, until one is assigned:
// the structural steel of EN 1993-1-1 (decision 399).
inline constexpr const char* simulationDefaultMaterial = "Steel S235JR";

// The library's name for `name`: a former name of a renamed library material gives the
// current one, as files written before the rename name it; any other name is returned as is.
std::string currentLibraryName(const std::string& name);

// Whether `name` was a library material taken out of the library: a file naming it without
// keeping its copy no longer knows its values.
bool withdrawnLibraryMaterial(const std::string& name);

// A record checked and stripped of unknown fields; throws std::invalid_argument.
nlohmann::json checkedMaterial(const nlohmann::json& record);

}  // namespace model
