// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BuildInfo } from "../src/build";

export function buildInfo(): BuildInfo | null;
export function projectVersion(): string;
export function pageInputs(): Record<string, string>;
