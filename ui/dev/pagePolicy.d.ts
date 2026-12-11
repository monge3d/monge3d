// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Plugin } from "vite";

export const pageSecurityPolicy: string;
export const devSecurityPolicy: string;
export const isolationHeaders: Readonly<Record<string, string>>;
export function pagePolicy(): Plugin;
