// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "font_outline.hpp"

#include <algorithm>
#include <cmath>
#include <map>
#include <stdexcept>

std::span<const unsigned char> osifontBytes();
std::span<const unsigned char> liberationSansBytes();

namespace model::font {

namespace {

using Point = std::array<double, 2>;

class Reader {
 public:
  explicit Reader(std::span<const unsigned char> bytes) : bytes_(bytes) {}
  std::uint32_t u8(std::size_t at) const {
    if (at >= bytes_.size()) {
      throw std::runtime_error("the font is truncated");
    }
    return bytes_[at];
  }
  std::uint32_t u16(std::size_t at) const { return (u8(at) << 8U) | u8(at + 1); }
  std::int32_t s16(std::size_t at) const { return static_cast<std::int16_t>(u16(at)); }
  std::int32_t s8(std::size_t at) const { return static_cast<std::int8_t>(u8(at)); }
  std::uint32_t u32(std::size_t at) const { return (u16(at) << 16U) | u16(at + 2); }
  // 0 when the table is missing and not `required`.
  std::size_t table(const char* tag, bool required = true) const {
    const std::uint32_t count = u16(4);
    for (std::uint32_t i = 0; i < count; ++i) {
      const std::size_t record = 12 + 16 * static_cast<std::size_t>(i);
      if (u8(record) == static_cast<unsigned char>(tag[0]) && u8(record + 1) == static_cast<unsigned char>(tag[1]) &&
          u8(record + 2) == static_cast<unsigned char>(tag[2]) && u8(record + 3) == static_cast<unsigned char>(tag[3])) {
        return u32(record + 8);
      }
    }
    if (required) {
      throw std::runtime_error(std::string("the font has no ") + tag + " table");
    }
    return 0;
  }

