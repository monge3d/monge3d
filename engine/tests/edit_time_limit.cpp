// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <catch2/reporters/catch_reporter_event_listener.hpp>
#include <catch2/reporters/catch_reporter_registrars.hpp>

#include "kernel/solid.hpp"

namespace {

// The edit time limit of the product is set for a release build on an idle
// machine. Under sanitizers on a loaded machine a face edit that the geometry
// refuses in 8 seconds runs past it and is given up instead, so a test would
// assert the clock and not the geometry. Tests of the limit itself set their own.
class EditTimeLimit : public Catch::EventListenerBase {
 public:
  using Catch::EventListenerBase::EventListenerBase;
  void testRunStarting(const Catch::TestRunInfo&) override { kernel::setEditTimeLimit(120.0); }
};

}  // namespace

CATCH_REGISTER_LISTENER(EditTimeLimit)
