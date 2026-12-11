// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <map>
#include <string>
#include <vector>

namespace protocol::library {

// One size of a standard: nominal values in millimetres, keyed as the columns of its kind.
struct FastenerSize {
  std::string size;
  std::map<std::string, double> values;
  std::vector<double> lengths;
};

// `kind` decides the template drawn and its columns:
// socket   d P dk k s t b lt L  (lt = L - 3P up to L = `lf`, b beyond)
// countersunk d P dk dkmin k s t b lt L  (dk theoretical, the 90 degree cone; L over the head; lt = min(L - k, b))
// hexScrew d P s k L        (threaded to the head); nut d P s m
// hexBolt  d P s k b L       (b from `b125` when L <= 125, else `b200`)
// washer   d d1 d2 h;  pin d L
struct FastenerTable {
  std::string standard;
  std::string category;
  std::string title;
  std::string kind;
  // Where every value of the table was read, and the second publication it was checked against.
  std::string source;
  std::vector<FastenerSize> sizes;
};

// Only sizes whose every value was read from the sources are listed.
const std::vector<FastenerTable>& fastenerTables();

}  // namespace protocol::library
