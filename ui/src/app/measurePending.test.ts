// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { keepsShown } from "./measurePending";

const answered = { pending: false, results: [{ label: "Mass", value: "1 kg" }], note: "", error: "" };

describe("a re-measure", () => {
  it("keeps the measures shown when the part changes under the same selection", () => {
    expect(keepsShown(answered, true)).toBe(true);
    expect(keepsShown({ ...answered, results: [], note: "Select a body" }, true)).toBe(true);
    expect(keepsShown({ ...answered, results: [], error: "no body" }, true)).toBe(true);
  });

  it("shows the pending state for a new selection, or when nothing was answered yet", () => {
    expect(keepsShown(answered, false)).toBe(false);
    expect(keepsShown({ ...answered, pending: true }, true)).toBe(false);
    expect(keepsShown({ ...answered, results: [] }, true)).toBe(false);
  });
});