 private:
  std::span<const unsigned char> bytes_;
};

Point moved(const std::array<double, 6>& m, double x, double y) { return {m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]}; }
Point middle(const Point& a, const Point& b) { return {(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0}; }
bool same(const Point& a, const Point& b) { return a[0] == b[0] && a[1] == b[1]; }

struct Knot {
  Point at{};
  bool on = false;
};

// The pieces of one contour of a glyph: between two points off the curve lies a point on it, midway.
std::vector<Piece> piecesOf(const std::vector<Knot>& knots) {
  std::vector<Piece> pieces;
  const std::size_t count = knots.size();
  if (count < 2) {
    return pieces;
  }
  std::size_t first = 0;
  while (first < count && !knots[first].on) {
    ++first;
  }
  const Point start = first < count ? knots[first].at : middle(knots[count - 1].at, knots[0].at);
  const std::size_t begin = first < count ? first + 1 : 0;
  Point from = start;
  bool pending = false;
  Point control{};
  const auto add = [&](const Point& to, bool curved) {
    if (!same(from, to)) {
      pieces.push_back({from, curved ? control : middle(from, to), to, curved});
    }
    from = to;
  };
  for (std::size_t k = 0; k < count - (first < count ? 1 : 0); ++k) {
    const Knot& knot = knots[(begin + k) % count];
    if (knot.on) {
      add(knot.at, pending);
      pending = false;
    } else {
      if (pending) {
        add(middle(control, knot.at), true);
      }
      control = knot.at;
      pending = true;
    }
  }
  add(start, pending);
  return pieces;
}

}  // namespace

Face::Face(std::span<const unsigned char> bytes) : bytes_(bytes) {
  const Reader r(bytes_);
  const std::size_t head = r.table("head");
  longOffsets_ = r.u16(head + 50) != 0;
  glyphs_ = r.u16(r.table("maxp") + 4);
  advances_ = r.u16(r.table("hhea") + 34);
  hmtx_ = r.table("hmtx");
  glyf_ = r.table("glyf");
  loca_ = r.table("loca");
  const std::size_t cmap = r.table("cmap");
  for (std::uint32_t i = 0; i < r.u16(cmap + 2); ++i) {
    const std::size_t record = cmap + 4 + 8 * static_cast<std::size_t>(i);
    const std::size_t table = cmap + r.u32(record + 4);
    if (r.u16(record) == 3 && r.u16(record + 2) == 1 && r.u16(table) == 4) {
      cmap_ = table;
    }
  }
  if (cmap_ == 0 || advances_ == 0) {
    throw std::runtime_error("the font has no Unicode character map of format 4");
  }
  const std::size_t os2 = r.table("OS/2", false);
  if (os2 != 0 && r.u16(os2) >= 2 && r.s16(os2 + 88) > 0) {
    capHeight_ = r.s16(os2 + 88);
  } else {
    double top = 0.0;
    for (const auto& contour : glyph('H').contours) {
      for (const Piece& piece : contour) {
        top = std::max(top, piece.from[1]);
      }
    }
    capHeight_ = top;
  }
  if (!(capHeight_ > 0.0)) {
    throw std::runtime_error("the font gives no height for its capital letters");
  }
}

std::uint32_t Face::glyphId(std::uint32_t character) const {
  if (character > 0xFFFF) {
    return 0;
  }
  const Reader r(bytes_);
  const std::uint32_t segments = r.u16(cmap_ + 6) / 2;
  for (std::uint32_t i = 0; i < segments; ++i) {
    const std::uint32_t end = r.u16(cmap_ + 14 + 2 * static_cast<std::size_t>(i));
    if (character > end) {
      continue;
    }
    const std::uint32_t start = r.u16(cmap_ + 16 + 2 * static_cast<std::size_t>(segments + i));
    if (character < start) {
      return 0;
    }
    const std::uint32_t delta = r.u16(cmap_ + 16 + 2 * static_cast<std::size_t>(2 * segments + i));
    const std::size_t rangeAt = cmap_ + 16 + 2 * static_cast<std::size_t>(3 * segments + i);
    const std::uint32_t range = r.u16(rangeAt);
    if (range == 0) {
      return (character + delta) & 0xFFFFU;
    }
    const std::uint32_t id = r.u16(rangeAt + range + 2 * static_cast<std::size_t>(character - start));
    return id == 0 ? 0 : (id + delta) & 0xFFFFU;
  }
  return 0;
}

void Face::append(std::uint32_t id, const std::array<double, 6>& placed, int depth, Glyph& out) const {
  const Reader r(bytes_);
  if (id >= glyphs_ || depth > 8) {
    throw std::runtime_error("the font names a glyph it does not hold");
  }
  const auto offset = [&](std::uint32_t glyph) -> std::size_t {
    return longOffsets_ ? r.u32(loca_ + 4 * static_cast<std::size_t>(glyph)) : 2 * static_cast<std::size_t>(r.u16(loca_ + 2 * static_cast<std::size_t>(glyph)));
  };
  if (offset(id) == offset(id + 1)) {
    return;
  }
  const std::size_t at = glyf_ + offset(id);
  const std::int32_t contours = r.s16(at);
  if (contours < 0) {
    std::size_t part = at + 10;
    for (;;) {
      const std::uint32_t flags = r.u16(part);
      const std::uint32_t child = r.u16(part + 2);
      part += 4;
      // Without the flag the two arguments are point numbers to match, which no font compiled in uses.
      if ((flags & 0x2U) == 0) {
        throw std::runtime_error("the font places a part of a glyph by its points");
      }
      double dx = 0.0;
      double dy = 0.0;
      if ((flags & 0x1U) != 0) {
        dx = r.s16(part);
        dy = r.s16(part + 2);
        part += 4;
      } else {
        dx = r.s8(part);
        dy = r.s8(part + 1);
        part += 2;
      }
      std::array<double, 4> scale{1.0, 0.0, 0.0, 1.0};
      const auto fixed = [&](std::size_t where) { return r.s16(where) / 16384.0; };
      if ((flags & 0x8U) != 0) {
        scale[0] = scale[3] = fixed(part);
        part += 2;
      } else if ((flags & 0x40U) != 0) {
        scale[0] = fixed(part);
        scale[3] = fixed(part + 2);
        part += 4;
      } else if ((flags & 0x80U) != 0) {
        scale = {fixed(part), fixed(part + 2), fixed(part + 4), fixed(part + 6)};
        part += 8;
      }
      const Point origin = moved(placed, dx, dy);
      const std::array<double, 6> inner{placed[0] * scale[0] + placed[2] * scale[1], placed[1] * scale[0] + placed[3] * scale[1],
                                        placed[0] * scale[2] + placed[2] * scale[3], placed[1] * scale[2] + placed[3] * scale[3],
                                        origin[0], origin[1]};
      append(child, inner, depth + 1, out);
      if ((flags & 0x20U) == 0) {
        break;
      }
    }
    return;
  }
  std::vector<std::uint32_t> ends;
  ends.reserve(static_cast<std::size_t>(contours));
  for (std::int32_t k = 0; k < contours; ++k) {
    ends.push_back(r.u16(at + 10 + 2 * static_cast<std::size_t>(k)));
  }
  if (ends.empty()) {
    return;
  }
  const std::size_t count = ends.back() + 1;
  std::size_t cursor = at + 10 + 2 * static_cast<std::size_t>(contours);
  cursor += 2 + r.u16(cursor);
  std::vector<std::uint32_t> flags;
  while (flags.size() < count) {
    const std::uint32_t flag = r.u8(cursor++);
    flags.push_back(flag);
    if ((flag & 0x8U) != 0) {
      flags.insert(flags.end(), r.u8(cursor++), flag);
    }
  }
  flags.resize(count);
  const auto coordinates = [&](std::uint32_t shortBit, std::uint32_t sameBit) {
    std::vector<double> values;
    std::int32_t value = 0;
    for (const std::uint32_t flag : flags) {
      if ((flag & shortBit) != 0) {
        const auto delta = static_cast<std::int32_t>(r.u8(cursor++));
        value += (flag & sameBit) != 0 ? delta : -delta;
      } else if ((flag & sameBit) == 0) {
        value += r.s16(cursor);
        cursor += 2;
      }
      values.push_back(value);
    }
    return values;
  };
  const std::vector<double> xs = coordinates(0x2U, 0x10U);
  const std::vector<double> ys = coordinates(0x4U, 0x20U);
  std::size_t first = 0;
  for (const std::uint32_t end : ends) {
    std::vector<Knot> knots;
    for (std::size_t k = first; k <= end && k < count; ++k) {
      knots.push_back({moved(placed, xs[k], ys[k]), (flags[k] & 0x1U) != 0});
    }
    first = end + 1;
    std::vector<Piece> pieces = piecesOf(knots);
    if (!pieces.empty()) {
      out.contours.push_back(std::move(pieces));
    }
  }
}

Glyph Face::glyph(std::uint32_t character) const {
  const Reader r(bytes_);
  const std::uint32_t id = glyphId(character);
  Glyph out;
  out.advance = r.u16(hmtx_ + 4 * static_cast<std::size_t>(std::min(id, advances_ - 1)));
  append(id, {1.0, 0.0, 0.0, 1.0, 0.0, 0.0}, 0, out);
  return out;
}

namespace {

const std::map<std::string, Face>& faces() {
  static const std::map<std::string, Face> known = [] {
    std::map<std::string, Face> made;
    made.emplace("Liberation Sans", Face(liberationSansBytes()));
    made.emplace("osifont", Face(osifontBytes()));
    return made;
  }();
  return known;
}

}  // namespace

std::vector<std::string> names() {
  std::vector<std::string> out;
  for (const auto& [name, face] : faces()) {
    out.push_back(name);
  }
  return out;
}

const Face& face(const std::string& name) {
  const auto found = faces().find(name);
  if (found == faces().end()) {
    std::string known;
    for (const std::string& one : names()) {
      known += (known.empty() ? "" : ", ") + one;
    }
    throw std::invalid_argument("the font " + name + " is not one a text can be written in: " + known);
  }
  return found->second;
}

std::vector<std::uint32_t> characters(const std::string& text) {
  std::vector<std::uint32_t> out;
  for (std::size_t k = 0; k < text.size();) {
    const auto lead = static_cast<unsigned char>(text[k]);
    const std::size_t more = lead < 0x80 ? 0 : (lead >> 5U) == 0x6 ? 1 : (lead >> 4U) == 0xE ? 2 : (lead >> 3U) == 0x1E ? 3 : 4;
    if (more == 4 || k + more >= text.size() + (more == 0 ? 1 : 0)) {
      throw std::invalid_argument("the text is not written in UTF-8");
    }
    std::uint32_t value = more == 0 ? lead : lead & (0x3FU >> more);
    for (std::size_t j = 1; j <= more; ++j) {
      const auto next = static_cast<unsigned char>(text[k + j]);
      if ((next >> 6U) != 0x2) {
        throw std::invalid_argument("the text is not written in UTF-8");
      }
      value = (value << 6U) | (next & 0x3FU);
    }
    out.push_back(value);
    k += more + 1;
  }
  return out;
}

}  // namespace model::font
