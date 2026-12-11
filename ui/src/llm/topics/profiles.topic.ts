// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { PROFILE_BRACKET, PROFILE_PLATE } from "../examples";
import { profilesReference } from "../reference";
import type { ReferenceTopic } from "./index";

export const topic: ReferenceTopic = {
  name: "profiles",
  summary: "a fully constrained sketch from shapes and sizes, part.addProfileSketch",
  text: () => profilesReference(),
  examples: [
    { title: "the plate of the profiles reference", code: PROFILE_PLATE },
    { title: "the L bracket of the profiles reference", code: PROFILE_BRACKET },
  ],
};
