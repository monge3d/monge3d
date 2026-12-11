// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <cmath>
#include <cstddef>
#include <exception>
#include <numeric>
#include <stdexcept>
#include <string>
#include <tuple>
#include <type_traits>

#include <amgcl/backend/builtin.hpp>

#include "simulation/simulation.hpp"
#include "simulation/watch.hpp"

namespace simulation {

// The conjugate gradient applies its preconditioner once per iteration, to the residual of that moment.
template <class Precond, class Each>
struct WatchedPrecond {
  const Precond& inner;
  Each& each;

  template <class In, class Out>
  void apply(const In& residual, Out&& out) const {
    each(residual);
    inner.apply(residual, out);
  }
};

// Solves with an `amgcl::make_solver`, telling `options.iteration` of each iteration and polling there, so
// that a Stop ends the iterations; with `patience`, a `ResidualWatch` ends a diverging or stalled run. What
// the poll throws is kept in `stop` as well: the caller's catch-all around the solver would otherwise take
// it for a failure of the solver.
template <class Solver, class Rhs, class X>
std::tuple<std::size_t, double> watchedSolve(const Solver& solver, const Rhs& rhs, X& x, const SolveOptions& options, std::size_t limit, std::exception_ptr& stop,
                                             std::size_t patience = 0) {
  const double load = std::sqrt(std::inner_product(rhs.begin(), rhs.end(), rhs.begin(), 0.0));
  ResidualWatch watch{.patience = load > 0 ? patience : 0};
  auto each = [&](const auto& residual) {
    const double relative = load > 0 ? std::sqrt(amgcl::backend::inner_product(residual, residual)) / load : 0.0;
    watch(relative);
    const std::size_t count = watch.count;
    try {
      if (options.poll) {
        options.poll();
      }
    } catch (...) {
      stop = std::current_exception();
      throw;
    }
    if (options.iteration) {
      options.iteration(count, limit, relative);
    }
  };
  const WatchedPrecond<std::remove_cvref_t<decltype(solver.precond())>, decltype(each)> watched{solver.precond(), each};
  return solver.solver()(solver.system_matrix(), watched, rhs, x);
}

}  // namespace simulation
