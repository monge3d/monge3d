// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { ATTRIBUTE_TYPES, type AttributeRow, type AttributeType } from "../app/userAttributes";
import { Block, BUTTON_SECONDARY, INPUT } from "./Dialog";
import { Icon } from "./icons";
import { t } from "../i18n/i18n";

/** The attributes of the user of a part or a component: title, type and value, added and deleted. */
export function AttributesEditor({ rows, disabled = false, onChange }: { rows: readonly AttributeRow[]; disabled?: boolean; onChange(rows: AttributeRow[]): void }) {
  const set = (index: number, patch: Partial<AttributeRow>) => onChange(rows.map((row, k) => (k === index ? { ...row, ...patch } : row)));
  return (
    <Block title="User Defined Attributes">
      <table aria-label="Attributes" className="mx-1.5 text-xs">
        <thead>
          <tr className="text-left text-[var(--muted)]">
            <th className="font-normal">{t("Title")}</th>
            <th className="font-normal">{t("Type")}</th>
            <th className="font-normal">{t("Value")}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} data-attribute={row.title}>
              <td>
                <input aria-label={`Attribute Title ${index + 1}`} value={row.title} disabled={disabled} onChange={(event) => set(index, { title: event.target.value })} className={`${INPUT} w-24`} />
              </td>
              <td>
                <select aria-label={`Attribute Type ${index + 1}`} value={row.type} disabled={disabled} onChange={(event) => set(index, { type: event.target.value as AttributeType, value: event.target.value === "boolean" ? "true" : row.value })} className={`${INPUT} w-20`}>
                  {ATTRIBUTE_TYPES.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                {row.type === "boolean" ? (
                  <select aria-label={`Attribute Value ${index + 1}`} value={row.value === "true" ? "true" : "false"} disabled={disabled} onChange={(event) => set(index, { value: event.target.value })} className={`${INPUT} w-24`}>
                    <option value="true">{t("True")}</option>
                    <option value="false">{t("False")}</option>
                  </select>
                ) : (
                  <input aria-label={`Attribute Value ${index + 1}`} value={row.value} disabled={disabled} onChange={(event) => set(index, { value: event.target.value })} className={`${INPUT} w-24`} />
                )}
              </td>
              <td>
                <button type="button" aria-label={`Delete Attribute ${index + 1}`} disabled={disabled} onClick={() => onChange(rows.filter((_, k) => k !== index))} className="rounded-[var(--radius-button)] px-1 text-[var(--muted)] enabled:hover:bg-[var(--hover)]">
                  <Icon name="cancel" size={12} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <span className="flex justify-end px-1.5">
        <button type="button" className={BUTTON_SECONDARY} disabled={disabled} onClick={() => onChange([...rows, { title: "", type: "string", value: "" }])}>
          {t("Add Attribute")}
        </button>
      </span>
    </Block>
  );
}
