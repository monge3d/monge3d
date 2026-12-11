// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** A small turning ring, beside the words that say what is being waited for. */
export function Spinner() {
  return <span aria-hidden="true" data-spinner className="busy-ring" />;
}
