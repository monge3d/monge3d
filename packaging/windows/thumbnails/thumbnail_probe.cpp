// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Usage: thumbnail_probe <input.mprt> <output.png>
// The handler's extraction, built for Linux by `ui/dev/thumbnailHandler.test.js`: reads the head as
// the handler does and writes the PNG it would decode. Exits 1 when the file has none.
#include <fstream>
#include <iostream>
#include <string>

#include "thumbnail_head.hpp"

int main(int argc, char** argv) {
  if (argc != 3) {
    std::cerr << "usage: thumbnail_probe input output\n";
    return 2;
  }
  std::ifstream in(argv[1], std::ios::binary);
  if (!in) return 2;
  std::string head(monge3d::thumbnail::kHeadBytes, '\0');
  in.read(head.data(), std::streamsize(head.size()));
  head.resize(std::size_t(in.gcount()));
  const auto png = monge3d::thumbnail::pngOfHead(head);
  if (!png) return 1;
  std::ofstream out(argv[2], std::ios::binary);
  out.write(reinterpret_cast<const char*>(png->data()), std::streamsize(png->size()));
  return out ? 0 : 2;
}
