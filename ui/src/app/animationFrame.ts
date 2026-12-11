// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Mesh } from "../engine/types";
import type { Rgb } from "../theme";

/**
 * What a frame of an animation being played puts in place of the model: meshes by document, matrices by occurrence path,
 * by top component the motion of an effect over where it stands, its translucency and its colour, and by body index of the
 * displayed part the motion of an effect.
 */
export const animationOverride: { meshes: Map<number, Mesh> | null; matrices: Map<string, number[]> | null; moves: Map<number, number[]> | null; translucency: Map<number, number> | null; colour: Map<number, Rgb> | null; bodyMoves: Map<number, number[]> | null } = { meshes: null, matrices: null, moves: null, translucency: null, colour: null, bodyMoves: null };
