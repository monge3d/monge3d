// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { Block } from "../../panels/Dialog";
import { t } from "../../i18n/i18n";

/** Hole Table dialog reduced to what the engine does: the origin picked in a view lists every hole along that view. */
export function HoleTableBlock({ editing, picked }: { editing: boolean; picked: boolean }) {
  return (
    <>
      <Block title="References">
        <p className="px-1.5 text-[12px] text-[var(--text-dim)]" data-hole-table-hint>
          {editing && picked ? t("New origin selected") : t("Select Origin")}
        </p>
        {editing && (
          <p className="px-1.5 text-[12px]" data-hole-table-origin={picked ? "picked" : "kept"}>
            {t("Origin:")} {picked ? t("1 selected") : t("unchanged")}
          </p>
        )}
      </Block>
      <Block title="Origin">
        <p className="px-1.5 text-[12px] text-[var(--text-dim)]">{editing ? t("Drag to move") : t("Specify Location")}</p>
      </Block>
    </>
  );
}
