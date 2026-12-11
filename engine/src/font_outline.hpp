// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <array>
#include <cstdint>
#include <span>
#include <string>
#include <vector>

// The outlines of the characters of the fonts compiled into the engine, in the units of the font.
namespace model::font {

// A piece of a contour: a segment, or a parabola arc bent towards its control point.
struct Piece {
  std::array<double, 2> from{};
  std::array<double, 2> control{};
  std::array<double, 2> to{};
  bool curved = false;
};

struct Glyph {
  // Closed, each ending where it starts; pieces without length are left out.
  std::vector<std::vector<Piece>> contours;
  double advance = 0.0;
};

class Face {
 public:
  // Throws std::runtime_error for a file that is not a TrueType font with quadratic outlines.
  explicit Face(std::span<const unsigned char> bytes);
  // The height of a capital letter above the baseline.
  double capHeight() const { return capHeight_; }
  // The glyph of a character; the one the font draws for a missing character when it has none.
  Glyph glyph(std::uint32_t character) const;
  bool has(std::uint32_t character) const { return glyphId(character) != 0; }

 private:
  std::uint32_t glyphId(std::uint32_t character) const;
  void append(std::uint32_t id, const std::array<double, 6>& placed, int depth, Glyph& out) const;

  std::span<const unsigned char> bytes_;
  std::size_t cmap_ = 0;
  std::size_t glyf_ = 0;
  std::size_t loca_ = 0;
  std::size_t hmtx_ = 0;
  std::uint32_t glyphs_ = 0;
  std::uint32_t advances_ = 0;
  bool longOffsets_ = false;
  double capHeight_ = 0.0;
};

// The fonts a text can name.
std::vector<std::string> names();
// Throws std::invalid_argument for a name that is not one of `names`.
const Face& face(const std::string& name);

// The characters of a UTF-8 string. Throws std::invalid_argument for bytes that are not UTF-8.
std::vector<std::uint32_t> characters(const std::string& text);

}  // namespace model::font
