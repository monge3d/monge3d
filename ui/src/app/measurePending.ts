// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Measure } from "./store";

/**
 * Whether a re-measure keeps what is shown until its answer. Only a refresh of the same selection
 * after a change of the part does, and only over measures already answered: a new selection, or
 * nothing answered yet, shows the pending state instead.
 */
export function keepsShown(measure: Pick<Measure, "pending" | "results" | "note" | "error">, refresh: boolean): boolean {
  return refresh && !measure.pending && (measure.results.length > 0 || measure.note !== "" || measure.error !== "");
}
