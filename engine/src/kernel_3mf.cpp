// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

#include "kernel/solid.hpp"

namespace kernel {

namespace {

std::uint32_t crc32(std::string_view data) {
  static const std::array<std::uint32_t, 256> table = [] {
    std::array<std::uint32_t, 256> made{};
    for (std::uint32_t n = 0; n < 256; ++n) {
      std::uint32_t c = n;
      for (int k = 0; k < 8; ++k) {
        c = (c & 1U) != 0 ? 0xEDB88320U ^ (c >> 1U) : c >> 1U;
      }
      made[n] = c;
    }
    return made;
  }();
  std::uint32_t c = 0xFFFFFFFFU;
  for (const char byte : data) {
    c = table[(c ^ static_cast<unsigned char>(byte)) & 0xFFU] ^ (c >> 8U);
  }
  return c ^ 0xFFFFFFFFU;
}

void little(std::string& out, std::uint32_t value, int bytes) {
  for (int k = 0; k < bytes; ++k) {
    out.push_back(static_cast<char>((value >> (8 * k)) & 0xFFU));
  }
}

// A local file header, or with `central` its entry in the central directory, of a stored entry.
void zipHeader(std::string& to, bool central, const std::string& name, std::uint32_t crc, std::uint32_t size, std::uint32_t offset) {
  little(to, central ? 0x02014b50U : 0x04034b50U, 4);
  if (central) {
    little(to, 20, 2);
  }
  little(to, 20, 2);
  little(to, 0, 2);
  little(to, 0, 2);
  little(to, 0, 2);
  little(to, 0x21, 2);
  little(to, crc, 4);
  little(to, size, 4);
  little(to, size, 4);
  little(to, static_cast<std::uint32_t>(name.size()), 2);
  little(to, 0, 2);
  if (central) {
    little(to, 0, 2);
    little(to, 0, 2);
    little(to, 0, 2);
    little(to, 0, 4);
    little(to, offset, 4);
  }
  to += name;
}

const char* unitName(double unitLength) {
  struct Unit {
    double millimetres;
    const char* name;
  };
  constexpr std::array<Unit, 6> units{{{1.0, "millimeter"}, {10.0, "centimeter"}, {1000.0, "meter"}, {25.4, "inch"}, {304.8, "foot"}, {0.001, "micron"}}};
  for (const Unit& unit : units) {
    if (std::abs(unitLength - unit.millimetres) <= 1e-9 * unit.millimetres) {
      return unit.name;
    }
  }
  throw std::invalid_argument("a 3MF file is in millimetres, centimetres, metres, inches, feet or microns");
}

std::string hexColour(const std::array<double, 4>& colour) {
  std::array<char, 16> text{};
  const auto byte = [](double v) { return static_cast<unsigned>(std::lround(std::clamp(v, 0.0, 1.0) * 255.0)); };
  std::snprintf(text.data(), text.size(), "#%02X%02X%02X%02X", byte(colour[0]), byte(colour[1]), byte(colour[2]), byte(colour[3]));
  return text.data();
}

}  // namespace

// A zip archive of stored entries, dated 1980-01-01 so that one part gives one file.
std::string zipStored(const std::vector<std::pair<std::string, std::string>>& entries, std::uint64_t limit) {
  std::string out;
  std::string directory;
  const auto tooBig = [] { throw std::runtime_error("the 3MF file would exceed 4 GiB, which a package without zip64 cannot hold"); };
  if (entries.size() >= 0xFFFFU) {
    tooBig();
  }
  for (const auto& [name, data] : entries) {
    // The archive with this entry's headers and the directory with its end record must stay below the limit.
    const std::uint64_t after = out.size() + 30 + name.size() + data.size() + directory.size() + 46 + name.size() + 22;
    if (after >= limit) {
      tooBig();
    }
    const std::uint32_t crc = crc32(data);
    const auto offset = static_cast<std::uint32_t>(out.size());
    const auto size = static_cast<std::uint32_t>(data.size());
    zipHeader(out, false, name, crc, size, offset);
    out += data;
    zipHeader(directory, true, name, crc, size, offset);
  }
  const auto start = static_cast<std::uint32_t>(out.size());
  out += directory;
  little(out, 0x06054b50U, 4);
  little(out, 0, 2);
  little(out, 0, 2);
  little(out, static_cast<std::uint32_t>(entries.size()), 2);
  little(out, static_cast<std::uint32_t>(entries.size()), 2);
  little(out, static_cast<std::uint32_t>(directory.size()), 4);
  little(out, start, 4);
  little(out, 0, 2);
  return out;
}

// Text for an XML attribute: markup escaped, invalid UTF-8 and characters XML forbids replaced by U+FFFD.
std::string xmlEscaped(const std::string& text) {
  std::string out;
  for (std::size_t k = 0; k < text.size();) {
    const auto lead = static_cast<unsigned char>(text[k]);
    if (lead < 0x80) {
      ++k;
      switch (lead) {
        case '&': out += "&amp;"; break;
        case '<': out += "&lt;"; break;
        case '>': out += "&gt;"; break;
        case '"': out += "&quot;"; break;
        default:
          if (lead >= 0x20 || lead == '\t') {
            out.push_back(static_cast<char>(lead));
          }
      }
      continue;
    }
    const std::size_t length = lead >= 0xF0 && lead <= 0xF4 ? 4 : lead >= 0xE0 && lead < 0xF0 ? 3 : lead >= 0xC2 && lead < 0xE0 ? 2 : 0;
    std::uint32_t point = length == 4 ? lead & 0x07U : length == 3 ? lead & 0x0FU : lead & 0x1FU;
    bool valid = length != 0 && k + length <= text.size();
    for (std::size_t i = 1; valid && i < length; ++i) {
      const auto next = static_cast<unsigned char>(text[k + i]);
      valid = (next & 0xC0U) == 0x80U;
      point = (point << 6U) | (next & 0x3FU);
    }
    const std::uint32_t smallest = length == 4 ? 0x10000U : length == 3 ? 0x800U : 0x80U;
    valid = valid && point >= smallest && point <= 0x10FFFFU && (point < 0xD800U || point > 0xDFFFU) && point != 0xFFFEU && point != 0xFFFFU;
    if (valid) {
      out.append(text, k, length);
      k += length;
    } else {
      out += "\xEF\xBF\xBD";
      ++k;
    }
  }
  return out;
}



std::vector<std::byte> export3mf(std::span<const Solid* const> solids, std::span<const PrintLook> looks, double linearDeflection, double angularDeflection,
                                 double unitLength) {
  const char* unit = unitName(unitLength);
  if (!looks.empty() && looks.size() != solids.size()) {
    throw std::invalid_argument("a 3MF export takes one look for each solid");
  }
  if (solids.empty()) {
    throw std::invalid_argument("there is no solid to export");
  }
  std::string materials;
  std::vector<int> material(solids.size(), -1);
  int bases = 0;
  for (std::size_t k = 0; k < looks.size(); ++k) {
    if (const std::optional<std::array<double, 4>>& colour = looks[k].colour) {
      materials += R"(   <base name=")" + xmlEscaped(looks[k].name) + R"(" displaycolor=")" + hexColour(*colour) + "\"/>\n";
      material[k] = bases++;
    }
  }
  std::string model = R"(<?xml version="1.0" encoding="UTF-8"?>
<model unit=")" + std::string(unit) + R"(" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
 <resources>
)";
  // Object ids follow the materials resource, id 1, when there is one.
  const std::size_t firstObject = bases > 0 ? 2 : 1;
  if (bases > 0) {
    model += "  <basematerials id=\"1\">\n" + materials + "  </basematerials>\n";
  }
  std::array<char, 96> line{};
  for (std::size_t k = 0; k < solids.size(); ++k) {
    const std::array<const Solid*, 1> one{solids[k]};
    // Meshed and welded as an STL export is, so that both formats hold the same triangles.
    const std::vector<std::byte> stl = exportStl(one, linearDeflection, true, unitLength, angularDeflection);
    const FacetMesh mesh = readStl(std::string_view(reinterpret_cast<const char*>(stl.data()), stl.size()), 1.0);
    model += R"(  <object id=")" + std::to_string(firstObject + k) + R"(" type="model")";
    if (!looks.empty() && !looks[k].name.empty()) {
      model += R"( name=")" + xmlEscaped(looks[k].name) + '"';
    }
    if (material[k] >= 0) {
      model += R"( pid="1" pindex=")" + std::to_string(material[k]) + '"';
    }
    model += ">\n   <mesh>\n    <vertices>\n";
    for (const auto& p : mesh.points) {
      std::snprintf(line.data(), line.size(), "     <vertex x=\"%.9g\" y=\"%.9g\" z=\"%.9g\"/>\n", p[0], p[1], p[2]);
      model += line.data();
    }
    model += "    </vertices>\n    <triangles>\n";
    for (const auto& t : mesh.triangles) {
      std::snprintf(line.data(), line.size(), "     <triangle v1=\"%u\" v2=\"%u\" v3=\"%u\"/>\n", t[0], t[1], t[2]);
      model += line.data();
    }
    model += "    </triangles>\n   </mesh>\n  </object>\n";
  }
  model += " </resources>\n <build>\n";
  for (std::size_t k = 0; k < solids.size(); ++k) {
    model += R"(  <item objectid=")" + std::to_string(firstObject + k) + "\"/>\n";
  }
  model += " </build>\n</model>\n";
  const std::string types = R"(<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>
)";
  const std::string rels = R"(<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
)";
  const std::string zip = zipStored({{"[Content_Types].xml", types}, {"_rels/.rels", rels}, {"3D/3dmodel.model", model}});
  std::vector<std::byte> bytes(zip.size());
  std::memcpy(bytes.data(), zip.data(), zip.size());
  return bytes;
}

}  // namespace kernel
